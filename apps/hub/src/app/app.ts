import cookie from '@fastify/cookie';
import type { FastifyInstance } from 'fastify';
import { authRoutes } from '../auth/routes';
import { bandRoutes } from '../bands/routes';
import { companionRoutes } from '../companion/routes';
import type { HubDatabase } from '../db/client';
import { gitRoutes } from '../git/routes';
import { claimRoutes } from '../scores/claims';
import { importRoutes } from '../scores/import';
import { inviteRoutes } from '../bands/invites';
import { scoreRoutes } from '../scores/routes';
import { songRoutes } from '../songs/routes';
import errorHandler from './plugins/error-handler';
import health from './routes/health';
import { webRoutes } from './plugins/web';

export interface AppOptions {
  db: HubDatabase;
  /** Only ever false over plain-http development. */
  cookieSecure: boolean;
  /** Directory holding the bare repositories, one per score. */
  gitRoot: string;
  /** The origin clone URLs are built from. */
  publicUrl: string;
  /** `MERGE_WRITES`. Off unless set: a landing reports and writes nothing. */
  mergeWrites?: boolean;
  /**
   * Built hub-web bundle. Optional: the hub is a working git remote and JSON
   * API without a UI, and every test builds it that way.
   */
  webRoot?: string;
}

/**
 * Registered by hand rather than by @fastify/autoload. Autoload walks
 * `__dirname`, which does not exist under vitest's ESM transform, so the
 * whole app could only ever be assembled in production — the one place
 * nothing checks that it assembles.
 */
export async function app(fastify: FastifyInstance, opts: AppOptions) {
  // Static first: the not-found handler below calls reply.sendFile.
  if (opts.webRoot) await fastify.register(webRoutes, { webRoot: opts.webRoot });
  await fastify.register(errorHandler, { webRoot: opts.webRoot });
  await fastify.register(cookie);

  await fastify.register(health);
  await fastify.register(authRoutes, { ...opts, prefix: '/auth' });
  await fastify.register(bandRoutes, { ...opts, prefix: '/bands' });
  // No prefix: songs are listed under their band and named on their own.
  await fastify.register(songRoutes, opts);
  await fastify.register(scoreRoutes, { ...opts, prefix: '/scores' });

  // Same prefix, separate scope: importing a score sends a file, and the
  // parser that accepts one must not apply to the JSON routes above.
  await fastify.register(importRoutes, {
    db: opts.db,
    cookieSecure: opts.cookieSecure,
    gitRoot: opts.gitRoot,
    prefix: '/scores',
  });

  // No session of its own: a claim is redeemed by the machine the score is
  // arriving at, and the code in the link is the whole authorisation.
  await fastify.register(claimRoutes, {
    db: opts.db,
    publicUrl: opts.publicUrl,
    prefix: '/claims',
  });

  // Accepting one needs a session, unlike a claim: an invite adds an account
  // to a score rather than a machine.
  await fastify.register(inviteRoutes, {
    db: opts.db,
    cookieSecure: opts.cookieSecure,
    prefix: '/invites',
  });

  await fastify.register(companionRoutes, {
    db: opts.db,
    cookieSecure: opts.cookieSecure,
    publicUrl: opts.publicUrl,
    prefix: '/companion',
  });

  // Its own scope: the raw-stream content-type parser git needs must not
  // apply to the JSON API.
  await fastify.register(gitRoutes, { db: opts.db, gitRoot: opts.gitRoot, prefix: '/git' });
}
