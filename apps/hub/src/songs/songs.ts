import { and, desc, eq } from 'drizzle-orm';
import type { HubDatabase } from '../db/client';
import { bandMembers, scores, songs } from '../db/schema';
import { newId } from '../ids';

/** A song, and the score it has if anyone has tabbed it. */
export interface BandSong {
  id: string;
  bandId: string;
  name: string;
  createdAt: Date;
  scoreId: string | null;
}

const columns = {
  id: songs.id,
  bandId: songs.bandId,
  name: songs.name,
  createdAt: songs.createdAt,
  scoreId: scores.id,
};

/** Whether the caller is in the band is the route's question, not this one's. */
export function createSong(
  db: HubDatabase,
  bandId: string,
  name: string,
  now: Date = new Date()
): BandSong {
  const id = newId();
  db.insert(songs).values({ id, bandId, name, createdAt: now }).run();
  return { id, bandId, name, createdAt: now, scoreId: null };
}

/** Null covers "no such song" and "not yours", as a score read does. */
export function readMemberSong(
  db: HubDatabase,
  songId: string,
  accountId: string
): BandSong | null {
  const row = db
    .select(columns)
    .from(songs)
    .innerJoin(
      bandMembers,
      and(eq(bandMembers.bandId, songs.bandId), eq(bandMembers.accountId, accountId))
    )
    .leftJoin(scores, eq(scores.songId, songs.id))
    .where(eq(songs.id, songId))
    .get();

  return row ?? null;
}

/** Every song of a band, newest first. */
export function listBandSongs(db: HubDatabase, bandId: string): BandSong[] {
  return db
    .select(columns)
    .from(songs)
    .leftJoin(scores, eq(scores.songId, songs.id))
    .where(eq(songs.bandId, bandId))
    .orderBy(desc(songs.createdAt))
    .all();
}

export function renameSong(db: HubDatabase, songId: string, name: string): void {
  db.update(songs).set({ name }).where(eq(songs.id, songId)).run();
}
