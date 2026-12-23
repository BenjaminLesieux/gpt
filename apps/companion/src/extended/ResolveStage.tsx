import { useState } from 'react';
import { useTranslation } from 'react-i18next';
import type { TFunction } from 'i18next';
import { ArrowLeft, Check, GitMerge, Play, Square } from 'lucide-react';
import { undecided, type Decision, type Side } from '@orphee/score-core';
import { Badge } from '@orphee/ui/badge';
import { Button } from '@orphee/ui/button';
import { ScrollArea } from '@orphee/ui/scroll-area';
import { Spinner } from '@orphee/ui/spinner';
import { dateLocale, formatRelative } from '@orphee/ui/lib/time';
import { commitResolution, type Version } from '@/lib/ipc';
import { combine } from '@/lib/score';
import { Passage } from './Passage';
import type { Conflicts } from './useConflicts';

const SIDES = ['ours', 'theirs'] as const;

interface ResolveStageProps {
  conflicts: Conflicts & { decisions: Decision[] };
  branch: string;
  onChoose(key: string, side: Side): void;
  onClose(): void;
  /** Given the snapshot of what was on disk, if one was taken. */
  onDone(safety: Version | null): void;
  onError(message: string): void;
}

/** Every bar the song and the branch both changed, heard and chosen one at a time. */
export function ResolveStage({
  conflicts,
  branch,
  onChoose,
  onClose,
  onDone,
  onError,
}: ResolveStageProps) {
  const { t } = useTranslation();
  const { decisions, choices, sides, bytes } = conflicts;
  const open = undecided(decisions, choices);

  const [selected, setSelected] = useState((open[0] ?? decisions[0]).key);
  const [playing, setPlaying] = useState<Side | null>(null);
  const [both, setBoth] = useState(false);
  const [busy, setBusy] = useState(false);

  const decision = decisions.find(({ key }) => key === selected) ?? decisions[0];
  // The next one down the list, or back round to one that was skipped.
  const after = decisions.indexOf(decision);
  const next =
    open.find((item) => decisions.indexOf(item) > after) ??
    open.find((item) => item.key !== decision.key);

  function show(key: string) {
    listen(null);
    setSelected(key);
  }

  function listen(side: Side | null, thenOther = false) {
    setPlaying(side);
    setBoth(thenOther);
  }

  async function finish() {
    setBusy(true);
    try {
      onDone(
        await commitResolution(
          conflicts.fileId,
          sides.song.id,
          sides.branch.id,
          t('extended.resolve.message', { branch }),
          combine(bytes, choices),
        ),
      );
    } catch (cause) {
      onError(String(cause));
      setBusy(false);
    }
  }

  return (
    <div className="flex min-h-0 flex-1">
      <aside className="flex w-76 shrink-0 flex-col border-r border-border">
        <div className="flex h-11 shrink-0 items-center border-b border-border px-2">
          <Button variant="ghost" size="xs" onClick={onClose}>
            <ArrowLeft data-icon="inline-start" />
            {t('extended.resolve.close')}
          </Button>
        </div>
        <ScrollArea className="min-h-0 flex-1">
          <ul aria-label={t('extended.resolve.list')} className="flex flex-col gap-0.5 p-2">
            {decisions.map((item) => {
              const [title, detail] = name(item, t);
              const choice = choices[item.key];
              return (
                <li key={item.key}>
                  <Button
                    variant="ghost"
                    aria-current={item.key === decision.key || undefined}
                    onClick={() => show(item.key)}
                    className="h-auto w-full justify-between gap-2 px-2 py-1.5 text-left whitespace-normal aria-[current]:bg-accent"
                  >
                    <span className="min-w-0">
                      <span className="block text-sm">{title}</span>
                      {detail && (
                        <span className="block text-xs text-muted-foreground">{detail}</span>
                      )}
                    </span>
                    <Badge variant={choice ? 'secondary' : 'outline'}>
                      {choice === 'ours'
                        ? t('extended.resolve.chosenSong')
                        : choice === 'theirs'
                          ? t('extended.resolve.chosenBranch')
                          : t('extended.resolve.undecided')}
                    </Badge>
                  </Button>
                </li>
              );
            })}
          </ul>
        </ScrollArea>
        <div className="flex shrink-0 items-center justify-between gap-2 border-t border-border p-3">
          <span role="status" className="font-mono text-xs text-muted-foreground">
            {t('extended.resolve.decided', {
              done: decisions.length - open.length,
              total: decisions.length,
            })}
          </span>
          {open.length > 0 ? (
            <Button
              variant="outline"
              size="sm"
              disabled={!next}
              onClick={() => next && show(next.key)}
            >
              {t('extended.resolve.next')}
            </Button>
          ) : (
            <Button size="sm" disabled={busy} onClick={() => void finish()}>
              {busy ? <Spinner data-icon="inline-start" /> : <GitMerge data-icon="inline-start" />}
              {t('extended.resolve.finish')}
            </Button>
          )}
        </div>
      </aside>

      <main className="flex min-w-0 flex-1 flex-col">
        <div className="flex h-11 shrink-0 items-center justify-between gap-3 border-b border-border px-4">
          <h2 className="min-w-0 truncate text-sm">{name(decision, t).filter(Boolean).join(' · ')}</h2>
          {decision.kind !== 'meta' && (
            <Button
              variant="outline"
              size="xs"
              onClick={() => (playing ? listen(null) : listen('ours', true))}
            >
              {playing ? <Square data-icon="inline-start" /> : <Play data-icon="inline-start" />}
              {playing ? t('extended.resolve.stop') : t('extended.resolve.hearBoth')}
            </Button>
          )}
        </div>

        {SIDES.map((side) => {
          const label = side === 'ours' ? 'extended.resolve.song' : 'extended.resolve.branch';
          const chosen = choices[decision.key] === side;
          return (
            <section
              key={side}
              aria-label={t(label)}
              className="flex min-h-0 flex-1 flex-col border-b border-border last:border-b-0"
            >
              <SideHeader
                label={t(label)}
                version={side === 'ours' ? sides.song : sides.branch}
                action={
                  <>
                    {decision.kind !== 'meta' && playing !== side && (
                      <Button
                        variant="ghost"
                        size="icon-xs"
                        aria-label={t('extended.resolve.play', { side: t(label) })}
                        onClick={() => listen(side)}
                      >
                        <Play />
                      </Button>
                    )}
                    <Button
                      variant={chosen ? 'default' : 'outline'}
                      size="xs"
                      aria-pressed={chosen}
                      onClick={() => onChoose(decision.key, side)}
                    >
                      {chosen && <Check data-icon="inline-start" />}
                      {t(side === 'ours' ? 'extended.resolve.keepSong' : 'extended.resolve.takeBranch')}
                    </Button>
                  </>
                }
              />
              {decision.kind === 'meta' ? (
                <p className="flex flex-1 items-center justify-center p-8 text-2xl">
                  {decision[side]}
                </p>
              ) : (
                <Passage
                  key={decision.key}
                  src={side === 'ours' ? bytes.song : bytes.branch}
                  bar={decision.bar}
                  track={decision.kind === 'bar' ? decision.track : 0}
                  playing={playing === side}
                  onFinished={() => listen(both && side === 'ours' ? 'theirs' : null)}
                  failed={t('extended.stage.noScore')}
                />
              )}
            </section>
          );
        })}
      </main>
    </div>
  );
}

/** The side's newest version: who last worked on it, not who wrote this bar. */
function SideHeader({
  label,
  version,
  action,
}: {
  label: string;
  version: Version;
  action: React.ReactNode;
}) {
  const { i18n } = useTranslation();

  return (
    <div className="flex h-10 shrink-0 items-center gap-3 px-4">
      <span className="shrink-0 text-sm font-medium">{label}</span>
      <span className="min-w-0 flex-1 truncate font-mono text-xs text-fg-3">
        {[version.message, version.authorEmail, formatRelative(version.at, dateLocale(i18n.language))]
          .filter(Boolean)
          .join(' · ')}
      </span>
      {action}
    </div>
  );
}

function name(decision: Decision, t: TFunction): [title: string, detail: string] {
  switch (decision.kind) {
    case 'meta':
      return [t(`extended.resolve.field.${decision.field}`), ''];
    case 'masterBar':
      return [t('extended.resolve.bar', { bar: decision.bar + 1 }), t('extended.resolve.allTracks')];
    case 'bar':
      return [t('extended.resolve.bar', { bar: decision.bar + 1 }), decision.trackName];
  }
}
