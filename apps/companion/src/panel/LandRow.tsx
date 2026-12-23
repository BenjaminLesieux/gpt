import { useEffect, useState } from 'react';
import { useTranslation } from 'react-i18next';
import type { TFunction } from 'i18next';
import { GitMerge, Users } from 'lucide-react';
import { Button } from '@orphee/ui/button';
import { Spinner } from '@orphee/ui/spinner';
import { Toggle } from '@orphee/ui/toggle';
import { cn } from '@orphee/ui/lib/utils';
import { askFirst, landBranch, setAskFirst, showConflicts, type Conflict, type LandOutcome, type TrackedFile } from '@/lib/ipc';

const MAIN = 'main';

/** A branch other than main, on a score the hub serves. */
export function canLand(file: TrackedFile): boolean {
  return (
    file.branch !== MAIN &&
    file.remote?.auth.kind === 'token' &&
    /\/git\/[^/]+\/[^/]+\.git$/.test(file.remote.url)
  );
}

/** One tap to land the current branch on main, and what came of it. */
export function LandRow({ file, onError }: { file: TrackedFile; onError(message: string): void }) {
  const { t } = useTranslation();
  const [busy, setBusy] = useState(false);
  const [outcome, setOutcome] = useState<LandOutcome | null>(null);
  const [asking, setAsking] = useState(false);

  // Off until the hub answers; offline it stays off rather than erroring.
  useEffect(() => {
    let live = true;
    askFirst(file.id).then(
      (held) => live && setAsking(held),
      () => undefined
    );
    return () => {
      live = false;
    };
  }, [file.id, file.branch]);

  async function land() {
    setBusy(true);
    setOutcome(null);
    try {
      const landed = await landBranch(file.id);
      setOutcome(landed);
      if (landed.status === 'waiting') setAsking(true);
    } catch (cause) {
      onError(String(cause));
    } finally {
      setBusy(false);
    }
  }

  async function toggle(pressed: boolean) {
    try {
      setAsking(await setAskFirst(file.id, pressed));
    } catch (cause) {
      onError(String(cause));
    }
  }

  return (
    <div className="mt-2">
      <div className="flex items-center justify-between gap-2">
        <Button variant="outline" size="xs" onClick={() => void land()} disabled={busy}>
          {busy ? <Spinner data-icon="inline-start" /> : <GitMerge data-icon="inline-start" />}
          {t('panel.land.action')}
        </Button>
        <Toggle
          size="sm"
          pressed={asking}
          onPressedChange={(pressed) => void toggle(pressed)}
          className="h-6 min-w-0 px-2 text-xs [&_svg]:size-3"
        >
          <Users />
          {t('panel.land.askFirst')}
        </Toggle>
      </div>
      {outcome?.status === 'conflicts' && (
        <Button
          variant="link"
          size="xs"
          className="float-right mt-0.5 px-0"
          onClick={() => void showConflicts(file.id).catch((cause) => onError(String(cause)))}
        >
          {t(conflictBars(outcome.conflicts) > 0 ? 'panel.land.decide' : 'panel.land.why')}
        </Button>
      )}
      {outcome && (
        <p
          role="status"
          className={cn('mt-1 truncate font-mono text-xs', tone(outcome))}
          title={
            outcome.status === 'conflicts'
              ? outcome.conflicts.map((conflict) => conflict.description).join('\n')
              : undefined
          }
        >
          {describe(outcome, t)}
        </p>
      )}
    </div>
  );
}

/** Zero when what stands in the way is not a bar: the tempo, or an added track. */
function conflictBars(conflicts: Conflict[]): number {
  return new Set(conflicts.flatMap(({ bar }) => (bar === null ? [] : [bar]))).size;
}

function describe(outcome: LandOutcome, t: TFunction): string {
  switch (outcome.status) {
    case 'landed':
      return t('panel.land.landed');
    case 'clean':
      return t('panel.land.clean');
    case 'waiting':
      return t('panel.land.waiting');
    case 'conflicts':
      return t('panel.land.conflicts', { count: conflictBars(outcome.conflicts) });
    case 'unreadable':
      return t('panel.land.unreadable');
    case 'up_to_date':
      return t('panel.land.upToDate');
    case 'main_moved':
      return t('panel.land.mainMoved');
  }
}

function tone(outcome: LandOutcome): string {
  switch (outcome.status) {
    case 'landed':
      return 'text-success';
    case 'clean':
    case 'up_to_date':
      return 'text-muted-foreground';
    default:
      return 'text-warning';
  }
}
