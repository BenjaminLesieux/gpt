import { useState } from 'react';
import { useInfiniteQuery } from '@tanstack/react-query';
import { useNavigate } from '@tanstack/react-router';
import { useTranslation } from 'react-i18next';
import {
  AlertDialog,
  AlertDialogAction,
  AlertDialogCancel,
  AlertDialogContent,
  AlertDialogDescription,
  AlertDialogFooter,
  AlertDialogHeader,
  AlertDialogTitle,
} from '@orphee/ui/alert-dialog';
import { Button } from '@orphee/ui/button';
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogHeader,
  DialogTitle,
  DialogTrigger,
} from '@orphee/ui/dialog';
import { dateLocale, since } from '@orphee/ui/lib/time';
import { Spinner } from '@orphee/ui/spinner';
import { ToggleGroup, ToggleGroupItem } from '@orphee/ui/toggle-group';
import { HubError, SONG_STAGES, type Song, type SongStage } from '@/lib/api';
import { eventsQuery, useDeleteSong, useUpdateSong } from '@/lib/queries';
import { EventFeed, EventSentence } from './event-feed';

function Failure({ error }: { error: Error | null }) {
  const { t } = useTranslation();
  if (!error) return null;
  return (
    <p role="alert" className="text-sm text-destructive">
      {error instanceof HubError ? error.message : t('common.genericError')}
    </p>
  );
}

/** Where the song is, and the last thing that happened to it. */
export function SongStageBar({ song }: { song: Song }) {
  const { t } = useTranslation();
  const update = useUpdateSong(song.id);
  const stage = (update.isPending && update.variables.stage) || song.stage;

  return (
    <div className="flex flex-none flex-wrap items-center gap-x-6 gap-y-2 px-4 pt-3 wide:px-6">
      <div className="flex flex-wrap items-center gap-x-3 gap-y-1">
        <span id="song-stage" className="text-sm text-muted-foreground">
          {t('song.stage')}
        </span>
        <ToggleGroup
          aria-labelledby="song-stage"
          size="sm"
          spacing={1}
          className="flex-wrap"
          value={[stage]}
          onValueChange={([next]) => {
            // Pressing the current stage again asks for none, and a song always has one.
            if (next) update.mutate({ stage: next as SongStage });
          }}
        >
          {SONG_STAGES.map((value) => (
            <ToggleGroupItem key={value} value={value}>
              {t(`stages.${value}`)}
            </ToggleGroupItem>
          ))}
        </ToggleGroup>
      </div>
      <Failure error={update.error} />
      <SongActivity song={song} />
    </div>
  );
}

function SongActivity({ song }: { song: Song }) {
  const { t, i18n } = useTranslation();
  const latest = useInfiniteQuery(eventsQuery(song.bandId, song.id)).data?.pages[0].events[0];

  return (
    <div className="flex min-w-0 items-center gap-2 text-sm text-muted-foreground lg:ml-auto">
      {latest && (
        <p className="min-w-0 truncate">
          <EventSentence event={latest} /> ·{' '}
          <time dateTime={latest.at}>{since(new Date(latest.at), dateLocale(i18n.language))}</time>
        </p>
      )}
      <Dialog>
        <DialogTrigger render={<Button variant="ghost" size="sm" className="flex-none" />}>
          {t('events.all')}
        </DialogTrigger>
        <DialogContent className="sm:max-w-xl">
          <DialogHeader>
            <DialogTitle>{t('events.title')}</DialogTitle>
            <DialogDescription>{t('events.ofSong', { name: song.name })}</DialogDescription>
          </DialogHeader>
          <div className="max-h-[60dvh] overflow-y-auto">
            <EventFeed bandId={song.bandId} songId={song.id} />
          </div>
        </DialogContent>
      </Dialog>
    </div>
  );
}

/** Any member can shelve a song and take it back; only the owner can delete it. */
export function SongActions({ song, owner }: { song: Song; owner: boolean }) {
  const { t } = useTranslation();
  const navigate = useNavigate();
  const update = useUpdateSong(song.id);
  const remove = useDeleteSong(song, () =>
    navigate({ to: '/b/$bandId', params: { bandId: song.bandId }, replace: true })
  );
  const [deleting, setDeleting] = useState(false);

  return (
    <div className="flex flex-none items-center gap-1">
      <Failure error={update.error} />
      <Button
        variant="ghost"
        size="sm"
        onClick={() => update.mutate({ shelved: song.shelvedAt === null })}
      >
        {song.shelvedAt ? t('song.unshelve') : t('song.shelve')}
      </Button>
      {owner && (
        <Button
          variant="ghost"
          size="sm"
          onClick={() => {
            remove.reset();
            setDeleting(true);
          }}
        >
          {t('song.delete.open')}
        </Button>
      )}

      <AlertDialog
        open={deleting}
        onOpenChange={(open) => {
          if (!remove.isPending) setDeleting(open);
        }}
      >
        <AlertDialogContent>
          <AlertDialogHeader>
            <AlertDialogTitle>{t('song.delete.title', { name: song.name })}</AlertDialogTitle>
            <AlertDialogDescription>
              {t(song.hasScore ? 'song.delete.withScore' : 'song.delete.withoutScore')}
              {!song.shelvedAt && ` ${t('song.delete.shelveInstead')}`}
            </AlertDialogDescription>
          </AlertDialogHeader>
          <Failure error={remove.error} />
          <AlertDialogFooter>
            <AlertDialogCancel disabled={remove.isPending}>{t('common.cancel')}</AlertDialogCancel>
            <AlertDialogAction
              variant="destructive"
              disabled={remove.isPending}
              onClick={() => remove.mutate()}
            >
              {remove.isPending && <Spinner data-icon="inline-start" />}
              {t('song.delete.submit')}
            </AlertDialogAction>
          </AlertDialogFooter>
        </AlertDialogContent>
      </AlertDialog>
    </div>
  );
}
