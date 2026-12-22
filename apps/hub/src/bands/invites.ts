/**
 * Adding someone to a band, as a link — the hub has no mailer, so an invite
 * cannot be addressed to anybody. Joining the band is what gives them every
 * score it owns (ADR 0012).
 *
 * `claims.ts` again, decision for decision: sha256 of the code and never the
 * code, single-use in the UPDATE's own WHERE, peek and accept separate so a
 * screen can name the band first. It differs in two ways, both because the
 * far end is a person rather than an app on the same machine: it lives for
 * days, and accepting needs a session because it adds an *account* to a band.
 */

import { createHash, randomBytes } from 'node:crypto';
import rateLimit from '@fastify/rate-limit';
import { and, eq, gt, isNotNull, isNull, lte, or } from 'drizzle-orm';
import type { FastifyInstance } from 'fastify';
import { errorBody } from '../app/errors';
import { requireAccount } from '../auth/session-guard';
import type { HubDatabase } from '../db/client';
import { accounts, bandInvites, bands } from '../db/schema';
import { newId } from '../ids';
import { addBandMember, readMemberBand } from './bands';

/** Long enough to survive a weekend, short enough that one forgotten in a chat
 * thread stops working before anybody has changed bands. */
export const INVITE_TTL_MS = 7 * 24 * 60 * 60 * 1000;

const CODE_BYTES = 32;

type InviteLookup =
  | { status: 'valid'; bandId: string; bandName: string; invitedBy: string }
  | { status: 'accepted' }
  | { status: 'expired' }
  | { status: 'unknown' };

type InviteAcceptance =
  | { status: 'joined'; bandId: string; bandName: string }
  | { status: 'already_a_member'; bandName: string }
  | { status: 'accepted' }
  | { status: 'expired' }
  | { status: 'unknown' };

/** Mints an invite, collecting that band's dead ones on the way past. */
export function createBandInvite(
  db: HubDatabase,
  bandId: string,
  invitedBy: string,
  now: Date = new Date()
) {
  const code = randomBytes(CODE_BYTES).toString('base64url');
  const expiresAt = new Date(now.getTime() + INVITE_TTL_MS);

  db.delete(bandInvites)
    .where(
      and(
        eq(bandInvites.bandId, bandId),
        or(lte(bandInvites.expiresAt, now), isNotNull(bandInvites.acceptedAt))
      )
    )
    .run();

  db.insert(bandInvites)
    .values({
      id: newId(),
      codeHash: hashCode(code),
      bandId,
      invitedBy,
      createdAt: now,
      expiresAt,
      acceptedAt: null,
    })
    .run();

  return { code, expiresAt };
}

/**
 * What the accept screen may say before anyone agrees to anything. Consumes
 * nothing — accepting to fill a screen would burn the invite on every cancel.
 * The band's name comes from here rather than the link, so a crafted link
 * cannot say *The Beatles* and put someone in something else.
 */
export function peekBandInvite(
  db: HubDatabase,
  code: string,
  now: Date = new Date()
): InviteLookup {
  const row = db
    .select({
      expiresAt: bandInvites.expiresAt,
      acceptedAt: bandInvites.acceptedAt,
      bandId: bands.id,
      bandName: bands.name,
      // The only name an account has until someone types one.
      invitedBy: accounts.email,
    })
    .from(bandInvites)
    .innerJoin(bands, eq(bandInvites.bandId, bands.id))
    .innerJoin(accounts, eq(bandInvites.invitedBy, accounts.id))
    .where(eq(bandInvites.codeHash, hashCode(code)))
    .get();

  if (!row) return { status: 'unknown' };
  if (row.acceptedAt !== null) return { status: 'accepted' };
  if (row.expiresAt.getTime() <= now.getTime()) return { status: 'expired' };

  return {
    status: 'valid',
    bandId: row.bandId,
    bandName: row.bandName,
    invitedBy: row.invitedBy,
  };
}

/**
 * Spends the invite and writes the membership.
 *
 * Nothing here reads the invite to decide whether it is still good: the
 * UPDATE's own WHERE carries `accepted_at IS NULL`, and one changed row is the
 * proof that this caller is the one that got it. A read followed by a write
 * would let two people who both read "not yet accepted" both join. The peek
 * afterwards only turns "no rows changed" into the right sentence.
 *
 * The one read up front asks a different question — is this caller already in
 * the band — and exists so the unique index on `band_members` cannot throw
 * when the inviter opens their own link.
 */
export function acceptBandInvite(
  db: HubDatabase,
  code: string,
  accountId: string,
  now: Date = new Date()
): InviteAcceptance {
  const codeHash = hashCode(code);
  const band = invitedBand(db, codeHash);

  // Refused without spending it, so it is still there for whoever it was for.
  if (band && readMemberBand(db, band.id, accountId)) {
    return { status: 'already_a_member', bandName: band.name };
  }

  const spent = db
    .update(bandInvites)
    .set({ acceptedAt: now })
    .where(
      and(
        eq(bandInvites.codeHash, codeHash),
        isNull(bandInvites.acceptedAt),
        // An expired invite is left alone rather than marked accepted, so the
        // sweep can still recognise it for what it is.
        gt(bandInvites.expiresAt, now)
      )
    )
    .run();

  if (spent.changes !== 1) {
    const why = peekBandInvite(db, code, now);
    // `valid` is unreachable: the UPDATE takes every valid invite. If it ever
    // is reached, someone spent it between the two statements, and "already
    // used" is the honest answer.
    return why.status === 'valid' ? { status: 'accepted' } : why;
  }

  // Unreachable: the UPDATE matched a row, so the invite is there and the
  // foreign key means the band is too.
  if (!band) return { status: 'unknown' };

  addBandMember(db, band.id, accountId, 'member', now);

  return { status: 'joined', bandId: band.id, bandName: band.name };
}

/** Which band a code names, whatever state the invite is in. */
function invitedBand(db: HubDatabase, codeHash: string) {
  return db
    .select({ id: bands.id, name: bands.name })
    .from(bandInvites)
    .innerJoin(bands, eq(bandInvites.bandId, bands.id))
    .where(eq(bandInvites.codeHash, codeHash))
    .get();
}

/** Startup hygiene, as with sessions and claims. */
export function purgeExpiredInvites(db: HubDatabase, now: Date = new Date()): number {
  return db.delete(bandInvites).where(lte(bandInvites.expiresAt, now)).run().changes;
}

function hashCode(code: string): string {
  return createHash('sha256').update(code).digest('hex');
}

// ---------------------------------------------------------------------------
// Routes
// ---------------------------------------------------------------------------

export interface InviteRoutesOptions {
  db: HubDatabase;
  cookieSecure: boolean;
}

/** Not what makes a 256-bit code unguessable — what stops an endpoint that
 * answers without a session being used to keep the hub busy. */
const INVITE_LIMIT = { max: 60, timeWindow: '1 hour' };

export async function inviteRoutes(fastify: FastifyInstance, opts: InviteRoutesOptions) {
  const { db, cookieSecure } = opts;

  await fastify.register(rateLimit, {
    global: false,
    errorResponseBuilder: (_request, context) =>
      Object.assign(new Error(`Too many attempts. Try again in ${context.after}.`), {
        statusCode: 429,
        code: 'rate_limited',
      }),
  });

  /**
   * Open on purpose: the person holding the link may not have an account yet,
   * and being asked to sign up before being told what for is how an invite
   * gets ignored. It names the inviter, because who is asking is half of what
   * the invitee is agreeing to — and anyone holding this code can join the
   * band anyway, which is the larger disclosure by far.
   */
  fastify.get('/:code', { config: { rateLimit: INVITE_LIMIT } }, async (request, reply) => {
    const { code } = request.params as { code: string };
    const invite = peekBandInvite(db, code);

    if (invite.status !== 'valid') {
      return reply.code(inviteStatus(invite.status)).send(inviteError(invite.status));
    }

    return reply.send({ bandName: invite.bandName, invitedBy: invite.invitedBy });
  });

  /**
   * Hands back nothing but the band joined. Deliberately not a clone url and
   * a token: this puts a person in a band, and getting a score onto a machine
   * is the Clone button and `claims.ts`.
   */
  fastify.post('/:code', { config: { rateLimit: INVITE_LIMIT } }, async (request, reply) => {
    const account = requireAccount(db, request, reply, cookieSecure);
    if (!account) return reply;

    const { code } = request.params as { code: string };
    const accepted = acceptBandInvite(db, code, account.id);

    if (accepted.status === 'already_a_member') {
      return reply
        .code(409)
        .send(errorBody('already_a_member', `You are already in ${accepted.bandName}.`));
    }

    if (accepted.status !== 'joined') {
      return reply.code(inviteStatus(accepted.status)).send(inviteError(accepted.status));
    }

    return reply.code(201).send({ id: accepted.bandId, name: accepted.bandName, role: 'member' });
  });
}

/** 404 for a code that names nothing, 410 for one that did — as with claims,
 * the caller already held a code and the refusals need different sentences. */
function inviteStatus(status: 'unknown' | 'expired' | 'accepted'): number {
  return status === 'unknown' ? 404 : 410;
}

function inviteError(status: 'unknown' | 'expired' | 'accepted') {
  switch (status) {
    case 'expired':
      return errorBody('invite_expired', 'That invite has expired. Ask for a new link.');
    case 'accepted':
      return errorBody('invite_accepted', 'That invite has already been used. Ask for a new link.');
    default:
      return errorBody('no_such_invite', 'That link does not name anything.');
  }
}
