import { useForm } from '@tanstack/react-form';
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
import { Field, FieldError, FieldLabel } from '@orphee/ui/field';
import { Input } from '@orphee/ui/input';
import { HubError, type Band } from '@/lib/api';
import { useRenameBand } from '@/lib/queries';

/** The hub's own cap. */
const MAX_NAME = 100;

export function RenameBandDialog({
  band,
  open,
  onOpenChange,
}: {
  band: Band;
  open: boolean;
  onOpenChange: (open: boolean) => void;
}) {
  const { t } = useTranslation();

  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent showCloseButton={false} className="max-w-[440px] gap-5 p-6">
        <DialogHeader>
          <DialogTitle className="text-lg font-medium">{t('band.rename.title')}</DialogTitle>
          <DialogDescription className="text-sm leading-normal text-muted-foreground">
            {t('band.rename.description')}
          </DialogDescription>
        </DialogHeader>
        {/* Its own component so it mounts with the dialog, and every opening
            starts from the band's name rather than an abandoned edit. */}
        <RenameForm band={band} onDone={() => onOpenChange(false)} />
      </DialogContent>
    </Dialog>
  );
}

function RenameForm({ band, onDone }: { band: Band; onDone: () => void }) {
  const { t } = useTranslation();
  const rename = useRenameBand();
  const form = useForm({
    defaultValues: { name: band.name },
    onSubmit: ({ value }) => {
      const name = value.name.trim();
      if (name === band.name) return onDone();
      rename.mutate({ id: band.id, name }, { onSuccess: onDone });
    },
  });

  return (
    <form
      className="flex flex-col gap-5"
      noValidate
      onSubmit={(event) => {
        event.preventDefault();
        void form.handleSubmit();
      }}
    >
      <form.Field
        name="name"
        validators={{
          onSubmit: ({ value }) =>
            value.trim().length > 0 ? undefined : { message: t('band.rename.required') },
        }}
      >
        {(field) => {
          const invalid = field.state.meta.errors.length > 0;
          return (
            <Field data-invalid={invalid || undefined}>
              <FieldLabel htmlFor="band-name">{t('common.name')}</FieldLabel>
              <Input
                id="band-name"
                name="band-name"
                autoComplete="off"
                autoFocus
                maxLength={MAX_NAME}
                aria-invalid={invalid || undefined}
                aria-describedby={invalid ? 'band-name-error' : undefined}
                disabled={rename.isPending}
                value={field.state.value}
                onFocus={(event) => event.currentTarget.select()}
                onChange={(event) => field.handleChange(event.target.value)}
              />
              <FieldError id="band-name-error" errors={field.state.meta.errors} />
            </Field>
          );
        }}
      </form.Field>

      {rename.error != null && (
        <p
          role="alert"
          className="rounded-sm border border-brand-border bg-brand-dim px-3 py-2.5 text-sm leading-normal text-foreground"
        >
          {rename.error instanceof HubError ? rename.error.message : t('common.genericError')}
        </p>
      )}

      <DialogFooter className="gap-2">
        <DialogClose
          render={
            <Button type="button" variant="ghost" disabled={rename.isPending}>
              {t('common.cancel')}
            </Button>
          }
        />
        <Button type="submit" disabled={rename.isPending}>
          {rename.isPending ? t('band.rename.saving') : t('band.rename.submit')}
        </Button>
      </DialogFooter>
    </form>
  );
}
