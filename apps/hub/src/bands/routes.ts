import rateLimit from '@fastify/rate-limit';
import type { FastifyInstance } from 'fastify';
import { z } from 'zod';
import { errorBody } from '../app/errors';
import { requireAccount } from '../auth/session-guard';
import type { HubDatabase } from '../db/client';
import {
  listBandMembers,
  listMemberBands,
  readMemberBand,
  renameBand,
  serializeMembers,
} from './bands';
import { listBandEvents } from './events';
import { createBandInvite } from './invites';

export interface BandRoutesOptions {
  db: HubDatabase;
  cookieSecure: boolean;
}

/** An invite makes one row, and pressing the button twice because the first
 * link went nowhere is the expected behaviour rather than abuse. */
const INVITE_LIMIT = { max: 60, timeWindow: '1 hour' };

const bandRename = z.object({
  name: z
    .string()
    .transform((value) => value.trim())
    .pipe(z.string().min(1).max(100)),
});

/** `skip` for the reason the score's history pages that way. */
const eventsPage = z.object({
  song: z.string().optional(),
  limit: z.coerce.number().int().min(1).max(200).optional().default(40),
  skip: z.coerce.number().int().min(0).optional().default(0),
});

export async function bandRoutes(fastify: FastifyInstance, opts: BandRoutesOptions) {
  const { db, cookieSecure } = opts;

  await fastify.register(rateLimit, {
    global: false,
    errorResponseBuilder: (_request, context) =>
      Object.assign(new Error(`Too many attempts. Try again in ${context.after}.`), {
        statusCode: 429,
        code: 'rate_limited',
      }),
  });

  fastify.get('/', async (request, reply) => {
    const account = requireAccount(db, request, reply, cookieSecure);
    if (!account) return reply;

    return reply.send(listMemberBands(db, account.id));
  });

  fastify.patch('/:id', async (request, reply) => {
    const account = requireAccount(db, request, reply, cookieSecure);
    if (!account) return reply;

    const parsed = bandRename.safeParse(request.body);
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
    if (band.role !== 'owner') {
      return reply.code(403).send(errorBody('not_the_owner', 'Only the band’s owner can rename it.'));
    }

    renameBand(db, band.id, parsed.data.name);
    return reply.send({ ...band, name: parsed.data.name });
  });

  /** Everyone in the band, plus the invites nobody has opened yet. */
  fastify.get('/:id/members', async (request, reply) => {
    const account = requireAccount(db, request, reply, cookieSecure);
    if (!account) return reply;

    const { id } = request.params as { id: string };
    const band = readMemberBand(db, id, account.id);
    if (!band) {
      return reply.code(404).send(errorBody('no_such_band', 'No band with that id.'));
    }

    return reply.send({ ...band, members: serializeMembers(listBandMembers(db, band.id)) });
  });

  /** Who decided what, newest first. `?song=` narrows it to one. */
  fastify.get('/:id/events', async (request, reply) => {
    const account = requireAccount(db, request, reply, cookieSecure);
    if (!account) return reply;

    const { id } = request.params as { id: string };
    const band = readMemberBand(db, id, account.id);
    if (!band) {
      return reply.code(404).send(errorBody('no_such_band', 'No band with that id.'));
    }

    const query = eventsPage.safeParse(request.query);
    if (!query.success) {
      const issue = query.error.issues[0];
      return reply
        .code(400)
        .send(errorBody('invalid_request', `${issue.path.join('.')}: ${issue.message}`));
    }

    return reply.send(listBandEvents(db, band.id, query.data));
  });

  /**
   * Mints the link that puts someone in this band. Any member may hold one
   * out: `owner` buys removing people, and nothing else. Like a clone claim,
   * the response is the code and not a url — the accept screen is a client
   * route, and the client owns its own paths.
   */
  fastify.post('/:id/invites', { config: { rateLimit: INVITE_LIMIT } }, async (request, reply) => {
    const account = requireAccount(db, request, reply, cookieSecure);
    if (!account) return reply;

    const { id } = request.params as { id: string };
    const band = readMemberBand(db, id, account.id);
    if (!band) {
      return reply.code(404).send(errorBody('no_such_band', 'No band with that id.'));
    }

    const invite = createBandInvite(db, band.id, account.id);

    return reply.code(201).send({
      code: invite.code,
      expiresAt: invite.expiresAt.toISOString(),
      bandName: band.name,
    });
  });
}
