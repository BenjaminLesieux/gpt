import { useState } from 'react';
import { useForm } from '@tanstack/react-form';
import { useNavigate } from '@tanstack/react-router';
import { useTranslation } from 'react-i18next';
import { Button } from '@orphee/ui/button';
import {
  Dialog,
  DialogClose,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from '@orphee/ui/dialog';
import { Field, FieldDescription, FieldError, FieldLabel } from '@orphee/ui/field';
import { Input } from '@orphee/ui/input';
import { HubError, MAX_SONG_NAME, type Song } from '@/lib/api';
import { handOff } from '@/lib/credentials-handoff';
import { HalfMade, useSaveSong } from '@/lib/queries';

/** Matches GP_EXTENSIONS in the companion's config.rs. */
const GP_EXTENSIONS = ['.gp', '.gpx', '.gp5', '.gp4', '.gp3'];

/** The hub's own cap. Refused here so an oversized file is a sentence, not a 413. */
const MAX_SCORE_BYTES = 32 * 1024 * 1024;

interface SongDialogProps {
  bandId: string;
  /** The song to give a score to. Without one, the dialog makes a new song. */
  song?: Song;
  open: boolean;
  onOpenChange: (open: boolean) => void;
}

/**
 * *New song*, which may bring a score with it, and *Add a score* to a song
 * that has none. A new song without a file stays without a score; an added
 * score without a file starts empty.
 */
export function SongDialog({ bandId, song, open, onOpenChange }: SongDialogProps) {
  const { t } = useTranslation();
  const navigate = useNavigate();
  const save = useSaveSong(async (score) => {
    onOpenChange(false);
    if (!score) return;
    // Shown once, and the server keeps no copy.
    handOff(score);
    await navigate({ to: '/credentials' });
  });

  return (
    <Dialog
      open={open}
      onOpenChange={(next) => {
        // Closing mid-flight would strand a score with nowhere to show its
        // credentials.
        if (save.isPending) return;
        onOpenChange(next);
      }}
      onOpenChangeComplete={(next) => !next && save.reset()}
    >
      <DialogContent showCloseButton={false} className="max-w-[440px] gap-5 p-6">
        <DialogHeader>
          <DialogTitle className="text-lg font-medium">
            {song ? t('song.addScore.title', { name: song.name }) : t('song.new.title')}
          </DialogTitle>
          <DialogDescription className="text-sm leading-normal text-muted-foreground">
            {song ? t('song.addScore.description') : t('song.new.description')}
          </DialogDescription>
        </DialogHeader>
        {/* Its own component so it mounts with the dialog, and every opening
            starts blank rather than from an abandoned one. */}
        <SongForm bandId={bandId} song={song} save={save} />
      </DialogContent>
    </Dialog>
  );
}

/** A song's name is its filename without the extension, nine times in ten. */
function nameFromFile(filename: string): string {
  return filename.replace(/\.[^.]+$/, '').trim();
}

function SongForm({
  bandId,
  song,
  save,
}: {
  bandId: string;
  song?: Song;
  save: ReturnType<typeof useSaveSong>;
}) {
  const { t } = useTranslation();
  const [file, setFile] = useState<File | null>(null);
  const tooLarge = file !== null && file.size > MAX_SCORE_BYTES;

  // What the last attempt already made. Trying again goes on from there, or a
  // musician who retries twice ends up with three songs.
  const half = save.error instanceof HalfMade ? save.error : null;
  const submitting = save.isPending;

  const form = useForm({
    defaultValues: { name: song?.name ?? '' },
    onSubmit: ({ value }) =>
      save.mutate({
        bandId,
        name: value.name.trim(),
        file,
        song: half?.song ?? song,
        score: half?.score ?? undefined,
      }),
  });

  // With the score made, or the new song there, only the file is still to do.
  const needsFile = half !== null && (half.score !== null || !song);

  return (
    <form
      className="flex flex-col gap-5"
      noValidate
      onSubmit={(event) => {
        event.preventDefault();
        void form.handleSubmit();
      }}
    >
      {!song && (
        <form.Field
          name="name"
          validators={{
            onSubmit: ({ value }) =>
              value.trim().length > 0 ? undefined : { message: t('common.nameRequired') },
          }}
        >
          {(field) => {
            const invalid = field.state.meta.errors.length > 0;
            return (
              <Field data-invalid={invalid || undefined}>
                <FieldLabel htmlFor="song-name">{t('common.name')}</FieldLabel>
                <Input
                  id="song-name"
                  name="song-name"
                  autoComplete="off"
                  autoFocus
                  maxLength={MAX_SONG_NAME}
                  placeholder={t('common.namePlaceholder')}
                  aria-invalid={invalid || undefined}
                  aria-describedby={invalid ? 'song-name-error' : undefined}
                  disabled={submitting || half !== null}
                  value={field.state.value}
                  onChange={(event) => field.handleChange(event.target.value)}
                />
                <FieldError id="song-name-error" errors={field.state.meta.errors} />
              </Field>
            );
          }}
        </form.Field>
      )}

      <Field data-invalid={tooLarge || undefined}>
        <FieldLabel htmlFor="song-file">{t('song.file.label')}</FieldLabel>
        <Input
          id="song-file"
          type="file"
          accept={GP_EXTENSIONS.join(',')}
          aria-invalid={tooLarge || undefined}
          aria-describedby="song-file-help"
          disabled={submitting}
          onChange={(event) => {
            const chosen = event.target.files?.[0] ?? null;
            setFile(chosen);
            // Only as a starting point: a name already typed is the user's.
            if (chosen && form.state.values.name.trim().length === 0) {
              form.setFieldValue('name', nameFromFile(chosen.name));
            }
          }}
          className="file:mr-3 file:text-muted-foreground"
        />
        <FieldDescription id="song-file-help">
          {t('song.file.description', { extensions: GP_EXTENSIONS.join(', ') })}
        </FieldDescription>
        {tooLarge && <FieldError errors={[{ message: t('song.file.tooLarge') }]} />}
      </Field>

      {submitting && (
        <div className="flex flex-col gap-2.5" aria-live="polite">
          <p className="text-base text-foreground">
            {file ? t('song.importing') : t('song.saving')}
          </p>
          {/* Honest indeterminate bar: the wait is real and its length
              is not known, so a skeleton would be a guess. */}
          <div className="relative h-0.5 overflow-hidden bg-accent">
            <div className="absolute inset-y-0 left-0 w-[30%] animate-[hub-indeterminate_1.4s_ease-in-out_infinite] bg-brand" />
          </div>
        </div>
      )}

      {save.error != null && (
        <div
          role="alert"
          className="flex flex-col gap-1 rounded-sm border border-brand-border bg-brand-dim px-3 py-2.5 text-sm leading-normal text-foreground"
        >
          {half && (
            <p>
              {t(half.score ? 'song.stranded.file' : 'song.stranded.score', {
                name: half.song.name,
              })}
            </p>
          )}
          <p className={half ? 'text-muted-foreground' : undefined}>
            {half || save.error instanceof HubError
              ? save.error.message
              : t('common.genericError')}
          </p>
        </div>
      )}

      <DialogFooter className="gap-2">
        <DialogClose
          render={
            <Button type="button" variant="ghost" disabled={submitting}>
              {t('common.cancel')}
            </Button>
          }
        />
        <Button type="submit" disabled={submitting || tooLarge || (needsFile && !file)}>
          {half ? t('song.retry') : song ? t('song.addScore.submit') : t('song.new.submit')}
        </Button>
      </DialogFooter>
    </form>
  );
}
