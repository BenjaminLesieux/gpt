import { mkdtemp, readdir, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import * as path from 'node:path';
import { eq } from 'drizzle-orm';
import Fastify from 'fastify';
import type { FastifyInstance } from 'fastify';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { app } from '../app/app';
import { SESSION_COOKIE } from '../auth/cookie';
import { addBandMember } from '../bands/bands';
import { migrateToLatest, openDatabase } from '../db/client';
import type { HubDatabaseHandle } from '../db/client';
import { scores, songs } from '../db/schema';

const MIGRATIONS = path.join(import.meta.dirname, '..', 'db', 'migrations');

interface Person {
  id: string;
  session: string;
  bandId: string;
}

let handle: HubDatabaseHandle;
let server: FastifyInstance;
let gitRoot: string;
let player: Person;

function as(person: Person, method: 'GET' | 'POST' | 'PATCH' | 'DELETE', url: string, payload?: object) {
  return server.inject({ method, url, payload, cookies: { [SESSION_COOKIE]: person.session } });
}

async function signUp(email: string): Promise<Person> {
  const response = await server.inject({
    method: 'POST',
    url: '/auth/signup',
    payload: { email, password: 'a decent passphrase' },
  });
  const cookie = response.cookies.find((c) => c.name === SESSION_COOKIE);
  if (!cookie) throw new Error('signup issued no session cookie');
  const person = { id: response.json().id, session: cookie.value, bandId: '' };
  person.bandId = (await as(person, 'GET', '/bands')).json()[0].id;
  return person;
}

async function createSong(name = 'Blackbird', person = player): Promise<string> {
  const response = await as(person, 'POST', `/bands/${person.bandId}/songs`, { name });
  expect(response.statusCode).toBe(201);
  return response.json().id;
}

async function songsOf(person: Person) {
  return (await as(person, 'GET', `/bands/${person.bandId}/songs`)).json();
}

/** The repositories on disk for a band, which has no directory before its first. */
async function repositories(bandId: string): Promise<string[]> {
  if (!(await readdir(gitRoot)).includes(bandId)) return [];
  return readdir(path.join(gitRoot, bandId));
}

beforeEach(async () => {
  gitRoot = await mkdtemp(path.join(tmpdir(), 'orphee-songs-'));
  handle = openDatabase(':memory:');
  migrateToLatest(handle.db, MIGRATIONS);

  server = Fastify();
  await server.register(app, {
    db: handle.db,
    cookieSecure: false,
    gitRoot,
    publicUrl: 'https://hub.example.com',
  });
  await server.ready();
  player = await signUp('player@example.com');
});

afterEach(async () => {
  await server.close();
  handle?.close();
  await rm(gitRoot, { recursive: true, force: true });
});

describe('a song', () => {
  it('should exist without a score', async () => {
    // Given / When
    const id = await createSong('  Blackbird  ');

    // Then — the ordinary state of a phone recording nobody has tabbed.
    expect(await songsOf(player)).toEqual([
      {
        id,
        bandId: player.bandId,
        name: 'Blackbird',
        stage: 'idea',
        shelvedAt: null,
        createdAt: expect.any(String),
        hasScore: false,
        scoreId: null,
      },
    ]);
    expect(await repositories(player.bandId)).toEqual([]);
  });

  it('should gain exactly one score', async () => {
    // Given
    const id = await createSong();

    // When
    const first = await as(player, 'POST', `/songs/${id}/score`);
    const second = await as(player, 'POST', `/songs/${id}/score`);

    // Then
    expect(first.statusCode).toBe(201);
    expect(first.json()).toMatchObject({ songId: id, name: 'Blackbird', username: player.bandId });
    expect(second.statusCode).toBe(409);
    expect(second.json().error.code).toBe('already_has_a_score');
    expect(await songsOf(player)).toMatchObject([{ hasScore: true, scoreId: first.json().id }]);
    expect(await repositories(player.bandId)).toEqual([`${first.json().id}.git`]);
  });

  it('should gain one score when two people add it at once', async () => {
    // Given
    const id = await createSong();

    // When
    const answers = await Promise.all([
      as(player, 'POST', `/songs/${id}/score`),
      as(player, 'POST', `/songs/${id}/score`),
    ]);

    // Then — and the loser leaves no repository behind.
    expect(answers.map((a) => a.statusCode).sort()).toEqual([201, 409]);
    const winner = answers.find((a) => a.statusCode === 201);
    expect(await repositories(player.bandId)).toEqual([`${winner?.json().id}.git`]);
  });

  it('should take its score with it when it is deleted', async () => {
    // Given
    const id = await createSong();
    await as(player, 'POST', `/songs/${id}/score`);

    // When
    handle.db.delete(songs).where(eq(songs.id, id)).run();

    // Then
    expect(handle.db.select().from(scores).all()).toEqual([]);
  });

  it('should refuse a name that is empty once trimmed', async () => {
    // Given
    const id = await createSong();

    // When / Then
    for (const response of [
      await as(player, 'POST', `/bands/${player.bandId}/songs`, { name: '   ' }),
      await as(player, 'PATCH', `/songs/${id}`, { name: '   ' }),
    ]) {
      expect(response.statusCode).toBe(400);
      expect(response.json().error.code).toBe('invalid_request');
    }
    expect(await songsOf(player)).toMatchObject([{ name: 'Blackbird' }]);
  });
});

describe('renaming a song', () => {
  it('should rename what the score page and the clone dialog show', async () => {
    // Given a song with a score, and a clone link already held out
    const id = await createSong();
    const scoreId = (await as(player, 'POST', `/songs/${id}/score`)).json().id;
    const claim = (await as(player, 'POST', `/scores/${scoreId}/clone-claims`)).json();

    // When
    const renamed = await as(player, 'PATCH', `/songs/${id}`, { name: 'Blackbird (live)' });

    // Then
    expect(renamed.json()).toMatchObject({ id, name: 'Blackbird (live)', scoreId });
    const page = await as(player, 'GET', `/scores/${scoreId}/members`);
    expect(page.json()).toMatchObject({ songId: id, name: 'Blackbird (live)' });
    const list = await as(player, 'GET', '/scores');
    expect(list.json()).toMatchObject([{ id: scoreId, name: 'Blackbird (live)' }]);
    const dialog = await server.inject({ method: 'GET', url: `/claims/${claim.code}` });
    expect(dialog.json().scoreName).toBe('Blackbird (live)');
    const redeemed = await server.inject({ method: 'POST', url: `/claims/${claim.code}` });
    expect(redeemed.json().name).toBe('Blackbird (live)');
  });

  it('should say which band it is in, to the band only', async () => {
    // Given
    const id = await createSong();
    const stranger = await signUp('stranger@example.com');

    // Then
    expect((await as(player, 'GET', `/songs/${id}/band`)).json()).toMatchObject({
      id,
      name: 'Blackbird',
      scoreId: null,
      band: { id: player.bandId, role: 'owner' },
    });
    expect((await as(stranger, 'GET', `/songs/${id}/band`)).statusCode).toBe(404);
  });

  it('should be open to any member of the band', async () => {
    // Given
    const id = await createSong();
    const drummer = await signUp('drummer@example.com');
    addBandMember(handle.db, player.bandId, drummer.id, 'member');

    // When
    const renamed = await as(drummer, 'PATCH', `/songs/${id}`, { name: 'Yesterday' });

    // Then
    expect(renamed.statusCode).toBe(200);
    expect(await songsOf(player)).toMatchObject([{ name: 'Yesterday' }]);
  });
});

/** Somebody who is in the player's band without owning it. */
async function bandmate(): Promise<Person> {
  const drummer = await signUp('drummer@example.com');
  addBandMember(handle.db, player.bandId, drummer.id, 'member');
  return drummer;
}

async function eventsOf(person: Person, query = '') {
  return (await as(person, 'GET', `/bands/${player.bandId}/events${query}`)).json();
}

describe('a song’s stage', () => {
  it('should move in any direction, by any member', async () => {
    // Given
    const id = await createSong();
    const drummer = await bandmate();

    // When / Then
    for (const stage of ['finished', 'writing']) {
      const moved = await as(drummer, 'PATCH', `/songs/${id}`, { stage });
      expect(moved.json()).toMatchObject({ id, name: 'Blackbird', stage });
    }
    expect(await songsOf(player)).toMatchObject([{ stage: 'writing' }]);
  });

  it('should refuse one that does not exist, and a change that says nothing', async () => {
    // Given
    const id = await createSong();

    // When / Then
    for (const payload of [{ stage: 'mastered' }, { shelved: 'yes' }, {}]) {
      const response = await as(player, 'PATCH', `/songs/${id}`, payload);
      expect(response.statusCode, JSON.stringify(payload)).toBe(400);
      expect(response.json().error.code).toBe('invalid_request');
    }
    expect((await eventsOf(player)).total).toBe(1);
  });
});

describe('shelving a song', () => {
  it('should hide it from the list until it is asked for or unshelved', async () => {
    // Given
    const id = await createSong();
    await as(player, 'PATCH', `/songs/${id}`, { stage: 'arranging' });

    // When
    const shelved = await as(player, 'PATCH', `/songs/${id}`, { shelved: true });

    // Then
    expect(shelved.json().shelvedAt).toEqual(expect.any(String));
    expect(await songsOf(player)).toEqual([]);
    const all = await as(player, 'GET', `/bands/${player.bandId}/songs?shelved=1`);
    expect(all.json()).toMatchObject([{ id, stage: 'arranging' }]);
    expect((await as(player, 'GET', `/songs/${id}/band`)).statusCode).toBe(200);

    // When
    await as(player, 'PATCH', `/songs/${id}`, { shelved: false });

    // Then
    expect(await songsOf(player)).toMatchObject([{ id, stage: 'arranging', shelvedAt: null }]);
  });
});

describe('the band’s events', () => {
  it('should name who made each change, once, newest first', async () => {
    // Given
    const id = await createSong();
    const drummer = await bandmate();

    // When
    await as(drummer, 'PATCH', `/songs/${id}`, { name: 'Yesterday' });
    await as(player, 'PATCH', `/songs/${id}`, { stage: 'writing' });
    await as(drummer, 'PATCH', `/songs/${id}`, { shelved: true });
    await as(player, 'PATCH', `/songs/${id}`, { shelved: false });

    // Then
    const owner = 'player@example.com';
    const member = 'drummer@example.com';
    const name = 'Yesterday';
    expect(await eventsOf(player)).toMatchObject({
      total: 5,
      events: [
        { kind: 'song_unshelved', by: owner, songId: id, data: { name } },
        { kind: 'song_shelved', by: member, data: { name } },
        { kind: 'stage_changed', by: owner, data: { name, from: 'idea', to: 'writing' } },
        { kind: 'song_renamed', by: member, data: { name, from: 'Blackbird' } },
        { kind: 'song_created', by: owner, data: { name: 'Blackbird' } },
      ],
    });
  });

  it('should record one event per change, and none for what was already so', async () => {
    // Given
    const id = await createSong();

    // When
    const changes = { name: 'Yesterday', stage: 'writing', shelved: true };
    const first = await as(player, 'PATCH', `/songs/${id}`, changes);
    const again = await as(player, 'PATCH', `/songs/${id}`, changes);

    // Then
    expect(again.json()).toEqual(first.json());
    expect((await eventsOf(player)).events.map((e: { kind: string }) => e.kind)).toEqual([
      'song_shelved',
      'stage_changed',
      'song_renamed',
      'song_created',
    ]);
  });

  it('should narrow to one song, and come a page at a time', async () => {
    // Given
    const id = await createSong();
    await createSong('Yesterday');
    await as(player, 'PATCH', `/songs/${id}`, { stage: 'writing' });

    // Then
    expect((await eventsOf(player)).total).toBe(3);
    expect(await eventsOf(player, `?song=${id}&limit=1&skip=1`)).toMatchObject({
      total: 2,
      events: [{ kind: 'song_created', data: { name: 'Blackbird' } }],
    });
    const refused = await as(player, 'GET', `/bands/${player.bandId}/events?limit=0`);
    expect(refused.statusCode).toBe(400);
  });
});

describe('deleting a song', () => {
  it('should take its score and repository, and leave what happened', async () => {
    // Given
    const id = await createSong();
    await as(player, 'POST', `/songs/${id}/score`);

    // When
    const deleted = await as(player, 'DELETE', `/songs/${id}`);

    // Then
    expect(deleted.statusCode).toBe(204);
    expect((await as(player, 'GET', `/songs/${id}/band`)).statusCode).toBe(404);
    expect(handle.db.select().from(scores).all()).toEqual([]);
    expect(await repositories(player.bandId)).toEqual([]);
    expect((await eventsOf(player)).events).toMatchObject([
      { kind: 'song_deleted', by: 'player@example.com', songId: null, data: { name: 'Blackbird' } },
      { kind: 'song_created', songId: null, data: { name: 'Blackbird' } },
    ]);
  });

  it('should be refused to a member who does not own the band', async () => {
    // Given
    const id = await createSong();
    await as(player, 'POST', `/songs/${id}/score`);
    const drummer = await bandmate();

    // When
    const refused = await as(drummer, 'DELETE', `/songs/${id}`);

    // Then
    expect(refused.statusCode).toBe(403);
    expect(refused.json().error.code).toBe('not_the_owner');
    expect(await songsOf(player)).toMatchObject([{ id, hasScore: true }]);
    expect(await repositories(player.bandId)).toHaveLength(1);
  });
});

describe('a song in a band somebody is not in', () => {
  it('should answer as if neither the song nor the band existed', async () => {
    // Given
    const id = await createSong();
    const stranger = await signUp('stranger@example.com');

    // When / Then
    for (const [method, theirs, missing] of [
      ['GET', `/bands/${player.bandId}/songs`, '/bands/nosuchbandid/songs'],
      ['POST', `/bands/${player.bandId}/songs`, '/bands/nosuchbandid/songs'],
      ['PATCH', `/songs/${id}`, '/songs/nosuchsongid'],
      ['DELETE', `/songs/${id}`, '/songs/nosuchsongid'],
      ['GET', `/bands/${player.bandId}/events`, '/bands/nosuchbandid/events'],
      ['POST', `/songs/${id}/score`, '/songs/nosuchsongid/score'],
    ] as const) {
      const payload = method === 'GET' ? undefined : { name: 'Mine now' };
      const refused = await as(stranger, method, theirs, payload);
      expect(refused.statusCode, `${method} ${theirs}`).toBe(404);
      expect(refused.json()).toEqual((await as(stranger, method, missing, payload)).json());
    }
    expect(await songsOf(player)).toMatchObject([{ name: 'Blackbird', hasScore: false }]);
    expect(await repositories(player.bandId)).toEqual([]);
  });

  it('should need a session', async () => {
    // Given
    const id = await createSong();

    // When / Then
    for (const [method, url] of [
      ['GET', `/bands/${player.bandId}/songs`],
      ['POST', `/bands/${player.bandId}/songs`],
      ['PATCH', `/songs/${id}`],
      ['DELETE', `/songs/${id}`],
      ['GET', `/bands/${player.bandId}/events`],
      ['POST', `/songs/${id}/score`],
    ] as const) {
      const response = await server.inject({ method, url });
      expect(response.statusCode, `${method} ${url}`).toBe(401);
    }
  });
});

describe('POST /scores', () => {
  it('should be gone, now that a score starts from its song', async () => {
    expect((await as(player, 'POST', '/scores', { name: 'Blackbird' })).statusCode).toBe(404);
  });
});
