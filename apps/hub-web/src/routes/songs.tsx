import { useState } from 'react';
import { useQuery } from '@tanstack/react-query';
import { Link, createRoute, notFound, redirect } from '@tanstack/react-router';
import type { TFunction } from 'i18next';
import { useTranslation } from 'react-i18next';
import { Badge } from '@orphee/ui/badge';
import { Button } from '@orphee/ui/button';
import { Empty, EmptyContent, EmptyDescription } from '@orphee/ui/empty';
import { dateLocale } from '@orphee/ui/lib/time';
import { Skeleton } from '@orphee/ui/skeleton';
import {
  Table,
  TableBody,
  TableCaption,
  TableCell,
  TableHead,
  TableHeader,
  TableRow,
} from '@orphee/ui/table';
import { Toggle } from '@orphee/ui/toggle';
import { ToggleGroup, ToggleGroupItem } from '@orphee/ui/toggle-group';
import { CloneScoreDialog } from '@/components/clone-score-dialog';
import { CompanionDevices } from '@/components/companion-devices';
import { DeviceAvatars } from '@/components/device-avatars';
import { SongDialog } from '@/components/song-dialog';
import { HubError, SONG_STAGES, type Score, type Song, type SongStage } from '@/lib/api';
import { handOff } from '@/lib/credentials-handoff';
import { pickBand } from '@/lib/current-band';
import { bandSongsQuery, bandsQuery, scoresQuery, useCloneClaim, useMintToken } from '@/lib/queries';
import { authedRoute } from './authed';

const CELL_META = 'truncate text-sm text-muted-foreground';

/** Dates the way someone reads them, not the way they serialise. */
function formatCreated(iso: string, locale: string, t: TFunction): string {
  const created = new Date(iso);
  const sameDay = new Date().toDateString() === created.toDateString();
  return sameDay
    ? t('songs.createdToday', {
        time: created.toLocaleTimeString(locale, { hour: '2-digit', minute: '2-digit' }),
      })
    : created.toLocaleDateString(locale, { day: 'numeric', month: 'short', year: 'numeric' });
}

/** The squares are the order at a glance; the word is what says it. */
function Stage({ stage }: { stage: SongStage }) {
  const { t } = useTranslation();
  const reached = SONG_STAGES.indexOf(stage);
  return (
    <span className="flex items-center gap-2.5">
      <span aria-hidden className="flex gap-0.5">
        {SONG_STAGES.map((value, index) => (
          <span
            key={value}
            className={`size-1.5 ${index <= reached ? 'bg-brand-2' : 'bg-border-strong'}`}
          />
        ))}
      </span>
      {t(`stages.${stage}`)}
    </span>
  );
}

function SongRow({
  song,
  score,
  onFinishSetup,
  finishing,
  onClone,
}: {
  song: Song;
  /** Absent for a song nobody has tabbed. */
  score: Score | undefined;
  onFinishSetup: (id: string) => void;
  finishing: boolean;
  onClone: (score: Score) => void;
}) {
  const { t, i18n } = useTranslation();
  const unfinished = score?.tokens.length === 0;

  // A row and, when setup was abandoned, the row explaining it. They are
  // separate <tr>s rather than one tall cell so the explanation is reachable
  // in the reading order right after the score it is about.
  const explanationId = `${song.id}-unfinished`;

  return (
    <>
      <TableRow
        className={unfinished ? 'border-border-subtle bg-card' : 'border-border-subtle'}
        aria-describedby={unfinished ? explanationId : undefined}
      >
        <TableCell className="h-13 py-0">
          <div className="flex min-w-0 items-center gap-2.5">
            {/* The way into the history. The song's name is the thing
                someone reaches for, so it is the link rather than a separate
                control competing with Clone for the row's right edge. */}
            <Link
              to="/songs/$songId"
              params={{ songId: song.id }}
              className="truncate rounded-sm text-base text-foreground transition-colors hover:text-brand-bright focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-ring"
            >
              {song.name}
            </Link>
            {song.shelvedAt && (
              <Badge variant="outline" className="shrink-0">
                {t('song.shelved')}
              </Badge>
            )}
            {unfinished && (
              <Badge
                variant="outline"
                className="shrink-0 rounded-sm border-border-strong bg-popover text-xs font-normal text-warning"
              >
                {t('scores.setupUnfinished')}
              </Badge>
            )}
          </div>
        </TableCell>
        <TableCell className={`${CELL_META} h-13 py-0`}>
          <Stage stage={song.stage} />
        </TableCell>
        <TableCell className={`${CELL_META} h-13 py-0`}>
          {song.hasScore ? t('songs.hasScore') : t('songs.noScore')}
        </TableCell>
        <TableCell className={`${CELL_META} h-13 py-0 whitespace-nowrap`}>
          {formatCreated(song.createdAt, dateLocale(i18n.language), t)}
        </TableCell>
        <TableCell className="h-13 py-0">
          {score && unfinished && (
            <Button
              variant="outline"
              size="sm"
              disabled={finishing}
              onClick={() => onFinishSetup(score.id)}
              className="h-6.5 rounded-sm border-border-strong bg-popover px-2.5 text-sm"
            >
              {/* Naming the score keeps every one of these buttons distinct
                  to anyone listing the page's controls out of context. */}
              {finishing ? t('scores.finishing') : t('scores.finishSetup')}
              <span className="sr-only">{t('scores.finishSetupFor', { name: score.name })}</span>
            </Button>
          )}
          {/* Machines that have actually answered, not credentials that were
              issued. A token is minted inline with the score, so listing
              tokens here said every new score was already on a computer. */}
          {score && !unfinished && <DeviceAvatars tokens={score.tokens} />}
        </TableCell>
        <TableCell className="h-13 py-0 text-right">
          {/* Works on a score with no token too: the claim mints one on
              redemption, so cloning an unfinished score finishes it. */}
          {score && (
            <Button
              variant="ghost"
              size="sm"
              onClick={() => onClone(score)}
              className="h-6.5 rounded-sm px-2.5 text-sm"
            >
              {t('scores.clone')}
              <span className="sr-only">{t('scores.cloneFor', { name: score.name })}</span>
            </Button>
          )}
        </TableCell>
      </TableRow>
      {unfinished && (
        <TableRow className="border-border-subtle hover:bg-transparent">
          <TableCell
            id={explanationId}
            colSpan={6}
            className="bg-card py-3 text-sm leading-normal text-muted-foreground"
          >
            {t('scores.unfinishedExplanation')}
          </TableCell>
        </TableRow>
      )}
    </>
  );
}

function SongsPage() {
  const { t } = useTranslation();
  const { bandId } = songsRoute.useParams();
  const songs = useQuery(bandSongsQuery(bandId));
  const scores = useQuery(scoresQuery);
  const [adding, setAdding] = useState(false);
  const [stage, setStage] = useState<SongStage | 'all'>('all');
  const [showShelved, setShowShelved] = useState(false);
  // The score being cloned, not a boolean: the dialog names it, and the claim
  // it mints is for that one score.
  const [cloning, setCloning] = useState<Score | null>(null);
  const navigate = songsRoute.useNavigate();

  async function showCredentials(created: Parameters<typeof handOff>[0]) {
    handOff(created);
    setCloning(null);
    await navigate({ to: '/credentials' });
  }

  const finish = useMintToken(showCredentials);
  // Its own instance of the same mutation: the row's spinner and the clone
  // dialog's must not answer for each other.
  const showValues = useMintToken(showCredentials);
  const claim = useCloneClaim();

  // Everything already stored still reads fine, so the page degrades rather
  // than failing.
  const upstreamDown = finish.error instanceof HubError && finish.error.isUpstreamDown;

  const all = songs.data ?? [];
  const current = all.filter((song) => !song.shelvedAt);
  const shelved = all.length - current.length;
  const listed = showShelved ? all : current;
  const rows = stage === 'all' ? listed : listed.filter((song) => song.stage === stage);
  const scoreOf = new Map(scores.data?.map((score) => [score.id, score]));
  const failed = songs.error ?? scores.error;

  return (
    <>
      {upstreamDown && (
        <div className="flex flex-none flex-wrap items-center justify-between gap-4 border-b border-border bg-card px-6 py-3.5">
          <p className="flex items-center gap-3 text-base leading-snug text-foreground">
            <span aria-hidden className="size-1.5 shrink-0 bg-warning" />
            {t('scores.upstreamDown')}
          </p>
          <Button
            variant="secondary"
            size="sm"
            className="rounded-sm"
            onClick={() => {
              finish.reset();
              void songs.refetch();
              void scores.refetch();
            }}
          >
            {t('scores.tryAgain')}
          </Button>
        </div>
      )}

      <main className="flex min-h-0 flex-1 flex-col gap-5 overflow-y-auto px-6 py-8">
        <div className="flex flex-wrap items-baseline justify-between gap-4">
          <div className="flex items-baseline gap-3">
            <h1 className="text-xl font-medium tracking-tight">{t('songs.title')}</h1>
            {current.length > 0 && (
              <span className="font-mono text-sm text-muted-foreground">{current.length}</span>
            )}
          </div>
          <Button onClick={() => setAdding(true)}>{t('songs.new')}</Button>
        </div>

        {songs.isPending && (
          <>
            {/* The skeleton is shape, not information. Without this the page
                is silent until the rows land. */}
            <p role="status" className="sr-only">
              {t('songs.loading')}
            </p>
            <div className="border border-border-subtle" aria-hidden>
              {[0, 1, 2].map((row) => (
                <div
                  key={row}
                  className="flex h-10 items-center gap-4 border-b border-border-subtle px-4 last:border-b-0"
                >
                  <Skeleton className="h-2.5 w-[140px] rounded-xs bg-popover" />
                  <Skeleton className="h-2.5 flex-1 rounded-xs bg-card" />
                  <Skeleton className="h-2.5 w-20 rounded-xs bg-card" />
                </div>
              ))}
            </div>
          </>
        )}

        {failed && !upstreamDown && (
          <p role="alert" className="border border-brand-border bg-brand-dim px-3 py-2.5 text-sm text-foreground">
            {failed instanceof HubError ? failed.message : t('songs.loadFailed')}
          </p>
        )}

        {songs.isSuccess && all.length === 0 && (
          <Empty className="flex-1 border border-border-subtle">
            <EmptyContent className="max-w-[420px] gap-5">
              <EmptyDescription className="text-base leading-normal text-muted-foreground">
                {t('songs.empty')}
              </EmptyDescription>
              <Button variant="secondary" onClick={() => setAdding(true)}>
                {t('songs.new')}
              </Button>
            </EmptyContent>
          </Empty>
        )}

        {all.length > 0 && (
          <div className="flex flex-wrap items-center justify-between gap-x-4 gap-y-2">
            <ToggleGroup
              aria-label={t('songs.filter')}
              size="sm"
              spacing={1}
              className="flex-wrap"
              value={[stage]}
              onValueChange={([next]) => setStage((next as SongStage | undefined) ?? 'all')}
            >
              <ToggleGroupItem value="all">{t('songs.allStages')}</ToggleGroupItem>
              {SONG_STAGES.map((value) => (
                <ToggleGroupItem key={value} value={value}>
                  {t(`stages.${value}`)}
                  <span className="font-mono text-xs font-normal">
                    {listed.filter((song) => song.stage === value).length}
                  </span>
                </ToggleGroupItem>
              ))}
            </ToggleGroup>
            {shelved > 0 && (
              <Toggle
                variant="outline"
                size="sm"
                pressed={showShelved}
                onPressedChange={setShowShelved}
              >
                {t('songs.showShelved')}
                <span className="font-mono text-xs font-normal">{shelved}</span>
              </Toggle>
            )}
          </div>
        )}

        {all.length > 0 && rows.length === 0 && (
          <p className="border border-border-subtle px-4 py-6 text-base text-muted-foreground">
            {listed.length === 0 ? t('songs.allShelved') : t('songs.noneAtStage')}
          </p>
        )}

        {rows.length > 0 && (
          <div className="border border-border-subtle">
            <Table className="min-w-[900px] table-fixed">
              <TableCaption className="mt-0 border-t border-border-subtle px-4 py-3 text-left">
                {t('songs.caption')}
              </TableCaption>
              <TableHeader>
                <TableRow className="border-border-subtle hover:bg-transparent">
                  <TableHead className="h-8 bg-card text-xs font-medium uppercase tracking-wide">
                    {t('songs.columns.name')}
                  </TableHead>
                  <TableHead className="h-8 w-[160px] bg-card text-xs font-medium uppercase tracking-wide">
                    {t('song.stage')}
                  </TableHead>
                  <TableHead className="h-8 w-[110px] bg-card text-xs font-medium uppercase tracking-wide">
                    {t('songs.columns.score')}
                  </TableHead>
                  <TableHead className="h-8 w-[150px] bg-card text-xs font-medium uppercase tracking-wide">
                    {t('songs.columns.created')}
                  </TableHead>
                  <TableHead className="h-8 w-[190px] bg-card text-xs font-medium uppercase tracking-wide">
                    {t('songs.columns.synced')}
                  </TableHead>
                  <TableHead className="h-8 w-[110px] bg-card text-right text-xs font-medium uppercase tracking-wide">
                    <span className="sr-only">{t('songs.columns.actions')}</span>
                  </TableHead>
                </TableRow>
              </TableHeader>
              <TableBody>
                {rows.map((song) => (
                  <SongRow
                    key={song.id}
                    song={song}
                    score={song.scoreId ? scoreOf.get(song.scoreId) : undefined}
                    finishing={finish.isPending && finish.variables === song.scoreId}
                    onFinishSetup={(id) => finish.mutate(id)}
                    onClone={(row) => {
                      claim.reset();
                      showValues.reset();
                      setCloning(row);
                    }}
                  />
                ))}
              </TableBody>
            </Table>
          </div>
        )}

        <CompanionDevices />
      </main>

      <CloneScoreDialog
        score={cloning}
        onOpenChange={(next) => !next && setCloning(null)}
        onClaim={claim.mutateAsync}
        claiming={claim.isPending}
        error={claim.error}
        onShowValues={(id) => showValues.mutate(id)}
        showingValues={showValues.isPending}
      />

      <SongDialog bandId={bandId} open={adding} onOpenChange={setAdding} />
    </>
  );
}

/** Nothing of its own: the last band looked at, or the first. */
export const homeRoute = createRoute({
  getParentRoute: () => authedRoute,
  path: '/',
  beforeLoad: async ({ context }) => {
    const band = pickBand(await context.queryClient.ensureQueryData(bandsQuery));
    if (!band) throw notFound();
    throw redirect({ to: '/b/$bandId', params: { bandId: band.id }, replace: true });
  },
});

export const songsRoute = createRoute({
  getParentRoute: () => authedRoute,
  path: '/b/$bandId',
  loader: async ({ context, params }) => {
    const bands = await context.queryClient.ensureQueryData(bandsQuery);
    if (!bands.some((band) => band.id === params.bandId)) {
      throw redirect({ to: '/', replace: true });
    }
    await Promise.all([
      context.queryClient.ensureQueryData(bandSongsQuery(params.bandId)),
      context.queryClient.ensureQueryData(scoresQuery),
    ]);
  },
  // Another band is another page: no dialog, error or scroll carries over.
  remountDeps: ({ params }) => params,
  component: SongsPage,
});
