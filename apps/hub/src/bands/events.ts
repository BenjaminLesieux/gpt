import { and, count, desc, eq, sql } from 'drizzle-orm';
import type { HubDatabase } from '../db/client';
import type { BandEventDetail } from '../db/schema';
import { accounts, bandEvents } from '../db/schema';
import { newId } from '../ids';

/** Callers pass the transaction that makes the change. */
export function recordEvent(
  tx: Pick<HubDatabase, 'insert'>,
  song: { id: string; bandId: string },
  accountId: string,
  event: BandEventDetail,
  now: Date = new Date()
): void {
  tx.insert(bandEvents)
    .values({ id: newId(), bandId: song.bandId, songId: song.id, accountId, ...event, createdAt: now })
    .run();
}

/** Newest first, a page at a time, for the whole band or one of its songs. */
export function listBandEvents(
  db: HubDatabase,
  bandId: string,
  { song, limit, skip }: { song?: string; limit: number; skip: number }
) {
  const wanted = and(
    eq(bandEvents.bandId, bandId),
    song === undefined ? undefined : eq(bandEvents.songId, song)
  );

  const events = db
    .select({
      id: bandEvents.id,
      kind: bandEvents.kind,
      data: bandEvents.data,
      songId: bandEvents.songId,
      by: accounts.email,
      at: bandEvents.createdAt,
    })
    .from(bandEvents)
    .leftJoin(accounts, eq(bandEvents.accountId, accounts.id))
    .where(wanted)
    // One request can record several events in the same millisecond.
    .orderBy(desc(bandEvents.createdAt), desc(sql`${bandEvents}.rowid`))
    .limit(limit)
    .offset(skip)
    .all();
  const total = db.select({ total: count() }).from(bandEvents).where(wanted).get()?.total ?? 0;

  return { total, events };
}
