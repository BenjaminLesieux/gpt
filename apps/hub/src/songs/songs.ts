import { and, desc, eq, isNull } from 'drizzle-orm';
import { recordEvent } from '../bands/events';
import type { HubDatabase } from '../db/client';
import type { BandEventDetail, SongStage } from '../db/schema';
import { bandMembers, scores, songs } from '../db/schema';
import { newId } from '../ids';

/** A song, and the score it has if anyone has tabbed it. */
export interface BandSong {
  id: string;
  bandId: string;
  name: string;
  stage: SongStage;
  /** Null unless the band has given up on it. */
  shelvedAt: Date | null;
  createdAt: Date;
  scoreId: string | null;
}

const columns = {
  id: songs.id,
  bandId: songs.bandId,
  name: songs.name,
  stage: songs.stage,
  shelvedAt: songs.shelvedAt,
  createdAt: songs.createdAt,
  scoreId: scores.id,
};

/** Whether the caller is in the band is the route's question, not this one's. */
export function createSong(
  db: HubDatabase,
  bandId: string,
  name: string,
  accountId: string,
  now: Date = new Date()
): BandSong {
  const song = { id: newId(), bandId, name, stage: 'idea', shelvedAt: null, createdAt: now } as const;
  db.transaction((tx) => {
    tx.insert(songs).values(song).run();
    recordEvent(tx, song, accountId, { kind: 'song_created', data: { name } }, now);
  });
  return { ...song, scoreId: null };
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

/** Every song of a band, newest first. Shelved ones only when asked for. */
export function listBandSongs(
  db: HubDatabase,
  bandId: string,
  { shelved = false }: { shelved?: boolean } = {}
): BandSong[] {
  return db
    .select(columns)
    .from(songs)
    .leftJoin(scores, eq(scores.songId, songs.id))
    .where(and(eq(songs.bandId, bandId), shelved ? undefined : isNull(songs.shelvedAt)))
    .orderBy(desc(songs.createdAt))
    .all();
}

export interface SongChanges {
  name?: string;
  stage?: SongStage;
  shelved?: boolean;
}

/**
 * Makes the changes and records each with who made it. Asking for what is
 * already so changes nothing, and so records nothing.
 */
export function updateSong(
  db: HubDatabase,
  song: BandSong,
  changes: SongChanges,
  accountId: string,
  now: Date = new Date()
): BandSong {
  const next = { ...song };
  const events: BandEventDetail[] = [];

  if (changes.name !== undefined && changes.name !== song.name) {
    next.name = changes.name;
    events.push({ kind: 'song_renamed', data: { name: next.name, from: song.name } });
  }
  if (changes.stage !== undefined && changes.stage !== song.stage) {
    next.stage = changes.stage;
    events.push({
      kind: 'stage_changed',
      data: { name: next.name, from: song.stage, to: next.stage },
    });
  }
  if (changes.shelved !== undefined && changes.shelved !== (song.shelvedAt !== null)) {
    next.shelvedAt = changes.shelved ? now : null;
    events.push({
      kind: changes.shelved ? 'song_shelved' : 'song_unshelved',
      data: { name: next.name },
    });
  }
  if (events.length === 0) return song;

  db.transaction((tx) => {
    tx.update(songs)
      .set({ name: next.name, stage: next.stage, shelvedAt: next.shelvedAt })
      .where(eq(songs.id, song.id))
      .run();
    for (const event of events) recordEvent(tx, song, accountId, event, now);
  });
  return next;
}

/** The rows only: its score's repository is the caller's to remove. */
export function deleteSong(db: HubDatabase, song: BandSong, accountId: string): void {
  db.transaction((tx) => {
    recordEvent(tx, song, accountId, { kind: 'song_deleted', data: { name: song.name } });
    tx.delete(songs).where(eq(songs.id, song.id)).run();
  });
}
