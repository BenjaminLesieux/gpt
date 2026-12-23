import { useTranslation } from 'react-i18next';
import { ScrollArea } from '@orphee/ui/scroll-area';
import type { Version } from '@/lib/ipc';
import { dateLocale, formatRelative } from '@orphee/ui/lib/time';

/**
 * The active file's recent named versions, newest first.
 *
 * A ledger, not a list: fixed-width index, rule, message, time. Snapshots
 * never appear here — they are recovery material and belong to the extended
 * window.
 */
export function VersionLedger({ versions }: { versions: Version[] }) {
  const { t, i18n } = useTranslation();

  return (
    <section className="flex min-h-0 flex-1 flex-col border-t border-border" data-panel-stagger="">
      {/* The CommitList header: xs, uppercase, widest tracking, bold, fg-2. */}
      <h2 className="flex shrink-0 items-baseline gap-2 px-3 pt-2 pb-1 text-xs font-bold tracking-widest text-muted-foreground uppercase">
        {t('panel.recentVersions')}
        {versions.length > 0 && (
          <span className="font-mono font-normal tracking-normal text-fg-3">{versions.length}</span>
        )}
      </h2>

      {versions.length === 0 ? (
        <p className="px-3 pb-2 text-sm text-fg-3">{t('panel.noVersionsYet')}</p>
      ) : (
        <ScrollArea className="min-h-0 flex-1">
          {/* CommitList rows, packed for a 320px window: no hashes, by design. */}
          <ol className="px-1.5 pb-1.5">
            {versions.map((version, index) => (
              <li key={version.id}>
                <div className="group grid grid-cols-[1rem_1fr_auto] items-baseline gap-2 rounded-sm px-1.5 py-1 transition-colors hover:bg-accent">
                  <span className="font-mono text-xs text-fg-3 tabular-nums group-hover:text-brand-bright">
                    {String(index + 1).padStart(2, '0')}
                  </span>
                  <span className="truncate text-sm text-foreground" title={version.message}>
                    {version.message}
                  </span>
                  <time
                    className="font-mono text-xs whitespace-nowrap text-fg-3"
                    dateTime={version.at.toISOString()}
                  >
                    {formatRelative(version.at, dateLocale(i18n.language))}
                  </time>
                </div>
              </li>
            ))}
          </ol>
        </ScrollArea>
      )}
    </section>
  );
}
