import { rm } from 'node:fs/promises';
import rateLimit from '@fastify/rate-limit';
import type { FastifyInstance } from 'fastify';
import { z } from 'zod';
import { errorBody } from '../app/errors';
import { requireAccount } from '../auth/session-guard';
import { readMemberBand } from '../bands/bands';
import type { HubDatabase } from '../db/client';
import { SONG_STAGES, scores } from '../db/schema';
import { createRepository, removeRepository } from '../git/repositories';
import { newId } from '../ids';
import { cloneUrl } from '../scores/clone-url';
import { DEFAULT_TOKEN_NAME, mintScoreToken } from '../scores/tokens';
import type { BandSong } from './songs';
import { createSong, deleteSong, listBandSongs, readMemberSong, updateSong } from './songs';

export interface SongRoutesOptions {
  db: HubDatabase;
  cookieSecure: boolean;
  gitRoot: string;
  /** The origin clone URLs are built from. */
  publicUrl: string;
}

/** Roomy enough for a band typing in everything it plays on the first evening. */
const SONG_LIMIT = { max: 120, timeWindow: '1 hour' };

/**
 * Creating a score makes a directory. The caller already has an account and
 * signup is throttled, so this is a backstop against a loop rather than
 * against a stranger — a real answer is a quota, which v1 does not have.
 */
const SCORE_LIMIT = { max: 30, timeWindow: '1 hour' };

const songName = z.object({
  name: z
    .string()
    .transform((value) => value.trim())
    .pipe(z.string().min(1).max(200)),
});

const songChanges = songName
  .extend({ stage: z.enum(SONG_STAGES), shelved: z.boolean() })
  .partial()
  .refine((changes) => Object.values(changes).some((value) => value !== undefined), {
    message: 'Send a name, a stage or shelved.',
  });

export async function songRoutes(fastify: FastifyInstance, opts: SongRoutesOptions) {
  const { db, cookieSecure, gitRoot, publicUrl } = opts;

  await fastify.register(rateLimit, {
    global: false,
    errorResponseBuilder: (_request, context) =>
      Object.assign(new Error(`Too many songs at once. Try again in ${context.after}.`), {
        statusCode: 429,
        code: 'rate_limited',
      }),
  });

  fastify.get('/bands/:id/songs', async (request, reply) => {
    const account = requireAccount(db, request, reply, cookieSecure);
    if (!account) return reply;

    const { id } = request.params as { id: string };
    const band = readMemberBand(db, id, account.id);
    if (!band) {
      return reply.code(404).send(errorBody('no_such_band', 'No band with that id.'));
    }

    const shelved = (request.query as { shelved?: string }).shelved === '1';
    return reply.send(listBandSongs(db, band.id, { shelved }).map(serializeSong));
  });

  fastify.post(
    '/bands/:id/songs',
    { config: { rateLimit: SONG_LIMIT } },
    async (request, reply) => {
      const account = requireAccount(db, request, reply, cookieSecure);
      if (!account) return reply;

      const parsed = songName.safeParse(request.body);
      if (!parsed.success) {
        const issue = parsed.error.issues[0];
        return reply
          .code(400)
          .send(errorBody('invalid_request', `${issue.path.join('.')}: ${issue.message}`));
      }

      const { id } = request.params as { id: string };
      const band = readMemberBand(db, id, account.id);
      if (!band) {
        return reply.code(404).send(errorBody('no_such_band', 'No band with that id.'));
      }

      return reply.code(201).send(serializeSong(createSong(db, band.id, parsed.data.name, account.id)));
    }
  );

  /**
   * One song and the band it belongs to. Not a bare `GET /songs/:id`: that
   * path is the song's page. See `PAGE` in `app/plugins/web.ts`.
   */
  fastify.get('/songs/:id/band', async (request, reply) => {
    const account = requireAccount(db, request, reply, cookieSecure);
    if (!account) return reply;

    const { id } = request.params as { id: string };
    const song = readMemberSong(db, id, account.id);
    if (!song) {
      return reply.code(404).send(errorBody('no_such_song', 'No song with that id.'));
    }

    return reply.send({
      ...serializeSong(song),
      band: readMemberBand(db, song.bandId, account.id),
    });
  });

  /** Any member may: a band decides together, and only its own name is the owner's. */
  fastify.patch('/songs/:id', async (request, reply) => {
    const account = requireAccount(db, request, reply, cookieSecure);
    if (!account) return reply;

    const parsed = songChanges.safeParse(request.body);
    if (!parsed.success) {
      const issue = parsed.error.issues[0];
      return reply
        .code(400)
        .send(errorBody('invalid_request', [...issue.path, issue.message].join(': ')));
    }

    const { id } = request.params as { id: string };
    const song = readMemberSong(db, id, account.id);
    if (!song) {
      return reply.code(404).send(errorBody('no_such_song', 'No song with that id.'));
    }

    return reply.send(serializeSong(updateSong(db, song, parsed.data, account.id)));
  });

  /** The owner's alone, and for good. Shelving is what any member can do. */
  fastify.delete('/songs/:id', async (request, reply) => {
    const account = requireAccount(db, request, reply, cookieSecure);
    if (!account) return reply;

    const { id } = request.params as { id: string };
    const song = readMemberSong(db, id, account.id);
    if (!song) {
      return reply.code(404).send(errorBody('no_such_song', 'No song with that id.'));
    }
    if (readMemberBand(db, song.bandId, account.id)?.role !== 'owner') {
      return reply
        .code(403)
        .send(errorBody('not_the_owner', 'Only the band’s owner can delete a song.'));
    }

    // The row first: a repository with no row is wasted disk, while a row with
    // no repository is a broken score.
    deleteSong(db, song, account.id);
    if (song.scoreId) {
      await removeRepository(gitRoot, song.bandId, song.scoreId).catch((error: unknown) =>
        request.log.error({ err: error, scoreId: song.scoreId }, 'left a repository behind')
      );
    }
    return reply.code(204).send();
  });

  /**
   * The score of a song that has none: a repository, a row and the token that
   * reaches it. Import composes with this rather than repeating it.
   */
  fastify.post(
    '/songs/:id/score',
    { config: { rateLimit: SCORE_LIMIT } },
    async (request, reply) => {
      const account = requireAccount(db, request, reply, cookieSecure);
      if (!account) return reply;

      const { id: songId } = request.params as { id: string };
      const song = readMemberSong(db, songId, account.id);
      if (!song) {
        return reply.code(404).send(errorBody('no_such_song', 'No song with that id.'));
      }

      const alreadyHasOne = () =>
        reply.code(409).send(errorBody('already_has_a_score', 'This song already has a score.'));
      if (song.scoreId) return alreadyHasOne();

      const id = newId();
      const repository = await createRepository(gitRoot, song.bandId, id);

      // A directory with no row is unreferenced forever, so whatever stops the
      // row being written takes the directory with it.
      try {
        const token = db.transaction((tx) => {
          // Someone else in the band may have added one while git was making
          // the directory. The unique index decides, not the read above.
          const added = tx
            .insert(scores)
            .values({ id, bandId: song.bandId, songId: song.id, createdAt: new Date() })
            .onConflictDoNothing({ target: scores.songId })
            .run();
          return added.changes === 1
            ? mintScoreToken(tx, id, account.id, DEFAULT_TOKEN_NAME)
            : null;
        });

        if (!token) {
          await rm(repository, { recursive: true, force: true });
          return alreadyHasOne();
        }

        return reply.code(201).send({
          id,
          songId: song.id,
          name: song.name,
          url: cloneUrl(publicUrl, song.bandId, id),
          username: song.bandId,
          // The only time this value exists outside companion's keychain.
          token: token.token,
          tokenName: token.name,
        });
      } catch (error) {
        await rm(repository, { recursive: true, force: true });
        throw error;
      }
    }
  );
}

function serializeSong(song: BandSong) {
  return {
    id: song.id,
    bandId: song.bandId,
    name: song.name,
    stage: song.stage,
    shelvedAt: song.shelvedAt?.toISOString() ?? null,
    createdAt: song.createdAt.toISOString(),
    hasScore: song.scoreId !== null,
    scoreId: song.scoreId,
  };
}
