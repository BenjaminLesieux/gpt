import { useState } from 'react';
import { useForm } from '@tanstack/react-form';
import { useQuery } from '@tanstack/react-query';
import { Link, createRoute, redirect } from '@tanstack/react-router';
import { PencilIcon } from 'lucide-react';
import { useTranslation } from 'react-i18next';
import { Badge } from '@orphee/ui/badge';
import { Button } from '@orphee/ui/button';
import {
  Empty,
  EmptyContent,
  EmptyDescription,
  EmptyHeader,
  EmptyTitle,
} from '@orphee/ui/empty';
import { Field, FieldError } from '@orphee/ui/field';
import { Input } from '@orphee/ui/input';
import { ScoreView } from '@/components/score-view';
import { SongActions, SongStageBar } from '@/components/song-controls';
import { SongDialog } from '@/components/song-dialog';
import { HubError, MAX_SONG_NAME, type Song } from '@/lib/api';
import { scoreQuery, songQuery, useUpdateSong } from '@/lib/queries';
import { authedRoute } from './authed';

/** One song: its name, its stage, and its score or the way to give it one. */
function SongPage() {
  const { t } = useTranslation();
  const { songId } = songRoute.useParams();
  const song = useQuery(songQuery(songId)).data;
  const [adding, setAdding] = useState(false);

  if (!song) return null;

  const heading = (
    <>
      <div className="flex h-10 flex-none items-center justify-between gap-3 px-4 text-sm wide:px-6">
        <nav className="flex min-w-0 items-center gap-3">
          <Link
            to="/b/$bandId"
            params={{ bandId: song.bandId }}
            className="rounded-sm text-muted-foreground transition-colors hover:text-foreground focus-visible:outline-2 focus-visible:outline-offset-4 focus-visible:outline-ring"
          >
            {t('songs.title')}
          </Link>
          <span aria-hidden className="text-muted-foreground">
            /
          </span>
          <span className="truncate text-foreground">{song.name}</span>
        </nav>
        <SongActions song={song} owner={song.band.role === 'owner'} />
      </div>
      <SongName song={song} />
      <SongStageBar song={song} />
    </>
  );

  return (
    <>
      {song.scoreId ? (
        <ScoreView scoreId={song.scoreId}>{heading}</ScoreView>
      ) : (
        <main className="flex min-h-0 flex-1 flex-col overflow-y-auto">
          {heading}
          <Empty>
            <EmptyHeader>
              <EmptyTitle>{t('song.noScore.title')}</EmptyTitle>
              <EmptyDescription>{t('song.noScore.body')}</EmptyDescription>
            </EmptyHeader>
            <EmptyContent>
              <Button onClick={() => setAdding(true)}>{t('song.addScore.open')}</Button>
            </EmptyContent>
          </Empty>
        </main>
      )}

      {/* Outside the branch above: a file that failed leaves a score behind,
          and the retry has to outlive the page noticing it. */}
      <SongDialog bandId={song.bandId} song={song} open={adding} onOpenChange={setAdding} />
    </>
  );
}

function SongName({ song }: { song: Song }) {
  const { t } = useTranslation();
  // Null until the first rename, so the page does not open focused on it.
  const [editing, setEditing] = useState<boolean | null>(null);

  return (
    <div className="flex flex-none items-start gap-2 px-4 pt-4 wide:px-6">
      {editing ? (
        <RenameForm song={song} onDone={() => setEditing(false)} />
      ) : (
        <>
          <h1 className="min-w-0 truncate text-2xl leading-tight font-semibold tracking-tight">
            {song.name}
          </h1>
          <Button
            variant="ghost"
            size="icon-sm"
            autoFocus={editing === false}
            aria-label={t('song.rename.open', { name: song.name })}
            onClick={() => setEditing(true)}
          >
            <PencilIcon />
          </Button>
          {song.shelvedAt && (
            <Badge variant="outline" className="mt-1">
              {t('song.shelved')}
            </Badge>
          )}
        </>
      )}
    </div>
  );
}

function RenameForm({ song, onDone }: { song: Song; onDone: () => void }) {
  const { t } = useTranslation();
  const rename = useUpdateSong(song.id);
  const form = useForm({
    defaultValues: { name: song.name },
    onSubmit: ({ value }) => {
      const name = value.name.trim();
      if (name === song.name) return onDone();
      rename.mutate({ name }, { onSuccess: onDone });
    },
  });

  return (
    <form
      className="flex w-full max-w-[560px] items-start gap-2"
      noValidate
      onSubmit={(event) => {
        event.preventDefault();
        void form.handleSubmit();
      }}
      onKeyDown={(event) => {
        if (event.key === 'Escape' && !rename.isPending) onDone();
      }}
    >
      <form.Field
        name="name"
        validators={{
          onSubmit: ({ value }) =>
            value.trim().length > 0 ? undefined : { message: t('common.nameRequired') },
        }}
      >
        {(field) => {
          const errors = rename.error
            ? [
                {
                  message:
                    rename.error instanceof HubError
                      ? rename.error.message
                      : t('common.genericError'),
                },
              ]
            : field.state.meta.errors;
          const invalid = errors.length > 0;
          return (
            <Field data-invalid={invalid || undefined}>
              <Input
                name="song-name"
                aria-label={t('common.name')}
                autoComplete="off"
                autoFocus
                maxLength={MAX_SONG_NAME}
                aria-invalid={invalid || undefined}
                aria-describedby={invalid ? 'song-name-error' : undefined}
                disabled={rename.isPending}
                value={field.state.value}
                onFocus={(event) => event.currentTarget.select()}
                onChange={(event) => field.handleChange(event.target.value)}
              />
              <FieldError id="song-name-error" errors={errors} />
            </Field>
          );
        }}
      </form.Field>
      <Button type="submit" disabled={rename.isPending}>
        {rename.isPending ? t('song.rename.saving') : t('song.rename.submit')}
      </Button>
      <Button type="button" variant="ghost" disabled={rename.isPending} onClick={onDone}>
        {t('common.cancel')}
      </Button>
    </form>
  );
}

export const songRoute = createRoute({
  getParentRoute: () => authedRoute,
  path: '/songs/$songId',
  loader: ({ context, params }) =>
    // The song's own row, not the history: the name renders immediately, and
    // only the rows wait on the round-trip over git.
    context.queryClient.ensureQueryData(songQuery(params.songId)),
  remountDeps: ({ params }) => params,
  component: SongPage,
});

/** Links people already sent each other, from when a score had its own page. */
export const scoreRoute = createRoute({
  getParentRoute: () => authedRoute,
  path: '/scores/$scoreId',
  beforeLoad: async ({ context, params }) => {
    const { songId } = await context.queryClient.ensureQueryData(scoreQuery(params.scoreId));
    throw redirect({ to: '/songs/$songId', params: { songId }, replace: true });
  },
});
