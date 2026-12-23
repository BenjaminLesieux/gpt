import type { FastifyInstance, LightMyRequestResponse } from 'fastify';
import { SESSION_COOKIE } from '../auth/cookie';

/**
 * A song and its score, through the same two requests a client makes. Goes in
 * the caller's first band unless one is named. Answers with whichever request
 * failed, or with the score's.
 */
export async function createSongWithScore(
  server: FastifyInstance,
  session: string,
  name: string,
  bandId?: string
): Promise<LightMyRequestResponse> {
  const cookies = { [SESSION_COOKIE]: session };
  const band =
    bandId ?? (await server.inject({ method: 'GET', url: '/bands', cookies })).json()[0].id;

  const song = await server.inject({
    method: 'POST',
    url: `/bands/${band}/songs`,
    payload: { name },
    cookies,
  });
  if (song.statusCode !== 201) return song;

  return server.inject({ method: 'POST', url: `/songs/${song.json().id}/score`, cookies });
}
