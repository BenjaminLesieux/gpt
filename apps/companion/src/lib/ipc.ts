import { invoke } from '@tauri-apps/api/core';
import { listen, type UnlistenFn } from '@tauri-apps/api/event';
import type { Choices } from '@orphee/score-core';

/**
 * Typed wrappers over the Rust commands — the only place that calls `invoke`.
 */

export type VersionKind = 'named' | 'snapshot';

export interface Version {
  id: string;
  /** Empty for auto-snapshots: only named versions carry a message. */
  message: string;
  at: Date;
  kind: VersionKind;
  /** Absent for versions signed before sign-in, which name nobody. */
  authorEmail?: string;
}

/** A version as the host sends it: `timestamp` in unix seconds. */
type WireVersion = Omit<Version, 'at'> & { timestamp: number };

/** The one place unix seconds become a `Date`. */
function version({ timestamp, ...rest }: WireVersion): Version {
  return { ...rest, at: new Date(timestamp * 1000) };
}

function maybeVersion(wire: WireVersion | null): Version | null {
  return wire ? version(wire) : null;
}

export type RemoteAuth =
  | { kind: 'none' }
  | { kind: 'token'; username: string }
  | { kind: 'ssh'; keyPath: string };

export interface Remote {
  url: string;
  auth: RemoteAuth;
}

export interface TrackedFile {
  id: string;
  path: string;
  name: string;
  /** Unix seconds. */
  addedAt: number;
  remote?: Remote;
  /** Where named versions land and what a push sends. */
  branch: string;
}

/**
 * `pending` covers both "queued" and "being retried" — from the outside they
 * are the same thing, a push still on its way. `failed` means the host has
 * stopped trying and a person has to intervene; a plain network failure never
 * reaches it, because retrying that eventually works.
 */
export type PushState = 'unconfigured' | 'idle' | 'pending' | 'failed';

export interface PushStatus {
  state: PushState;
  /** Unix seconds. */
  lastPushedAt: number | null;
  error: string | null;
}

/**
 * How a score stands against its remote, counted in named versions.
 *
 * `diverged` is a destination, not a waypoint: v1 has no merge, so a score
 * edited in two places is something the user has to resolve, and the UI must
 * say so rather than offering a button that cannot work.
 */
export type SyncState =
  | { kind: 'unconfigured' }
  | { kind: 'upToDate' }
  | { kind: 'behind'; versions: number }
  | { kind: 'ahead'; versions: number }
  | { kind: 'diverged'; ahead: number; behind: number };

export interface Pulled {
  /** Where the score stands now that the pull is done. */
  state: SyncState;
  /** The version now in the file; `null` when there was nothing to take. */
  version: Version | null;
  /** What was on disk beforehand, when it was worth keeping. */
  safety: Version | null;
}

/**
 * What the active file is anchored to.
 *
 * Guitar Pro leaves `AXDocument` empty, so the host only ever learns the score's
 * *name* from its window — `unmatched` covers both "we don't track it" and
 * "two tracked files answer to that name".
 */
export type Binding =
  | { kind: 'guitarPro' }
  | { kind: 'unmatched'; name: string }
  | { kind: 'blind' }
  | { kind: 'idle' };

export interface FileSavedEvent {
  id: string;
  path: string;
  /** `null` when the save changed nothing musically. */
  version: Version | null;
}

export interface PushStatusChangedEvent {
  id: string;
  status: PushStatus;
}

// ── Windows ──────────────────────────────────────────────────────────────

/** Show the panel if hidden, hide it if visible. */
export function togglePanel(): Promise<void> {
  return invoke('toggle_panel');
}

/** Dismiss the panel (Escape, or after a commit). */
export function hidePanel(): Promise<void> {
  return invoke('hide_panel');
}

/** Create the extended window on first call, focus it afterwards. */
/** Which side of a conflict: `ours` is the song, `theirs` the branch. */
export interface ConflictSides {
  /** The commit both sides started from. */
  base: string;
  song: Version;
  branch: Version;
  choices: Choices;
}

/** `null` when main holds nothing this branch lacks, as of the last fetch. */
export async function conflictSides(id: string): Promise<ConflictSides | null> {
  const wire = await invoke<
    (Omit<ConflictSides, 'song' | 'branch'> & { song: WireVersion; branch: WireVersion }) | null
  >('conflict_sides', { id });
  return wire && { ...wire, song: version(wire.song), branch: version(wire.branch) };
}

/** Kept only for as long as both versions are still the newest on their side. */
export function saveChoices(
  id: string,
  song: string,
  branch: string,
  choices: Choices,
): Promise<void> {
  return invoke('save_choices', { id, song, branch, choices });
}

/**
 * Makes `bytes` the branch's newest version, on top of both sides. Resolves to
 * the snapshot taken of the file on disk, if one was needed.
 */
export async function commitResolution(
  id: string,
  song: string,
  branch: string,
  message: string,
  bytes: Uint8Array,
): Promise<Version | null> {
  return maybeVersion(
    await invoke('commit_resolution', bytes, {
      headers: {
        'x-score': id,
        'x-song': song,
        'x-branch': branch,
        'x-message': encodeURIComponent(message),
      },
    }),
  );
}

/** Fetches, then shows this score's conflicts in the extended window. */
export function showConflicts(id: string): Promise<void> {
  return invoke('show_conflicts', { id });
}

export function openExtendedWindow(): Promise<void> {
  return invoke('open_extended_window');
}

// ── Tracked files ────────────────────────────────────────────────────────

export function listTrackedFiles(): Promise<TrackedFile[]> {
  return invoke('list_tracked_files');
}

/** Rejects if the path is already tracked or isn't a Guitar Pro file. */
export function trackFile(path: string): Promise<TrackedFile> {
  return invoke('track_file', { path });
}

/**
 * Opens the native picker. Resolves with `null` when the user cancels — the
 * host holds the panel open for the duration of the dialog.
 */
export function pickAndTrackFile(): Promise<TrackedFile | null> {
  return invoke('pick_and_track_file');
}

/** Keeps the history: re-tracking the same file finds it again. */
export function untrackFile(id: string): Promise<void> {
  return invoke('untrack_file', { id });
}

/** The file the panel commits: the score Guitar Pro has open where the host can
 * see it, the most recently saved tracked file otherwise. */
export function getActiveFile(): Promise<TrackedFile | null> {
  return invoke('get_active_file');
}

/** Manual override for the panel's file switcher. */
export function setActiveFile(id: string): Promise<TrackedFile> {
  return invoke('set_active_file', { id });
}

/** Resolved by the host as the panel is shown, so this is a cheap read. */
export function guitarProBinding(): Promise<Binding> {
  return invoke('guitar_pro_binding');
}

/** Puts up the macOS accessibility prompt and opens the pane that grants it. */
export function requestAccessibility(): Promise<void> {
  return invoke('request_accessibility');
}

// ── Versions ─────────────────────────────────────────────────────────────

/** Rejects when the file on disk is already its newest named version — a name
 * has to be given to a save that actually happened. */
export async function commitNamed(
  id: string,
  message: string,
): Promise<Version> {
  return version(await invoke<WireVersion>('commit_named', { id, message }));
}

/** What {@link commitNamed} would decide, without committing anything. */
export function hasPendingChange(id: string): Promise<boolean> {
  return invoke('has_pending_change', { id });
}

export async function listVersions(
  id: string,
  limit?: number,
): Promise<Version[]> {
  return (await invoke<WireVersion[]>('list_versions', { id, limit })).map(
    version,
  );
}

export async function listSnapshots(
  id: string,
  limit?: number,
): Promise<Version[]> {
  return (await invoke<WireVersion[]>('list_snapshots', { id, limit })).map(
    version,
  );
}

/** `rev` is a version id from {@link listVersions} / {@link listSnapshots}. */
export async function getVersionBlob(
  id: string,
  rev: string,
): Promise<Uint8Array> {
  return new Uint8Array(
    await invoke<ArrayBuffer>('get_version_blob', { id, rev }),
  );
}

// ── Branches ─────────────────────────────────────────────────────────────

/** This score's branches, here and on its remote as of the last fetch. */
export function listBranches(id: string): Promise<string[]> {
  return invoke('list_branches', { id });
}

/**
 * Moves the score onto `branch`, starting it from the current one if it exists
 * nowhere yet. An existing branch replaces the file on disk; resolves with the
 * safety snapshot taken first, if one was needed.
 */
export async function switchBranch(id: string, branch: string): Promise<Version | null> {
  return maybeVersion(await invoke<WireVersion | null>('switch_branch', { id, branch }));
}

/** One conflicting spot, as the hub's merge named it. */
export interface Conflict {
  /** 1-based; `null` for something that is not a bar, such as the tempo. */
  bar: number | null;
  /** `null` for every track at once. */
  track: string | null;
  /** The merge engine's own words — for a hover, never the headline. */
  description: string;
}

/** What pressing land did. `main_moved`: someone landed at the same moment. */
export type LandOutcome =
  | { status: 'landed'; commit: string }
  | { status: 'clean' }
  | { status: 'waiting' }
  | { status: 'conflicts'; cleanBars: number; conflicts: Conflict[] }
  | { status: 'unreadable' }
  | { status: 'up_to_date' }
  | { status: 'main_moved' };

/**
 * Lands the file's current branch on main. Pushes it first, so what lands is
 * the newest version named here.
 */
export function landBranch(id: string): Promise<LandOutcome> {
  return invoke('land_branch', { id });
}

export function askFirst(id: string): Promise<boolean> {
  return invoke('ask_first', { id });
}

/** Resolves with what the hub now holds. */
export function setAskFirst(id: string, askFirst: boolean): Promise<boolean> {
  return invoke('set_ask_first', { id, askFirst });
}

/** Resolves with the safety snapshot taken before overwriting, if any. */
export async function restoreVersion(
  id: string,
  rev: string,
): Promise<Version | null> {
  return maybeVersion(
    await invoke<WireVersion | null>('restore_version', { id, rev }),
  );
}

// ── Remote ───────────────────────────────────────────────────────────────

/**
 * `url: null` clears the remote and its token together.
 *
 * The token goes straight to the keychain — never into `url`, and never into
 * `config.json`. Omitting it while setting a URL keeps whatever is already
 * stored, so the URL can be corrected without retyping the secret.
 */
export function setRemote(
  id: string,
  url: string | null,
  auth?: RemoteAuth,
  token?: string,
): Promise<void> {
  return invoke('set_remote', { id, url, auth, token });
}

export function pushStatus(id: string): Promise<PushStatus> {
  return invoke('push_status', { id });
}

/** Local, as of the last fetch — cheap enough to call on every repaint. */
export function syncState(id: string): Promise<SyncState> {
  return invoke('sync_state', { id });
}

/**
 * Asks the remote what it holds and answers with the fresh verdict. Waits on
 * the network, so it belongs behind a spinner. Writes nothing to the score.
 */
export function fetchRemote(id: string): Promise<SyncState> {
  return invoke('fetch_remote', { id });
}

/**
 * Fetches, then takes the newest remote version into the score on disk when
 * it builds on what we already have.
 *
 * Rejects when the score changed in both places: v1 has no merge, so that is
 * for a person to sort out. Whatever was on disk is snapshotted first, and
 * comes back as `safety` if it was worth keeping.
 */
export async function pullRemote(id: string): Promise<Pulled> {
  const pulled = await invoke<
    Omit<Pulled, 'version' | 'safety'> & {
      version: WireVersion | null;
      safety: WireVersion | null;
    }
  >('pull_remote', { id });
  return {
    ...pulled,
    version: maybeVersion(pulled.version),
    safety: maybeVersion(pulled.safety),
  };
}

/**
 * Writes a score this machine has never seen to `path` and tracks it, remote
 * already set.
 *
 * The inverse of {@link trackFile}: nothing is on disk yet, so `path` is where
 * the remote's newest named version will land. Rejects when something is
 * already there, when the path is tracked, or when the remote holds no version
 * yet — and in none of those cases has anything been kept.
 */
export function adoptRemote(
  path: string,
  url: string,
  auth?: RemoteAuth,
  token?: string,
): Promise<TrackedFile> {
  return invoke('adopt_remote', { path, url, auth, token });
}

/**
 * Asks where the score should land, then adopts into it. A save dialog, not an
 * open one. Resolves with `null` when the user cancels.
 */
export function pickAndAdoptRemote(
  url: string,
  auth?: RemoteAuth,
  token?: string,
): Promise<TrackedFile | null> {
  return invoke('pick_and_adopt_remote', { url, auth, token });
}

// ── Events ───────────────────────────────────────────────────────────────

/** Fires after every Guitar Pro save of a tracked file, debounced. */
export function onFileSaved(
  handler: (event: FileSavedEvent) => void,
): Promise<UnlistenFn> {
  return listen<
    Omit<FileSavedEvent, 'version'> & { version: WireVersion | null }
  >('file-saved', ({ payload }) =>
    handler({ ...payload, version: maybeVersion(payload.version) }),
  );
}

export function onTrackedFilesChanged(
  handler: (files: TrackedFile[]) => void,
): Promise<UnlistenFn> {
  return listen<TrackedFile[]>('tracked-files-changed', ({ payload }) =>
    handler(payload),
  );
}

/**
 * Fires after every push attempt. Pushes happen on a background thread and
 * nobody is waiting on them, so polling `pushStatus` would mean either a timer
 * or a stale badge.
 */
export function onPushStatusChanged(
  handler: (event: PushStatusChangedEvent) => void,
): Promise<UnlistenFn> {
  return listen<PushStatusChangedEvent>('push-status-changed', ({ payload }) =>
    handler(payload),
  );
}

/**
 * A `orphee://adopt` link reached this machine. Carries the claim and the
 * origin to redeem it at, and no credential — what the claim buys is minted
 * on redemption, which happens back in Rust.
 *
 * Both values came out of a URL the OS handed us, so neither is trusted: the
 * score's name is read back from the hub, and the origin has to be https.
 */
export interface ClaimArrivedEvent {
  hub: string;
  claim: string;
}

export function onClaimArrived(
  handler: (event: ClaimArrivedEvent) => void,
): Promise<UnlistenFn> {
  return listen<ClaimArrivedEvent>('claim-arrived', ({ payload }) =>
    handler(payload),
  );
}

/**
 * What a `orphee://open` link came to. `id` is the tracked file, now on
 * `branch`; neither `id` nor `error` means this machine does not have the score.
 */
export interface ScoreLinkOpenedEvent {
  hub: string;
  branch: string;
  id: string | null;
  error: string | null;
}

export function onScoreLinkOpened(
  handler: (event: ScoreLinkOpenedEvent) => void,
): Promise<UnlistenFn> {
  return listen<ScoreLinkOpenedEvent>('score-link-opened', ({ payload }) => handler(payload));
}

/** What a claim is about, read from the hub before anything is spent. */
export interface ClaimPeek {
  scoreName: string;
  /** The hub's own idea of where it lives. */
  hubName: string;
}

export function peekClaim(hub: string, claim: string): Promise<ClaimPeek> {
  return invoke('peek_claim', { hub, claim });
}

/**
 * Asks where the score should land, redeems the claim and writes it.
 *
 * `null` means the save dialog was cancelled — nothing was spent and the same
 * link still works, which is why the save dialog comes before the redemption.
 */
export function adoptClaim(
  hub: string,
  claim: string,
): Promise<TrackedFile | null> {
  return invoke('adopt_claim', { hub, claim });
}

// ── Updates ──────────────────────────────────────────────────────────────

/** The version downloaded and waiting for a restart, or `null`. */
export function updateReady(): Promise<string | null> {
  return invoke('update_ready');
}

export function onUpdateReady(handler: (version: string) => void): Promise<UnlistenFn> {
  return listen<string>('update-ready', ({ payload }) => handler(payload));
}

/**
 * Installs and restarts. Resolves `false` without restarting while a named
 * version is still on its way to the hub — the push queue lives in memory.
 */
export function restartToUpdate(): Promise<boolean> {
  return invoke('restart_to_update');
}

// ── Account ──────────────────────────────────────────────────────────────

/**
 * The companion cannot be used signed out (ADR 0011). `waiting` means the
 * browser was opened and has not answered yet; `failure` is why the last
 * attempt did not end signed in, in the hub's own words where it gave some.
 * `hub` is the origin last asked or signed out of since launch, to prefill.
 */
export type AuthState =
  | {
      kind: 'signedOut';
      waiting: boolean;
      failure: string | null;
      hub: string | null;
    }
  | { kind: 'signedIn'; hub: string; email: string };

export function authState(): Promise<AuthState> {
  return invoke('auth_state');
}

/** Opens `hub`'s sign-in page in the browser. Calling it again starts over. */
export function signIn(hub: string): Promise<AuthState> {
  return invoke('sign_in', { hub });
}

export function signOut(): Promise<AuthState> {
  return invoke('sign_out');
}

export function onAuthStateChanged(
  handler: (state: AuthState) => void,
): Promise<UnlistenFn> {
  return listen<AuthState>('auth-state-changed', ({ payload }) =>
    handler(payload),
  );
}

/** A score the signed-in account is a member of. */
export interface Score {
  id: string;
  name: string;
  url: string;
  createdAt: string;
}

/** Rejects, and signs the companion out, when the hub refuses the account token. */
export function listScores(): Promise<Score[]> {
  return invoke('scores');
}

/**
 * Asks where one of those scores should land, then mints its token and adopts
 * it. `null` means the save dialog was cancelled, before anything was minted.
 */
export function adoptScore(
  id: string,
  name: string,
): Promise<TrackedFile | null> {
  return invoke('adopt_score', { id, name });
}
