import { existsSync } from 'node:fs';
import staticFiles from '@fastify/static';
import type { FastifyInstance } from 'fastify';

/** Prefixes the JSON API and git own; the SPA never answers for these. */
const API_PREFIXES = [
  '/auth/',
  '/scores',
  '/songs/',
  '/git/',
  '/health',
  '/invites',
  '/bands',
  '/companion/',
];

/**
 * The client routes that live inside an API prefix: a song's own page,
 * `/songs/<id>`, and the `/scores/<id>` that redirects to it. They are the
 * URLs a musician links their band to, so they have to be the readable ones.
 *
 * The cost is a rule the API has to keep: **there is no bare `GET /songs/:id`
 * or `GET /scores/:id`**. Every read hangs one segment deeper —
 * `/songs/:id/band`, `/scores/:id/history` — which is why this pattern is a
 * single segment and nothing below it. Adding a bare one later would not 404;
 * it would quietly serve JSON to somebody's browser tab.
 */
const PAGE = /^\/(scores|songs)\/[^/]+$/;

/**
 * Whether a miss should be answered with the SPA shell rather than a JSON
 * 404. Client-side routes are real URLs the user can reload or link to, but
 * an unknown API path has to keep its 404 — answering it with HTML turns a
 * clear error into a JSON parse failure three frames away.
 */
export function servesShell(method: string, url: string): boolean {
  if (method !== 'GET' && method !== 'HEAD') return false;
  const path = url.split('?')[0];
  if (PAGE.test(path)) return true;
  return !API_PREFIXES.some((prefix) => path === prefix || path.startsWith(prefix));
}

/**
 * Serves the built hub-web bundle, when there is one. The directory is a
 * build artefact of a different project, so a hub running without it is an
 * ordinary API-only deployment rather than a misconfiguration — refusing to
 * boot over a missing UI would take the git remote down with it.
 */
export async function webRoutes(fastify: FastifyInstance, opts: { webRoot: string }) {
  if (!existsSync(opts.webRoot)) {
    fastify.log.info({ webRoot: opts.webRoot }, 'no web bundle found; serving the API only');
    return;
  }

  await fastify.register(staticFiles, { root: opts.webRoot, index: ['index.html'] });
}
