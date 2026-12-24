import {
  index,
  integer,
  primaryKey,
  sqliteTable,
  text,
  uniqueIndex,
} from 'drizzle-orm/sqlite-core';

export const accounts = sqliteTable('accounts', {
  id: text('id').primaryKey(),
  /** Lowercased before it ever reaches here — the unique index is case-sensitive. */
  email: text('email').notNull().unique(),
  passwordHash: text('password_hash').notNull(),
  createdAt: integer('created_at', { mode: 'timestamp_ms' }).notNull(),
});

export const sessions = sqliteTable(
  'sessions',
  {
    /**
     * The sha256 of the cookie's token, never the token. A copy of this file
     * is then a list of spent hashes rather than a drawer of working session
     * cookies.
     */
    tokenHash: text('token_hash').primaryKey(),
    accountId: text('account_id')
      .notNull()
      .references(() => accounts.id, { onDelete: 'cascade' }),
    createdAt: integer('created_at', { mode: 'timestamp_ms' }).notNull(),
    expiresAt: integer('expires_at', { mode: 'timestamp_ms' }).notNull(),
  },
  // Without it the cascade behind every account delete is a full table scan.
  (table) => [index('sessions_account_id_idx').on(table.accountId)]
);

/**
 * The people who make music together, and what they own. Solo work is a band
 * of one, made at signup, so a score always has a band to sit under.
 */
export const bands = sqliteTable('bands', {
  /** Also the first segment of every repository path, which is why it is opaque. */
  id: text('id').primaryKey(),
  name: text('name').notNull(),
  createdAt: integer('created_at', { mode: 'timestamp_ms' }).notNull(),
});

/**
 * Who is in a band, and so who may touch every score it owns. Roles are
 * `owner | member`. `owner` buys removing people and deleting scores, and
 * nothing else — resist a third until something needs one.
 */
export const bandMembers = sqliteTable(
  'band_members',
  {
    id: text('id').primaryKey(),
    bandId: text('band_id')
      .notNull()
      .references(() => bands.id, { onDelete: 'cascade' }),
    accountId: text('account_id')
      .notNull()
      .references(() => accounts.id, { onDelete: 'cascade' }),
    role: text('role', { enum: ['owner', 'member'] }).notNull(),
    createdAt: integer('created_at', { mode: 'timestamp_ms' }).notNull(),
  },
  (table) => [
    // One membership per person per band, and the lookup every score route
    // makes before it answers anything.
    uniqueIndex('band_members_band_id_account_id_idx').on(table.bandId, table.accountId),
    // `GET /scores` and `GET /bands` read the same table the other way round.
    index('band_members_account_id_idx').on(table.accountId),
  ]
);

/** How far along a song is, in order. */
export const SONG_STAGES = ['idea', 'writing', 'arranging', 'rehearsing', 'finished'] as const;
export type SongStage = (typeof SONG_STAGES)[number];

/**
 * A piece of music the band is working on, whether or not anyone has tabbed
 * it: a phone recording from rehearsal is already a song (ADR 0012). It never
 * changes band.
 */
export const songs = sqliteTable(
  'songs',
  {
    id: text('id').primaryKey(),
    bandId: text('band_id')
      .notNull()
      .references(() => bands.id, { onDelete: 'cascade' }),
    /** What the musician typed, and what its score is called too. It never
     * reaches a URL or a path. */
    name: text('name').notNull(),
    /** How far along it is. Set by the band, never inferred. */
    stage: text('stage', { enum: SONG_STAGES }).notNull().default('idea'),
    /** Null unless the band has given up on it altogether. */
    shelvedAt: integer('shelved_at', { mode: 'timestamp_ms' }),
    createdAt: integer('created_at', { mode: 'timestamp_ms' }).notNull(),
  },
  (table) => [index('songs_band_id_idx').on(table.bandId)]
);

/** What an event says besides who and when. `name` is the song's at the time. */
export type BandEventDetail =
  | { kind: 'song_created' | 'song_shelved' | 'song_unshelved' | 'song_deleted'; data: { name: string } }
  | { kind: 'song_renamed'; data: { name: string; from: string } }
  | { kind: 'stage_changed'; data: { name: string; from: SongStage; to: SongStage } };

/**
 * Who decided what, append-only, written in the transaction that makes the
 * change. Nothing reads current state from it: the other rows are the truth.
 */
export const bandEvents = sqliteTable(
  'band_events',
  {
    id: text('id').primaryKey(),
    bandId: text('band_id')
      .notNull()
      .references(() => bands.id, { onDelete: 'cascade' }),
    /** Null once the song is deleted. What happened to it still happened. */
    songId: text('song_id').references(() => songs.id, { onDelete: 'set null' }),
    /** Nothing writes it until there are projects. */
    projectId: text('project_id'),
    accountId: text('account_id').references(() => accounts.id, { onDelete: 'set null' }),
    kind: text('kind').$type<BandEventDetail['kind']>().notNull(),
    data: text('data', { mode: 'json' }).$type<BandEventDetail['data']>().notNull(),
    createdAt: integer('created_at', { mode: 'timestamp_ms' }).notNull(),
  },
  (table) => [
    index('band_events_band_id_created_at_idx').on(table.bandId, table.createdAt),
    index('band_events_song_id_created_at_idx').on(table.songId, table.createdAt),
    index('band_events_account_id_idx').on(table.accountId),
  ]
);

export const scores = sqliteTable(
  'scores',
  {
    /** Also the repository's directory name, which is why it is opaque. */
    id: text('id').primaryKey(),
    /**
     * The band that owns it, and the repository's first path segment —
     * `<band>/<score>.git`. A score never changes band, so the path never moves.
     * Derivable from the song, and kept here because every git request reads it.
     */
    bandId: text('band_id')
      .notNull()
      .references(() => bands.id, { onDelete: 'cascade' }),
    /** The song this is the score of. Unique: a song has at most one. */
    songId: text('song_id')
      .notNull()
      .unique()
      .references(() => songs.id, { onDelete: 'cascade' }),
    createdAt: integer('created_at', { mode: 'timestamp_ms' }).notNull(),
  },
  (table) => [index('scores_band_id_idx').on(table.bandId)]
);

export const scoreTokens = sqliteTable(
  'score_tokens',
  {
    /** Shown in the score list so a credential can be told apart from another. */
    id: text('id').primaryKey(),
    scoreId: text('score_id')
      .notNull()
      .references(() => scores.id, { onDelete: 'cascade' }),
    /**
     * Whose credential this is — a person, where the repository is stored
     * under a band. The git route is the place that must never confuse them.
     *
     * It is what makes a push attributable to a person rather than to the
     * owner forever, which is the whole reason `score_pushes` can exist.
     */
    accountId: text('account_id')
      .notNull()
      .references(() => accounts.id, { onDelete: 'cascade' }),
    name: text('name').notNull(),
    /**
     * sha256 of what companion sends as its git password, never the value.
     * Unique because every git request is a lookup by this column.
     */
    tokenHash: text('token_hash').notNull().unique(),
    createdAt: integer('created_at', { mode: 'timestamp_ms' }).notNull(),
    /**
     * When this credential last authenticated anything at all — a fetch, a
     * push, a probe. Null means minted and never used, which is the state a
     * score sits in between `POST /songs/:id/score` and the app first running: issuing
     * a token says nothing about whether a machine has it.
     */
    lastUsedAt: integer('last_used_at', { mode: 'timestamp_ms' }),
    /**
     * When this credential last completed a `git-receive-pack`. Narrower than
     * `lastUsedAt` on purpose: connecting proves the score reached a machine,
     * pushing proves someone is working on it, and only the second one should
     * ever be read as activity.
     */
    lastPushedAt: integer('last_pushed_at', { mode: 'timestamp_ms' }),
  },
  (table) => [
    index('score_tokens_score_id_idx').on(table.scoreId),
    // Every git request joins this column against `band_members`, and the
    // cascade behind an account delete would otherwise be a full table scan.
    index('score_tokens_account_id_idx').on(table.accountId),
  ]
);

/**
 * A capability to take one score onto one more machine. It holds no secret:
 * the code lives in the link the browser hands to the app, the hub keeps its
 * sha256, and the *token* the code buys is minted at redemption rather than
 * sitting here in plaintext for five minutes.
 *
 * Single-use is enforced by the write — `redeemed_at IS NULL` in the WHERE of
 * the UPDATE — so two racing redemptions produce one token and one refusal.
 */
export const cloneClaims = sqliteTable(
  'clone_claims',
  {
    id: text('id').primaryKey(),
    /** sha256 of the code in the link, never the code. */
    codeHash: text('code_hash').notNull().unique(),
    scoreId: text('score_id')
      .notNull()
      .references(() => scores.id, { onDelete: 'cascade' }),
    /**
     * The member who pressed Clone. Redemption carries no session — the app
     * on the far end of the `orphee://` link has no account of its own — so
     * without this the token it mints could only ever be attributed to the
     * owner, which for a shared score is the wrong person.
     */
    createdBy: text('created_by')
      .notNull()
      .references(() => accounts.id, { onDelete: 'cascade' }),
    createdAt: integer('created_at', { mode: 'timestamp_ms' }).notNull(),
    expiresAt: integer('expires_at', { mode: 'timestamp_ms' }).notNull(),
    /** Null until it is spent. A spent claim is kept so a replay can be told
     * apart from a code that never existed. */
    redeemedAt: integer('redeemed_at', { mode: 'timestamp_ms' }),
  },
  (table) => [
    index('clone_claims_score_id_idx').on(table.scoreId),
    index('clone_claims_created_by_idx').on(table.createdBy),
    // The sweep is a range scan over this column.
    index('clone_claims_expires_at_idx').on(table.expiresAt),
  ]
);

/**
 * An offer to join a band, as a link. The hub has no mailer — signup has no
 * verification and nothing sends email — so an invite cannot arrive addressed
 * to anybody; it is a code the inviter copies and sends however they already
 * talk to their band.
 *
 * Deliberately the same shape as [`cloneClaims`]: sha256 of the code and never
 * the code, single-use enforced by the UPDATE's own WHERE, and a spent row
 * kept so a replay can be told apart from a code that never existed. It lives
 * for days rather than five minutes, because a clone claim is fired at an app
 * on the same machine and this one is sent to a drummer who may be asleep.
 */
export const bandInvites = sqliteTable(
  'band_invites',
  {
    id: text('id').primaryKey(),
    /** sha256 of the code in the link, never the code. */
    codeHash: text('code_hash').notNull().unique(),
    bandId: text('band_id')
      .notNull()
      .references(() => bands.id, { onDelete: 'cascade' }),
    /** Which member held it out. Not who it is for: nobody is named until it
     * is accepted, because there is no mailer to tell a named person. */
    invitedBy: text('invited_by')
      .notNull()
      .references(() => accounts.id, { onDelete: 'cascade' }),
    createdAt: integer('created_at', { mode: 'timestamp_ms' }).notNull(),
    expiresAt: integer('expires_at', { mode: 'timestamp_ms' }).notNull(),
    /** Null until it is accepted. */
    acceptedAt: integer('accepted_at', { mode: 'timestamp_ms' }),
  },
  (table) => [
    index('band_invites_band_id_idx').on(table.bandId),
    index('band_invites_invited_by_idx').on(table.invitedBy),
    // The sweep is a range scan over this column.
    index('band_invites_expires_at_idx').on(table.expiresAt),
  ]
);

/**
 * What a version touched — tracks and bars — derived by diffing its score
 * against its parent's.
 *
 * A cache, and a permanently valid one: `commit` is a sha, a sha names one
 * tree forever, so a row here can never go stale and there is no invalidation
 * to get wrong. What it buys is real — deriving a scope means parsing two
 * Guitar Pro files, and a history screen asks for forty of them at once.
 *
 * A version whose file will not parse gets no row. Absent means "nothing to
 * say", which is the truth; a row of zeroes would be a claim that the version
 * changed nothing.
 */
export const versionScopes = sqliteTable(
  'version_scopes',
  {
    scoreId: text('score_id')
      .notNull()
      .references(() => scores.id, { onDelete: 'cascade' }),
    /** Full sha of the version this describes. */
    commit: text('commit').notNull(),
    /** JSON `{ name, bars }[]`, only the tracks whose bars changed. */
    tracks: text('tracks').notNull(),
    /** Sum over `tracks`. Stored rather than summed on read, so a list of
     * forty rows is forty integers and not forty JSON parses. */
    bars: integer('bars').notNull(),
    /** How many tracks the score has, for the *5 tracks · 0 bars* form. */
    trackCount: integer('track_count').notNull(),
    /** Tempo, title or a time signature moved. */
    meta: integer('meta', { mode: 'boolean' }).notNull(),
    computedAt: integer('computed_at', { mode: 'timestamp_ms' }).notNull(),
  },
  (table) => [
    // The history screen reads this table one page of commits at a time, and
    // a version belongs to exactly one score.
    primaryKey({ columns: [table.scoreId, table.commit] }),
  ]
);

/**
 * One ref that moved, and the credential it moved under. The hub knew *that* a
 * device pushed — `score_tokens.last_pushed_at` — and never what it pushed.
 *
 * Oids and not messages: the repository is authoritative, and `git log
 * old..new` at read time cannot disagree with itself the way a second copy of
 * the history kept here eventually would.
 */
export const scorePushes = sqliteTable(
  'score_pushes',
  {
    id: text('id').primaryKey(),
    scoreId: text('score_id')
      .notNull()
      .references(() => scores.id, { onDelete: 'cascade' }),
    /**
     * Which credential, and through it which person. Null once that device is
     * revoked: cascading instead would make revoking a laptop rewrite the
     * band's history, which is the one thing a record of who pushed what must
     * not do. A null reads as "a device that no longer exists", and if the
     * person needs to survive revocation it is an `account_id` here, not a
     * different `ON DELETE`.
     */
    tokenId: text('token_id').references(() => scoreTokens.id, { onDelete: 'set null' }),
    /** Full ref name. Only `refs/heads/*` is recorded; see `git/pushes.ts`. */
    ref: text('ref').notNull(),
    /**
     * Null for a ref that did not exist before, rather than git's forty zeroes.
     * The zero oid is a wire-protocol convention for a value that has to be
     * fixed-width; here it is a value someone will one day splice into
     * `old..new` without testing it first.
     */
    oldOid: text('old_oid'),
    newOid: text('new_oid').notNull(),
    pushedAt: integer('pushed_at', { mode: 'timestamp_ms' }).notNull(),
  },
  (table) => [
    // The read is one score's pushes, newest first.
    index('score_pushes_score_id_pushed_at_idx').on(table.scoreId, table.pushedAt),
    // Revoking a device nulls every row that names it, and that must not be a
    // full table scan.
    index('score_pushes_token_id_idx').on(table.tokenId),
  ]
);

/**
 * What happened the last time somebody pressed *land* on a branch, and whether
 * it asks the band first. Keyed by name rather than by tip: `ask first` belongs
 * to the line of work, and the report carries the tip it was computed for so a
 * reader can tell it has gone stale.
 */
export const branchLandings = sqliteTable(
  'branch_landings',
  {
    scoreId: text('score_id')
      .notNull()
      .references(() => scores.id, { onDelete: 'cascade' }),
    branch: text('branch').notNull(),
    askFirst: integer('ask_first', { mode: 'boolean' }).notNull().default(false),
    /** `conflicts`, `waiting` or `unreadable`; null once landed or never pressed. */
    status: text('status', { enum: ['conflicts', 'waiting', 'unreadable'] }),
    tip: text('tip'),
    /** JSON `Conflict[]`, only for `conflicts`. */
    conflicts: text('conflicts'),
    cleanBars: integer('clean_bars'),
    updatedAt: integer('updated_at', { mode: 'timestamp_ms' }).notNull(),
  },
  (table) => [primaryKey({ columns: [table.scoreId, table.branch] })]
);

/**
 * A one-time code the browser hands the companion after sign-in, bound to the
 * companion's PKCE challenge. `clone_claims`' shape: hashed, five minutes,
 * spent by the UPDATE's WHERE.
 */
export const companionCodes = sqliteTable(
  'companion_codes',
  {
    id: text('id').primaryKey(),
    accountId: text('account_id')
      .notNull()
      .references(() => accounts.id, { onDelete: 'cascade' }),
    codeHash: text('code_hash').notNull().unique(),
    /** base64url sha256 of the verifier. S256 only. */
    challenge: text('challenge').notNull(),
    createdAt: integer('created_at', { mode: 'timestamp_ms' }).notNull(),
    expiresAt: integer('expires_at', { mode: 'timestamp_ms' }).notNull(),
    redeemedAt: integer('redeemed_at', { mode: 'timestamp_ms' }),
  },
  (table) => [
    index('companion_codes_account_id_idx').on(table.accountId),
    index('companion_codes_expires_at_idx').on(table.expiresAt),
  ]
);

/**
 * An account credential held by a signed-in companion. `score_tokens`' shape
 * minus the score, and it cannot push: the git route only reads score tokens.
 * Revoked rather than deleted, so a revoked device can be told apart from a
 * token that never existed.
 */
export const companionTokens = sqliteTable(
  'companion_tokens',
  {
    id: text('id').primaryKey(),
    accountId: text('account_id')
      .notNull()
      .references(() => accounts.id, { onDelete: 'cascade' }),
    tokenHash: text('token_hash').notNull().unique(),
    device: text('device').notNull(),
    createdAt: integer('created_at', { mode: 'timestamp_ms' }).notNull(),
    lastUsedAt: integer('last_used_at', { mode: 'timestamp_ms' }),
    revokedAt: integer('revoked_at', { mode: 'timestamp_ms' }),
  },
  (table) => [index('companion_tokens_account_id_idx').on(table.accountId)]
);

export type Account = typeof accounts.$inferSelect;
export type Session = typeof sessions.$inferSelect;
export type Score = typeof scores.$inferSelect;
export type Song = typeof songs.$inferSelect;
export type Band = typeof bands.$inferSelect;
export type BandMember = typeof bandMembers.$inferSelect;
export type ScoreToken = typeof scoreTokens.$inferSelect;
export type CloneClaim = typeof cloneClaims.$inferSelect;
export type BandInvite = typeof bandInvites.$inferSelect;
export type VersionScope = typeof versionScopes.$inferSelect;
export type ScorePush = typeof scorePushes.$inferSelect;
export type BranchLanding = typeof branchLandings.$inferSelect;
