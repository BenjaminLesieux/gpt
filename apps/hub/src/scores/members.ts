/**
 * Who may touch a score: the members of the band that owns it.
 *
 * Every score route asks this module rather than repeating the join, because a
 * call site that forgets is a score someone loses or one they gain, and both
 * are silent.
 *
 * A read returns [`MemberScore`], which carries the band's id — the first
 * segment of the repository path, `<band>/<score>.git` — so every path and
 * clone URL is built from the score and never from the session holding it.
 */

import { and, desc, eq } from 'drizzle-orm';
import type { BandRole } from '../bands/bands';
import type { HubDatabase } from '../db/client';
import { bandMembers, scores, songs } from '../db/schema';

export type ScoreRole = BandRole;

/** A score as one of its members sees it. */
export interface MemberScore {
  id: string;
  songId: string;
  /** The song's name. A score has none of its own, so renaming the song renames it. */
  name: string;
  createdAt: Date;
  /** The band that owns it. Everything that builds a path or a clone URL wants this. */
  bandId: string;
  /** What this caller is to the band. */
  role: ScoreRole;
}

const columns = {
  id: scores.id,
  songId: scores.songId,
  name: songs.name,
  createdAt: scores.createdAt,
  bandId: scores.bandId,
  role: bandMembers.role,
};

/**
 * The score, if this account is a member of it. Null covers both "no such
 * score" and "not yours" on purpose: every caller turns it into the same 404,
 * because which of the two it is is not the caller's business.
 */
export function readMemberScore(
  db: HubDatabase,
  scoreId: string,
  accountId: string
): MemberScore | null {
  const row = db
    .select(columns)
    .from(scores)
    .innerJoin(songs, eq(scores.songId, songs.id))
    .innerJoin(
      bandMembers,
      and(eq(bandMembers.bandId, scores.bandId), eq(bandMembers.accountId, accountId))
    )
    .where(eq(scores.id, scoreId))
    .get();

  return row ?? null;
}

/** Every score this account is a member of, newest first. */
export function listMemberScores(db: HubDatabase, accountId: string): MemberScore[] {
  return db
    .select(columns)
    .from(scores)
    .innerJoin(songs, eq(scores.songId, songs.id))
    .innerJoin(bandMembers, eq(bandMembers.bandId, scores.bandId))
    .where(eq(bandMembers.accountId, accountId))
    .orderBy(desc(scores.createdAt))
    .all();
}
