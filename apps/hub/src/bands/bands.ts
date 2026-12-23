/**
 * Who is in which band. Membership is to the band, never to a score: being in
 * a band is what makes every one of its scores yours (ADR 0012).
 */

import { and, asc, eq, gt, isNull } from 'drizzle-orm';
import type { HubDatabase } from '../db/client';
import { accounts, bandInvites, bandMembers, bands } from '../db/schema';
import { newId } from '../ids';

export type BandRole = 'owner' | 'member';

/** A band as one of its members sees it. */
export interface MemberBand {
  id: string;
  name: string;
  role: BandRole;
}

/** A band with its first member, its owner. Callers wrap it in their own transaction. */
export function createBand(
  db: HubDatabase,
  name: string,
  ownerId: string,
  now: Date = new Date()
): string {
  const id = newId();
  db.insert(bands).values({ id, name, createdAt: now }).run();
  addBandMember(db, id, ownerId, 'owner', now);
  return id;
}

/**
 * The unique index on `(band_id, account_id)` means a second call for the same
 * pair throws rather than quietly making a person a member twice.
 */
export function addBandMember(
  db: HubDatabase,
  bandId: string,
  accountId: string,
  role: BandRole,
  now: Date = new Date()
): void {
  db.insert(bandMembers).values({ id: newId(), bandId, accountId, role, createdAt: now }).run();
}

/** Null covers "no such band" and "not yours", as a score read does. */
export function readMemberBand(
  db: HubDatabase,
  bandId: string,
  accountId: string
): MemberBand | null {
  const row = db
    .select({ id: bands.id, name: bands.name, role: bandMembers.role })
    .from(bandMembers)
    .innerJoin(bands, eq(bandMembers.bandId, bands.id))
    .where(and(eq(bandMembers.bandId, bandId), eq(bandMembers.accountId, accountId)))
    .get();
  return row ?? null;
}

/** Whether the caller may is the route's question, not this one's. */
export function renameBand(db: HubDatabase, bandId: string, name: string): void {
  db.update(bands).set({ name }).where(eq(bands.id, bandId)).run();
}

/** Every band this account is in, oldest membership first — the band of one leads. */
export function listMemberBands(db: HubDatabase, accountId: string): MemberBand[] {
  return db
    .select({ id: bands.id, name: bands.name, role: bandMembers.role })
    .from(bandMembers)
    .innerJoin(bands, eq(bandMembers.bandId, bands.id))
    .where(eq(bandMembers.accountId, accountId))
    .orderBy(asc(bandMembers.createdAt))
    .all();
}

/**
 * A member, as a band's page names them — or a link held out to somebody who
 * has not arrived yet.
 *
 * The second case is why this is a union rather than a row of `band_members`.
 * An invited person has no membership at all until they accept, so a list of
 * memberships draws them as *absent*, and the inviter reads the gap as a link
 * that never sent.
 *
 * `id` is what the square is keyed by and nothing more: the account for
 * someone who is here, the invite for someone who is not. An invited person
 * has neither an account nor an address — there is no mailer, so nobody is
 * named until they accept — which is exactly what the union stops a caller
 * from forgetting.
 */
export type BandMemberEntry =
  | {
      status: 'joined';
      id: string;
      /**
       * Accounts have no display name yet, so this is the only thing a person
       * is called. The screen derives initials from the local part and keeps
       * the address itself for the tooltip — which is also how a version's
       * author is matched to a member, since git records an email and nothing
       * else.
       */
      email: string;
      role: BandRole;
    }
  | { status: 'invited'; id: string; invitedBy: string; expiresAt: Date };

/**
 * Everyone in a band, oldest first — the owner who made it leads, and the
 * invites nobody has opened yet come after the people who are here.
 *
 * Two queries rather than a union: the two halves carry different columns,
 * and an invite has no account to join to.
 */
export function listBandMembers(
  db: HubDatabase,
  bandId: string,
  now: Date = new Date()
): BandMemberEntry[] {
  const joined = db
    .select({ id: bandMembers.accountId, email: accounts.email, role: bandMembers.role })
    .from(bandMembers)
    .innerJoin(accounts, eq(bandMembers.accountId, accounts.id))
    .where(eq(bandMembers.bandId, bandId))
    .orderBy(asc(bandMembers.createdAt))
    .all();

  // Unaccepted and unexpired only. An invite that has been spent is the
  // membership row above it, and a dead one is a person who never came.
  const invited = db
    .select({ id: bandInvites.id, invitedBy: accounts.email, expiresAt: bandInvites.expiresAt })
    .from(bandInvites)
    .innerJoin(accounts, eq(bandInvites.invitedBy, accounts.id))
    .where(
      and(
        eq(bandInvites.bandId, bandId),
        isNull(bandInvites.acceptedAt),
        gt(bandInvites.expiresAt, now)
      )
    )
    .orderBy(asc(bandInvites.createdAt))
    .all();

  return [
    ...joined.map((row) => ({ status: 'joined' as const, ...row })),
    ...invited.map((row) => ({ status: 'invited' as const, ...row })),
  ];
}

/** What crosses the wire: the union with its date as ISO. */
export function serializeMembers(members: BandMemberEntry[]) {
  return members.map((member) =>
    member.status === 'invited' ? { ...member, expiresAt: member.expiresAt.toISOString() } : member
  );
}

/** What signup calls a solo musician's band: the email's local part. */
export function bandNameFor(email: string): string {
  return email.split('@')[0] || email;
}
