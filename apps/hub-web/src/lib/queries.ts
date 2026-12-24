import {
  infiniteQueryOptions,
  queryOptions,
  useMutation,
  useQueryClient,
  type QueryClient,
} from '@tanstack/react-query';
import { api, HubError, type CreatedScore, type Song } from './api';
import i18n from './i18n';

/**
 * Saving stopped partway. It carries what was already made so a retry goes on
 * from there rather than making a second one, and so the credentials the score
 * minted are not lost with the error — they were shown nowhere yet, and the
 * server keeps no copy.
 */
export class HalfMade extends Error {
  constructor(
    readonly song: Song,
    readonly score: CreatedScore | null,
    cause: unknown
  ) {
    super(cause instanceof HubError ? cause.message : i18n.t('common.genericError'), { cause });
    this.name = 'HalfMade';
  }
}

export const accountQuery = queryOptions({
  queryKey: ['account'],
  queryFn: api.me,
  // A 401 here is the answer, not a fault: it means "signed out". Retrying
  // it just delays the redirect by three round trips.
  retry: false,
  staleTime: Infinity,
});

export const scoresQuery = queryOptions({
  queryKey: ['scores'],
  queryFn: api.listScores,
  retry: (attempt, error) => !(error instanceof HubError && error.isSignedOut) && attempt < 2,
});

export const bandsQuery = queryOptions({
  queryKey: ['bands'],
  queryFn: api.listBands,
  retry: (attempt, error) => !(error instanceof HubError && error.isSignedOut) && attempt < 2,
});

/** Under `bands`, so whatever makes the list stale takes this with it. */
export function bandMembersQuery(id: string) {
  return queryOptions({
    queryKey: ['bands', id, 'members'],
    queryFn: () => api.readBandMembers(id),
    retry: (attempt, error) => !(error instanceof HubError && error.isSignedOut) && attempt < 2,
  });
}

export function useRenameBand() {
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: ({ id, name }: { id: string; name: string }) => api.renameBand(id, name),
    onSuccess: () => queryClient.invalidateQueries({ queryKey: bandsQuery.queryKey }),
  });
}

export function useLogin() {
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: ({ email, password }: { email: string; password: string }) =>
      api.login(email, password),
    onSuccess: (account) => queryClient.setQueryData(accountQuery.queryKey, account),
  });
}

export function useSignup() {
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: ({ email, password }: { email: string; password: string }) =>
      api.signup(email, password),
    onSuccess: (account) => queryClient.setQueryData(accountQuery.queryKey, account),
  });
}

export function useLogout() {
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: api.logout,
    // Everything cached was scoped to the account that just left.
    onSettled: () => queryClient.clear(),
  });
}

/** A song's name is on its row, on its page and on its score. */
function refreshSongs(queryClient: QueryClient) {
  return Promise.all(
    [['songs'], scoresQuery.queryKey, ['score']].map((queryKey) =>
      queryClient.invalidateQueries({ queryKey })
    )
  );
}

/** Under `songs`, so one invalidation reaches the lists and the pages. */
export function bandSongsQuery(bandId: string) {
  return queryOptions({
    queryKey: ['songs', 'band', bandId],
    queryFn: () => api.listSongs(bandId),
    retry: (attempt, error) => !(error instanceof HubError && error.isSignedOut) && attempt < 2,
  });
}

export function songQuery(id: string) {
  return queryOptions({
    queryKey: ['songs', 'song', id],
    queryFn: () => api.readSong(id),
    retry: (attempt, error) => !(error instanceof HubError && error.isSignedOut) && attempt < 2,
  });
}

/** Under `songs`, so whatever changes a song refreshes what happened to it. */
export function eventsQuery(bandId: string, songId?: string) {
  return infiniteQueryOptions({
    queryKey: ['songs', 'events', bandId, songId ?? null],
    queryFn: ({ pageParam }) => api.listEvents(bandId, { songId, skip: pageParam }),
    initialPageParam: 0,
    getNextPageParam: (last, pages) => {
      const loaded = pages.reduce((sum, page) => sum + page.events.length, 0);
      return loaded < last.total ? loaded : undefined;
    },
    retry: (attempt, error) => !(error instanceof HubError && error.isSignedOut) && attempt < 2,
  });
}

export function useUpdateSong(id: string) {
  const queryClient = useQueryClient();
  return useMutation({
    // One at a time, so two quick presses land in the order they were made.
    scope: { id: `song:${id}` },
    mutationFn: (changes: Parameters<typeof api.updateSong>[1]) => api.updateSong(id, changes),
    onSuccess: () => refreshSongs(queryClient),
  });
}

/** `leave` runs before the song is forgotten: its page would ask for it again. */
export function useDeleteSong(song: Song, leave: () => Promise<void>) {
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: () => api.deleteSong(song.id),
    onSuccess: async () => {
      queryClient.setQueryData(bandSongsQuery(song.bandId).queryKey, (songs) =>
        songs?.filter(({ id }) => id !== song.id)
      );
      await leave();
      queryClient.removeQueries({ queryKey: songQuery(song.id).queryKey });
      await refreshSongs(queryClient);
    },
  });
}

export interface SongToSave {
  bandId: string;
  name: string;
  file: File | null;
  /** The song, once there is one: from its own page, or from a failed attempt. */
  song?: Song;
  /** The score, once there is one: only its file is missing. */
  score?: CreatedScore;
}

/**
 * Up to three calls — song, score, import — and the seams between them are
 * real: a song can have no score, and a score can have no version. Neither is
 * broken, so the recovery is to go on from what is there, never to start over.
 *
 * A new song gets a score only if it came with a file. A song that is already
 * there is being given one, with a file or without.
 */
export function useSaveSong(onSaved: (score: CreatedScore | null) => void | Promise<void>) {
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: async ({ bandId, name, file, ...made }: SongToSave) => {
      const song = made.song ?? (await api.createSong(bandId, name));
      if (!made.song && !file) return null;

      let score = made.score ?? null;
      try {
        score ??= await api.addScore(song.id);
        if (file) await api.importScore(score.id, file);
        return score;
      } catch (cause) {
        throw new HalfMade(song, score, cause);
      }
    },
    onSuccess: async (score) => {
      await refreshSongs(queryClient);
      await onSaved(score);
    },
    // A failure may still have left a song or a score behind.
    onError: () => refreshSongs(queryClient),
  });
}

/**
 * Clone is a dialog rather than a bare link, so the claim is minted when the
 * dialog opens and the link fires from the answer. Nothing is cached: a claim
 * works once, and a second Clone has to be a second claim.
 */
export function useCloneClaim() {
  return useMutation({ mutationFn: (id: string) => api.createCloneClaim(id) });
}

/**
 * Mints a token for a score that already exists, and shows it. Two buttons
 * call this — *Finish setup* on a score whose creation half-failed, and
 * *Show the values instead* when the `orphee://` link reached nothing —
 * which is why the page holds two instances of it: one pending spinner each.
 */
export function useMintToken(onMinted: (score: CreatedScore) => void) {
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: (id: string) => api.mintToken(id),
    onSuccess: async (score) => {
      await queryClient.invalidateQueries({ queryKey: scoresQuery.queryKey });
      onMinted(score);
    },
  });
}

/**
 * Mints the invite link. Like a clone claim, nothing is cached: pressing
 * Invite twice is two links, and re-showing the first would be showing a code
 * the inviter may already have pasted somewhere.
 */
export function useCreateInvite() {
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: (bandId: string) => api.createInvite(bandId),
    // The band has one more square on it — a link out, which is the header's
    // only evidence that the invite was made once the dialog is shut.
    onSuccess: (_invite, bandId) =>
      queryClient.invalidateQueries({ queryKey: bandMembersQuery(bandId).queryKey }),
  });
}

/**
 * What the link names, before the person agrees to anything. A query and not
 * a mutation because it consumes nothing — the accept screen may re-render,
 * be reloaded and be abandoned, and the invite has to survive all three.
 *
 * `retry: false`: 404 and 410 are the answer, not a fault.
 */
export function inviteQuery(code: string) {
  return queryOptions({
    queryKey: ['invite', code],
    queryFn: () => api.peekInvite(code),
    retry: false,
    staleTime: Infinity,
  });
}

export function useAcceptInvite() {
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: (code: string) => api.acceptInvite(code),
    // The score list has the band's scores in it, and the invite is spent — a
    // second visit to the link must be told so rather than shown the button.
    onSuccess: async (_band, code) => {
      queryClient.removeQueries({ queryKey: ['invite', code] });
      // `all`, because nothing on the join screen is watching these: the band
      // page would otherwise open on a cached list this band is not in.
      await Promise.all(
        [bandsQuery.queryKey, scoresQuery.queryKey].map((queryKey) =>
          queryClient.invalidateQueries({ queryKey, refetchType: 'all' })
        )
      );
    },
  });
}

export function scoreQuery(id: string) {
  return queryOptions({
    queryKey: ['score', id],
    queryFn: () => api.readScore(id),
    retry: (attempt, error) => !(error instanceof HubError && error.isSignedOut) && attempt < 2,
  });
}

/**
 * The history, a page at a time.
 *
 * Infinite rather than a growing `limit`: *Load 40 more* means the next forty
 * of the same walk, and re-asking for a longer page would re-derive every
 * scope already on screen. Pages accumulate in order, so the list is
 * `pages.flatMap(…)` and the lane layout sees one continuous history.
 */
export function historyQuery(id: string) {
  return infiniteQueryOptions({
    queryKey: ['history', id],
    queryFn: ({ pageParam }) => api.readHistory(id, pageParam),
    initialPageParam: 0,
    getNextPageParam: (last, pages) => {
      const loaded = pages.reduce((sum, page) => sum + page.versions.length, 0);
      return loaded < last.total ? loaded : undefined;
    },
    retry: (attempt, error) => !(error instanceof HubError && error.isSignedOut) && attempt < 2,
  });
}

export function branchesQuery(id: string) {
  return queryOptions({
    queryKey: ['branches', id],
    queryFn: async () => (await api.readBranches(id)).branches,
    retry: (attempt, error) => !(error instanceof HubError && error.isSignedOut) && attempt < 2,
  });
}

/** A landing moves main and a toggle moves the branch; both lists are stale either way. */
function useBranchMutation<TVars, TData>(
  scoreId: string,
  mutationFn: (vars: TVars) => Promise<TData>
) {
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn,
    onSuccess: () =>
      Promise.all([
        queryClient.invalidateQueries({ queryKey: ['branches', scoreId] }),
        queryClient.invalidateQueries({ queryKey: ['history', scoreId] }),
      ]),
  });
}

export function useLandBranch(scoreId: string) {
  return useBranchMutation(scoreId, (branch: string) => api.landBranch(scoreId, branch));
}

export function useSetAskFirst(scoreId: string) {
  return useBranchMutation(scoreId, ({ branch, askFirst }: { branch: string; askFirst: boolean }) =>
    api.setAskFirst(scoreId, branch, askFirst)
  );
}

export const companionTokensQuery = queryOptions({
  queryKey: ['companion-tokens'],
  queryFn: api.listCompanionTokens,
  retry: (attempt, error) => !(error instanceof HubError && error.isSignedOut) && attempt < 2,
});

/** Not cached: a code works once, for five minutes. */
export function useCompanionCode() {
  return useMutation({ mutationFn: (challenge: string) => api.createCompanionCode(challenge) });
}

export function useRevokeCompanionToken() {
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: (id: string) => api.revokeCompanionToken(id),
    onSettled: () => queryClient.invalidateQueries({ queryKey: companionTokensQuery.queryKey }),
  });
}
