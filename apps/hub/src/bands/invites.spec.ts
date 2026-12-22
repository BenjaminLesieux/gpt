import { mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import * as path from 'node:path';
import { eq } from 'drizzle-orm';
import Fastify from 'fastify';
import type { FastifyInstance, LightMyRequestResponse } from 'fastify';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { app } from '../app/app';
import { SESSION_COOKIE } from '../auth/cookie';
import { migrateToLatest, openDatabase } from '../db/client';
import type { HubDatabaseHandle } from '../db/client';
import { bandInvites, bandMembers, bands } from '../db/schema';
import { INVITE_TTL_MS, acceptBandInvite, purgeExpiredInvites } from './invites';

const MIGRATIONS = path.join(import.meta.dirname, '..', 'db', 'migrations');
const PUBLIC_URL = 'https://hub.example.com';
const OWNER = { email: 'player@example.com', password: 'a decent passphrase' };

let handle: HubDatabaseHandle;
let server: FastifyInstance;
let gitRoot: string;
let session: string;

/** An account and the cookie that speaks for it. */
async function signUp(email: string): Promise<{ id: string; session: string }> {
  const response = await server.inject({
    method: 'POST',
    url: '/auth/signup',
    payload: { email, password: 'another decent passphrase' },
  });
  const cookie = response.cookies.find((c) => c.name === SESSION_COOKIE);
  if (!cookie) throw new Error(`signup issued no session cookie: ${response.body}`);
  return { id: response.json().id, session: cookie.value };
}

beforeEach(async () => {
  gitRoot = await mkdtemp(path.join(tmpdir(), 'gpt-invites-'));

  handle = openDatabase(':memory:');
  migrateToLatest(handle.db, MIGRATIONS);

  server = Fastify();
  await server.register(app, {
    db: handle.db,
    cookieSecure: false,
    gitRoot,
    publicUrl: PUBLIC_URL,
  });
  await server.ready();

  const signup = await server.inject({ method: 'POST', url: '/auth/signup', payload: OWNER });
  const cookie = signup.cookies.find((c) => c.name === SESSION_COOKIE);
  if (!cookie) throw new Error('signup issued no session cookie');
  session = cookie.value;
});

afterEach(async () => {
  await server.close();
  handle?.close();
  await rm(gitRoot, { recursive: true, force: true });
});

async function createScore(name = 'Blackbird', cookie = session): Promise<{ id: string }> {
  const created = await server.inject({
    method: 'POST',
    url: '/scores',
    payload: { name },
    cookies: { [SESSION_COOKIE]: cookie },
  });
  return created.json();
}

/** The band signup made — named after the email's local part. */
async function myBand(cookie = session): Promise<{ id: string; name: string }> {
  const response = await server.inject({
    method: 'GET',
    url: '/bands',
    cookies: { [SESSION_COOKIE]: cookie },
  });
  return response.json()[0];
}

/** The whole of what the inviter copies. */
async function inviteTo(bandId: string, cookie = session): Promise<string> {
  const response = await server.inject({
    method: 'POST',
    url: `/bands/${bandId}/invites`,
    cookies: { [SESSION_COOKIE]: cookie },
  });
  expect(response.statusCode).toBe(201);
  return response.json().code;
}

function accept(code: string, cookie: string | null): Promise<LightMyRequestResponse> {
  return server.inject({
    method: 'POST',
    url: `/invites/${encodeURIComponent(code)}`,
    ...(cookie ? { cookies: { [SESSION_COOKIE]: cookie } } : {}),
  });
}

/** Drags every live invite's expiry into the past. These tests make one at a
 * time, so there is nothing to be selective about and nothing to wait for. */
function expire(): void {
  handle.db
    .update(bandInvites)
    .set({ expiresAt: new Date(Date.now() - 1000) })
    .run();
}

function membersOf(bandId: string) {
  return handle.db.select().from(bandMembers).where(eq(bandMembers.bandId, bandId)).all();
}

describe('POST /bands/:id/invites', () => {
  it('should hand back a code, when it stops working, and no credential', async () => {
    // Given
    const band = await myBand();

    // When
    const response = await server.inject({
      method: 'POST',
      url: `/bands/${band.id}/invites`,
      cookies: { [SESSION_COOKIE]: session },
    });

    // Then
    expect(response.statusCode).toBe(201);
    const body = response.json();
    expect(body.code).toMatch(/^[A-Za-z0-9_-]+$/);
    expect(body.bandName).toBe('player');
    expect(body).not.toHaveProperty('token');
    expect(body).not.toHaveProperty('url');
    expect(new Date(body.expiresAt).getTime() - Date.now()).toBeLessThanOrEqual(INVITE_TTL_MS);
  });

  it('should outlive a clone claim by days', async () => {
    // Given / When — a link sent to a drummer who may be asleep, rather than
    // one fired at an app on the same machine.
    const band = await myBand();
    const response = await server.inject({
      method: 'POST',
      url: `/bands/${band.id}/invites`,
      cookies: { [SESSION_COOKIE]: session },
    });

    // Then
    const lifetime = new Date(response.json().expiresAt).getTime() - Date.now();
    expect(lifetime).toBeGreaterThan(24 * 60 * 60 * 1000);
  });

  it('should never write the code down, only its hash', async () => {
    // Given
    const band = await myBand();

    // When
    const code = await inviteTo(band.id);

    // Then
    const rows = handle.db.select().from(bandInvites).all();
    expect(rows).toHaveLength(1);
    expect(rows[0].codeHash).not.toBe(code);
    expect(rows[0].codeHash).toMatch(/^[0-9a-f]{64}$/);
    expect(rows[0].acceptedAt).toBeNull();
  });

  it('should record which member held it out', async () => {
    // Given
    const band = await myBand();

    // When
    await inviteTo(band.id);

    // Then — nobody is named as the recipient, because there is no mailer to
    // tell them. Only the sender is on the row.
    const row = handle.db.select().from(bandInvites).get();
    const owner = membersOf(band.id)[0];
    expect(row?.invitedBy).toBe(owner.accountId);
  });

  it('should let a member invite, not only the owner', async () => {
    // Given a band with a second person in it
    const band = await myBand();
    const drummer = await signUp('drummer@example.com');
    await accept(await inviteTo(band.id), drummer.session);

    // When
    const response = await server.inject({
      method: 'POST',
      url: `/bands/${band.id}/invites`,
      cookies: { [SESSION_COOKIE]: drummer.session },
    });

    // Then — `owner` buys removing people, and nothing else; a band that cannot add its own bassist is not a band.
    expect(response.statusCode).toBe(201);
  });

  it('should answer the same for a band that is not yours as for one that does not exist', async () => {
    // Given
    const band = await myBand();
    const stranger = await signUp('stranger@example.com');

    // When
    const theirs = await server.inject({
      method: 'POST',
      url: `/bands/${band.id}/invites`,
      cookies: { [SESSION_COOKIE]: stranger.session },
    });
    const missing = await server.inject({
      method: 'POST',
      url: '/bands/nosuchbandid/invites',
      cookies: { [SESSION_COOKIE]: stranger.session },
    });

    // Then
    expect(theirs.statusCode).toBe(404);
    expect(theirs.json()).toEqual(missing.json());
  });

  it('should need a session', async () => {
    // Given
    const band = await myBand();

    // When
    const anonymous = await server.inject({
      method: 'POST',
      url: `/bands/${band.id}/invites`,
    });

    // Then
    expect(anonymous.statusCode).toBe(401);
  });
});

describe('GET /invites/:code', () => {
  it('should name the band and who is asking, and consume nothing', async () => {
    // Given
    const band = await myBand();
    const code = await inviteTo(band.id);
    const drummer = await signUp('drummer@example.com');

    // When — no session: the invitee may not have an account yet, and being
    // asked to sign up before being told what for is how an invite is ignored.
    const peek = await server.inject({ method: 'GET', url: `/invites/${code}` });

    // Then
    expect(peek.statusCode).toBe(200);
    expect(peek.json()).toEqual({ bandName: 'player', invitedBy: OWNER.email });
    // Cancelling the screen must leave the invite acceptable.
    expect((await accept(code, drummer.session)).statusCode).toBe(201);
  });

  it('should refuse a code that names nothing', async () => {
    // Given / When
    const peek = await server.inject({ method: 'GET', url: '/invites/nosuchcode' });

    // Then
    expect(peek.statusCode).toBe(404);
    expect(peek.json().error.code).toBe('no_such_invite');
  });

  it('should refuse an invite that has run out', async () => {
    // Given
    const band = await myBand();
    const code = await inviteTo(band.id);
    expire();

    // When
    const peek = await server.inject({ method: 'GET', url: `/invites/${code}` });

    // Then
    expect(peek.statusCode).toBe(410);
    expect(peek.json().error.code).toBe('invite_expired');
  });
});

describe('POST /invites/:code', () => {
  it('should put the accepter in the band, as a member', async () => {
    // Given
    const band = await myBand();
    const code = await inviteTo(band.id);
    const drummer = await signUp('drummer@example.com');

    // When
    const accepted = await accept(code, drummer.session);

    // Then
    expect(accepted.statusCode).toBe(201);
    expect(accepted.json()).toEqual({ id: band.id, name: 'player', role: 'member' });
    const roles = membersOf(band.id).map((row) => [row.accountId, row.role]);
    expect(roles).toContainEqual([drummer.id, 'member']);
    expect(roles).toHaveLength(2);
  });

  it('should make every score of the band visible to them, and nothing outside it', async () => {
    // Given a band with two scores, and a stranger with one of their own
    const band = await myBand();
    const score = await createScore();
    const other = await createScore('Yesterday');
    const drummer = await signUp('drummer@example.com');
    const stranger = await signUp('stranger@example.com');
    await createScore('Elsewhere', stranger.session);

    // When the drummer joins the band
    await accept(await inviteTo(band.id), drummer.session);

    // Then — membership is to the band, so every score comes with it.
    const theirs = await server.inject({
      method: 'GET',
      url: '/scores',
      cookies: { [SESSION_COOKIE]: drummer.session },
    });
    const strangers = await server.inject({
      method: 'GET',
      url: '/scores',
      cookies: { [SESSION_COOKIE]: stranger.session },
    });
    expect(theirs.json().map((s: { id: string }) => s.id).sort()).toEqual(
      [score.id, other.id].sort()
    );
    expect(strangers.json().map((s: { name: string }) => s.name)).toEqual(['Elsewhere']);
  });

  it('should hand back no credential of any kind', async () => {
    // Given
    const band = await myBand();
    const drummer = await signUp('drummer@example.com');

    // When
    const accepted = await accept(await inviteTo(band.id), drummer.session);

    // Then — joining a band and getting a score onto a machine are two different
    // acts; the second is the Clone button, which mints a token per machine.
    expect(accepted.body).not.toContain('token');
    expect(accepted.body).not.toContain('/git/');
  });

  it('should refuse an accept with no session', async () => {
    // Given
    const band = await myBand();
    const code = await inviteTo(band.id);

    // When — an invite adds an account to a band, so there has to be one.
    const anonymous = await accept(code, null);

    // Then
    expect(anonymous.statusCode).toBe(401);
    expect(membersOf(band.id)).toHaveLength(1);
    // Refused rather than silently dropped: the invite is still good once the
    // invitee has signed up.
    expect(handle.db.select().from(bandInvites).get()?.acceptedAt).toBeNull();
  });

  it('should work once', async () => {
    // Given
    const band = await myBand();
    const code = await inviteTo(band.id);
    const drummer = await signUp('drummer@example.com');
    const bassist = await signUp('bassist@example.com');

    // When
    expect((await accept(code, drummer.session)).statusCode).toBe(201);
    const again = await accept(code, bassist.session);

    // Then
    expect(again.statusCode).toBe(410);
    expect(again.json().error.code).toBe('invite_accepted');
    expect(membersOf(band.id)).toHaveLength(2);
  });

  it('should tell a spent invite apart from a code that never existed', async () => {
    // Given
    const band = await myBand();
    const code = await inviteTo(band.id);
    const drummer = await signUp('drummer@example.com');
    await accept(code, drummer.session);
    const bassist = await signUp('bassist@example.com');

    // When
    const spent = await accept(code, bassist.session);
    const never = await accept('nosuchcode', bassist.session);

    // Then — the row is kept, as a spent claim is: "ask for another link" and
    // "that link is nonsense" are different sentences on screen.
    expect(spent.json().error.code).toBe('invite_accepted');
    expect(never.statusCode).toBe(404);
    expect(never.json().error.code).toBe('no_such_invite');
  });

  /**
   * Two bandmates opening the same forwarded link. Consumption is the UPDATE's
   * own WHERE rather than a read followed by a write, so this cannot end with
   * two members — which is the one outcome single-use exists to prevent.
   */
  it('should produce one membership and one refusal when two accepts race', async () => {
    // Given
    const band = await myBand();
    const code = await inviteTo(band.id);
    const drummer = await signUp('drummer@example.com');
    const bassist = await signUp('bassist@example.com');

    // When — better-sqlite3 is synchronous, so a race is these two calls back
    // to back; there is no interleaving for a promise to express.
    const outcomes = [
      acceptBandInvite(handle.db, code, drummer.id),
      acceptBandInvite(handle.db, code, bassist.id),
    ];

    // Then
    expect(outcomes.map((o) => o.status)).toEqual(['joined', 'accepted']);
    expect(membersOf(band.id)).toHaveLength(2);
  });

  it('should refuse somebody who is already in the band, without spending it', async () => {
    // Given the inviter opening their own link
    const band = await myBand();
    const code = await inviteTo(band.id);

    // When
    const mine = await accept(code, session);

    // Then
    expect(mine.statusCode).toBe(409);
    expect(mine.json().error.code).toBe('already_a_member');
    expect(membersOf(band.id)).toHaveLength(1);
    // Still there for whoever it was meant for.
    const drummer = await signUp('drummer@example.com');
    expect((await accept(code, drummer.session)).statusCode).toBe(201);
  });

  it('should refuse an invite that has run out, and leave it refusable', async () => {
    // Given
    const band = await myBand();
    const code = await inviteTo(band.id);
    const drummer = await signUp('drummer@example.com');
    expire();

    // When
    const accepted = await accept(code, drummer.session);

    // Then
    expect(accepted.statusCode).toBe(410);
    expect(accepted.json().error.code).toBe('invite_expired');
    // Not marked spent: "expired" stays the sentence on a second attempt.
    expect((await accept(code, drummer.session)).json().error.code).toBe('invite_expired');
    expect(membersOf(band.id)).toHaveLength(1);
  });
});

/**
 * An invited person has no membership row until they accept, so a members
 * list built from `band_members` alone draws them as absent. That is the
 * conflation of "issued" with "in use" the token activity fix removed for
 * machines, and it is worse for people: the inviter reads the empty square as
 * a link that never sent.
 */
describe('GET /bands/:id/members, with an invite out', () => {
  function membersFrom(bandId: string, cookie = session) {
    return server
      .inject({ method: 'GET', url: `/bands/${bandId}/members`, cookies: { [SESSION_COOKIE]: cookie } })
      .then((response) => response.json().members as Record<string, unknown>[]);
  }

  it('should name the invite nobody has opened, with no address on it', async () => {
    // Given
    const band = await myBand();
    await inviteTo(band.id);

    // When
    const members = await membersFrom(band.id);

    // Then — two squares from one person: the owner, and a link out. Nobody
    // is named on the second, because no mailer means nobody was addressed.
    expect(members).toHaveLength(2);
    expect(members[0]).toMatchObject({ status: 'joined', email: OWNER.email, role: 'owner' });
    expect(members[1]).toMatchObject({ status: 'invited', invitedBy: OWNER.email });
    expect(members[1]).not.toHaveProperty('email');
    expect(Date.parse(members[1].expiresAt as string)).toBeGreaterThan(Date.now());
  });

  it('should turn the invite into a person when it is accepted', async () => {
    // Given
    const band = await myBand();
    const code = await inviteTo(band.id);
    const drummer = await signUp('drummer@example.com');

    // When
    await accept(code, drummer.session);

    // Then — still two squares, and the second one has a name on it now.
    const members = await membersFrom(band.id);
    expect(members).toHaveLength(2);
    expect(members.map((member) => member.status)).toEqual(['joined', 'joined']);
    expect(members[1]).toMatchObject({ email: 'drummer@example.com', role: 'member' });
  });

  it('should forget an invite that ran out', async () => {
    // Given
    const band = await myBand();
    await inviteTo(band.id);

    // When
    expire();

    // Then — a link that stopped working is not somebody on their way. The
    // square would stay up forever, saying wait for them.
    expect(await membersFrom(band.id)).toHaveLength(1);
  });

  it('should show an invited member the same list', async () => {
    // Given a band the drummer joined, with a second link still out
    const band = await myBand();
    const drummer = await signUp('drummer@example.com');
    await accept(await inviteTo(band.id), drummer.session);
    await inviteTo(band.id);

    // When
    const members = await membersFrom(band.id, drummer.session);

    // Then — the band is the same band whichever member is looking at it.
    expect(members.map((member) => member.status)).toEqual(['joined', 'joined', 'invited']);
  });
});

describe('GET /scores/:id/members', () => {
  it('should name the score’s band and list the band’s invites', async () => {
    // Given
    const band = await myBand();
    const score = await createScore();
    await inviteTo(band.id);

    // When
    const response = await server.inject({
      method: 'GET',
      url: `/scores/${score.id}/members`,
      cookies: { [SESSION_COOKIE]: session },
    });

    // Then — the score page invites to the band, so it has to know which.
    expect(response.json().band).toEqual({ id: band.id, name: 'player', role: 'owner' });
    expect(response.json().members.map((m: { status: string }) => m.status)).toEqual([
      'joined',
      'invited',
    ]);
  });
});

describe('housekeeping', () => {
  it('should drop a band’s dead invites as the next one is made', async () => {
    // Given
    const band = await myBand();
    const drummer = await signUp('drummer@example.com');
    await accept(await inviteTo(band.id), drummer.session);
    await inviteTo(band.id);
    expire();

    // When
    await inviteTo(band.id);

    // Then — only the newest survives: one spent, one expired, both collected.
    expect(handle.db.select().from(bandInvites).all()).toHaveLength(1);
  });

  it('should sweep what outlived its expiry', async () => {
    // Given
    const band = await myBand();
    await inviteTo(band.id);
    expire();

    // When / Then
    expect(purgeExpiredInvites(handle.db)).toBe(1);
    expect(handle.db.select().from(bandInvites).all()).toEqual([]);
  });

  it('should take a band’s invites with the band', async () => {
    // Given
    const band = await myBand();
    await inviteTo(band.id);

    // When
    handle.db.delete(bands).where(eq(bands.id, band.id)).run();

    // Then — the cascade, so a deleted band cannot leave a live way in.
    expect(handle.db.select().from(bandInvites).all()).toEqual([]);
  });
});
