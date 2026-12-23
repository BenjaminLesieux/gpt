import { useEffect, useMemo, useState } from 'react';
import { useTranslation } from 'react-i18next';
import { ArrowLeftRight, ChevronDown, CloudDownload, FilePlus2, GitMerge, RotateCcw, X } from 'lucide-react';
import { undecided } from '@orphee/score-core';
import { Button } from '@orphee/ui/button';
import { Logotype } from '@orphee/ui/score/logotype';
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuSeparator,
  DropdownMenuTrigger,
} from '@orphee/ui/dropdown-menu';
import { Empty, EmptyDescription, EmptyHeader, EmptyMedia, EmptyTitle } from '@orphee/ui/empty';
import { TooltipProvider } from '@orphee/ui/tooltip';
import {
  onClaimArrived,
  onScoreLinkOpened,
  type ClaimArrivedEvent,
  type TrackedFile,
  type Version,
} from '@/lib/ipc';
import { dateLocale, formatRelative } from '@orphee/ui/lib/time';
import { cn } from '@orphee/ui/lib/utils';
import { isMac } from '@/lib/platform';
import { SignIn } from '@/sign-in/SignIn';
import { useAuth } from '@/sign-in/useAuth';
import { AccountMenu } from './AccountMenu';
import { ThemeMenu } from './ThemeMenu';
import { AdoptDialog } from './AdoptDialog';
import { ClaimDialog } from './ClaimDialog';
import { DiffStage } from './DiffStage';
import { RemoteDialog } from './RemoteDialog';
import { ResolveStage } from './ResolveStage';
import { RestoreDialog } from './RestoreDialog';
import { ScoreStage, StageMessage, StageSpinner } from './ScoreStage';
import { SyncBar } from './SyncBar';
import { Timeline } from './Timeline';
import { UpdateButton } from './UpdateButton';
import { useConflicts } from './useConflicts';
import { useHistory } from './useHistory';
import { useLibrary } from './useLibrary';
import { useSync } from './useSync';

/**
 * Extended window — timeline, visual diff, restore, playback.
 *
 * One file at a time, chosen in the header. The left rail is the history; the
 * stage shows either the selected version on its own (playable) or that
 * version against a pinned base.
 */
export function ExtendedApp() {
  const { t } = useTranslation();
  const auth = useAuth();
  const library = useLibrary();
  const history = useHistory(library.selected?.id ?? null);
  const sync = useSync(library.selected?.id ?? null);

  const [headId, setHeadId] = useState<string | null>(null);
  const [baseId, setBaseId] = useState<string | null>(null);
  const [restoring, setRestoring] = useState<Version | null>(null);
  const [remoteOpen, setRemoteOpen] = useState(false);
  const [adoptOpen, setAdoptOpen] = useState(false);
  // A score the hub is offering. Set by a `orphee://` link, which can arrive
  // at any moment — including the one that launched the window.
  const [claim, setClaim] = useState<ClaimArrivedEvent | null>(null);
  const [notice, setNotice] = useState<Notice | null>(null);
  const [failure, setFailure] = useState<string | null>(null);

  const fileId = library.selected?.id ?? null;
  const { conflicts, choose } = useConflicts(fileId, history.versions, sync.state, setFailure);
  const [resolving, setResolving] = useState(false);

  // A different file has a different history: nothing about the old selection
  // survives the switch.
  useEffect(() => {
    setHeadId(null);
    setBaseId(null);
    setResolving(false);
  }, [fileId]);

  /**
   * A notice is about one score, and stops being shown when that score stops
   * being the one on screen — which is why it carries the file rather than
   * being cleared on every switch. A notice set about a score *as* it becomes
   * the selected one would otherwise be wiped by the very switch that
   * revealed it.
   */
  function announce(message: string, about: string | null = fileId) {
    setNotice({ about, message });
  }

  // The link may be what opened this window, so the listener has to be up
  // before anything else the user could do — hence no dependency on which
  // file is selected.
  useEffect(() => {
    const unlisten = onClaimArrived(setClaim);
    return () => void unlisten.then((stop) => stop());
  }, []);

  // A `orphee://open` link the host has already acted on: the score is on
  // its branch, or is not on this machine.
  const { select: selectFile } = library;
  const { reload } = history;
  useEffect(() => {
    const unlisten = onScoreLinkOpened((opened) => {
      if (opened.error) {
        setFailure(opened.error);
      } else if (opened.id) {
        selectFile(opened.id);
        // Same file id, other branch: the history has to be asked for again.
        reload();
        setNotice({
          about: opened.id,
          message: t('extended.link.opened', { branch: opened.branch }),
        });
      } else {
        setFailure(t('extended.link.notHere', { hub: opened.hub }));
      }
    });
    return () => void unlisten.then((stop) => stop());
  }, [selectFile, reload, t]);

  const entries = useMemo(
    () => [...history.versions, ...history.snapshots],
    [history.versions, history.snapshots],
  );
  const head =
    entries.find((entry) => entry.id === headId) ?? history.versions[0] ?? history.snapshots[0] ?? null;
  const base = entries.find((entry) => entry.id === baseId) ?? null;

  /** The version just before `head` within its own tier. */
  const previous = useMemo(() => {
    if (!head) return null;
    const tier = head.kind === 'named' ? history.versions : history.snapshots;
    return tier[tier.findIndex((entry) => entry.id === head.id) + 1] ?? null;
  }, [head, history.versions, history.snapshots]);

  /**
   * A pull rewrites the score on disk, so the history the timeline is showing
   * is stale the moment it lands — and the safety snapshot it mentions is part
   * of that history.
   */
  async function bringIn() {
    const pulled = await sync.pull();
    if (!pulled?.version) return;

    history.reload();
    announce(
      pulled.safety
        ? t('extended.sync.broughtInWithSafety', { version: pulled.version.message })
        : t('extended.sync.broughtIn', { version: pulled.version.message }),
    );
  }

  function select(version: Version) {
    // The pinned base can only be diffed against itself, so reading a click on
    // it as "show me this one" is the only move that leads anywhere.
    if (version.id === baseId) setBaseId(null);
    setHeadId(version.id);
  }

  function compare(version: Version) {
    if (version.id === baseId) {
      setBaseId(null);
      return;
    }
    setBaseId(version.id);
    // Diffing something against itself shows nothing — move the head to the
    // newest entry that isn't the new base.
    if (version.id === head?.id) {
      setHeadId(entries.find((entry) => entry.id !== version.id)?.id ?? null);
    }
  }

  const claimDialog = (
    <ClaimDialog
      claim={claim}
      onClose={() => setClaim(null)}
      onAdopted={(file) => {
        library.adopted(file);
        announce(t('extended.claim.adopted', { file: file.name }), file.id);
      }}
    />
  );

  const adoptDialog = (
    <AdoptDialog
      open={adoptOpen}
      files={library.files}
      onClose={() => setAdoptOpen(false)}
      onAdopted={(file) => {
        library.adopted(file);
        announce(t('extended.adopt.adopted', { file: file.name }), file.id);
      }}
      onError={setFailure}
    />
  );

  if (auth.state?.kind !== 'signedIn') {
    // Updates stay reachable signed out: an update may be what fixes sign-in.
    return (
      <Shell onError={setFailure}>
        {failure && <Strip tone="error" message={failure} onDismiss={() => setFailure(null)} />}
        {auth.state && <SignIn auth={auth} />}
      </Shell>
    );
  }

  const account = (
    <AccountMenu email={auth.state.email} onSignOut={auth.signOut} onError={setFailure} />
  );

  if (!library.loading && library.files.length === 0) {
    return (
      <Shell account={account} onError={setFailure}>
        {failure && <Strip tone="error" message={failure} onDismiss={() => setFailure(null)} />}
        <NoTrackedFiles
          onAddFile={() => void library.addFile()}
          onAdopt={() => setAdoptOpen(true)}
        />
        {adoptDialog}
        {claimDialog}
      </Shell>
    );
  }

  return (
    <Shell
      account={account}
      onError={setFailure}
      header={
        library.selected && (
          <>
            <FileSelector
              files={library.files}
              selected={library.selected}
              onSelect={library.select}
              onAddFile={() => void library.addFile()}
              onAdopt={() => setAdoptOpen(true)}
            />
            <SyncBar
              file={library.selected}
              sync={sync}
              onOpenSettings={() => setRemoteOpen(true)}
              onPull={() => void bringIn()}
            />
          </>
        )
      }
    >
      {(failure ?? library.error ?? history.error ?? sync.error) && (
        <Strip
          tone="error"
          message={(failure ?? library.error ?? history.error ?? sync.error) as string}
          onDismiss={() => {
            setFailure(null);
            library.clearError();
            history.clearError();
            sync.clearError();
          }}
        />
      )}
      {notice?.about === fileId && (
        <Strip tone="notice" message={notice.message} onDismiss={() => setNotice(null)} />
      )}

      {conflicts && library.selected && !(resolving && conflicts.decisions) && (
        <ConflictBar
          decisions={conflicts.decisions && undecided(conflicts.decisions, conflicts.choices).length}
          branch={library.selected.branch}
          onOpen={() => setResolving(true)}
        />
      )}

      {conflicts?.decisions && library.selected && resolving ? (
        <ResolveStage
          key={`${conflicts.sides.song.id}\n${conflicts.sides.branch.id}`}
          conflicts={{ ...conflicts, decisions: conflicts.decisions }}
          branch={library.selected.branch}
          onChoose={choose}
          onClose={() => setResolving(false)}
          onDone={(safety) => {
            setResolving(false);
            announce(
              t(safety ? 'extended.resolve.doneWithSafety' : 'extended.resolve.done', {
                branch: library.selected?.branch,
              }),
            );
            history.reload();
            sync.reload();
          }}
          onError={setFailure}
        />
      ) : (
        <div className="flex min-h-0 flex-1">
          <aside className="flex w-76 shrink-0 flex-col border-r border-border">
            <Timeline
              history={history}
              headId={head?.id ?? null}
              baseId={base?.id ?? null}
              onSelect={select}
              onCompare={compare}
            />
          </aside>

          <main className="flex min-w-0 flex-1 flex-col">
            {head && library.selected ? (
              <>
                <StageHeader
                  head={head}
                  base={base}
                  canCompare={previous !== null}
                  onCompareWithPrevious={() => previous && setBaseId(previous.id)}
                  onClearCompare={() => setBaseId(null)}
                  onRestore={() => setRestoring(head)}
                />
                {base ? (
                  <DiffStage fileId={library.selected.id} base={base} head={head} />
                ) : (
                  <ScoreStage fileId={library.selected.id} version={head} />
                )}
              </>
            ) : history.loading ? (
              <StageSpinner label={t('extended.stage.loadingScore')} />
            ) : (
              <StageMessage message={t('extended.stage.noVersions')} />
            )}
          </main>
        </div>
      )}

      {adoptDialog}
      {claimDialog}

      {library.selected && (
        <RemoteDialog
          file={library.selected}
          open={remoteOpen}
          onClose={() => setRemoteOpen(false)}
          onSaved={() => {
            announce(t('extended.remote.saved'));
            sync.reload();
          }}
          onError={setFailure}
        />
      )}

      {library.selected && (
        <RestoreDialog
          file={library.selected}
          version={restoring}
          onClose={() => setRestoring(null)}
          onRestored={(safety) => {
            announce(
              safety
                ? t('extended.restore.doneWithSafety')
                : t('extended.restore.done'),
            );
            history.reload();
          }}
          onError={setFailure}
        />
      )}
    </Shell>
  );
}

function Shell({
  header,
  account,
  onError,
  children,
}: {
  header?: React.ReactNode;
  account?: React.ReactNode;
  onError(message: string): void;
  children: React.ReactNode;
}) {
  const { t } = useTranslation();

  return (
    <TooltipProvider>
      <div className="flex h-screen flex-col bg-background text-foreground">
        <header
          data-tauri-drag-region
          // Room for the traffic lights the overlay title bar puts on macOS.
          className={cn(
            'flex h-11 shrink-0 items-center gap-4 border-b border-border px-4',
            isMac && 'pl-20',
          )}
        >
          {/* The wordmark at its UI size, in a surface pill; the name stays for screen readers. */}
          <span
            className="flex h-6 shrink-0 items-center rounded-pill border border-border bg-card px-2"
            data-tauri-drag-region
          >
            <Logotype aria-hidden className="text-lg" data-tauri-drag-region />
            <span className="sr-only">{t('extended.title')}</span>
          </span>
          <div className="flex min-w-0 flex-1 items-center gap-4" data-tauri-drag-region>
            {header}
          </div>
          <UpdateButton onError={onError} />
          <ThemeMenu />
          {account}
        </header>
        {children}
      </div>
    </TooltipProvider>
  );
}

interface StageHeaderProps {
  head: Version;
  base: Version | null;
  canCompare: boolean;
  onCompareWithPrevious(): void;
  onClearCompare(): void;
  onRestore(): void;
}

function StageHeader({
  head,
  base,
  canCompare,
  onCompareWithPrevious,
  onClearCompare,
  onRestore,
}: StageHeaderProps) {
  const { t, i18n } = useTranslation();

  return (
    <div className="flex h-11 shrink-0 items-center gap-3 border-b border-border px-4">
      <div className="flex min-w-0 flex-1 items-center gap-2">
        {base && (
          <>
            <VersionPill version={base} tone="base" />
            <ArrowLeftRight aria-hidden className="size-3 shrink-0 text-fg-3" />
          </>
        )}
        <VersionPill version={head} tone="head" />
        <time
          className="shrink-0 font-mono text-xs text-fg-3"
          dateTime={head.at.toISOString()}
        >
          {formatRelative(head.at, dateLocale(i18n.language))}
        </time>
      </div>

      {base ? (
        <Button variant="ghost" size="xs" onClick={onClearCompare}>
          <X data-icon="inline-start" />
          {t('extended.stage.exitCompare')}
        </Button>
      ) : (
        canCompare && (
          <Button variant="ghost" size="xs" onClick={onCompareWithPrevious}>
            <ArrowLeftRight data-icon="inline-start" />
            {t('extended.stage.compareWithPrevious')}
          </Button>
        )
      )}

      <Button variant="outline" size="xs" onClick={onRestore}>
        <RotateCcw data-icon="inline-start" />
        {t('extended.stage.restore')}
      </Button>
    </div>
  );
}

function VersionPill({ version, tone }: { version: Version; tone: 'base' | 'head' }) {
  const { t } = useTranslation();
  const label = version.kind === 'named' ? version.message : t('extended.timeline.autoSnapshot');

  return (
    <span className="flex min-w-0 items-center gap-1.5">
      <span
        aria-hidden
        className={cn('h-4 w-1 shrink-0 rounded-pill', tone === 'base' ? 'bg-diff-removed' : 'bg-brand')}
      />
      <span
        className={cn(
          'truncate text-sm',
          version.kind === 'named' ? 'text-foreground' : 'text-muted-foreground italic',
        )}
        title={label}
      >
        {label}
      </span>
    </span>
  );
}

/** A message about one score, shown only while that score is the one on screen. */
interface Notice {
  about: string | null;
  message: string;
}

interface FileSelectorProps {
  files: TrackedFile[];
  selected: TrackedFile;
  onSelect(id: string): void;
  onAddFile(): void;
  onAdopt(): void;
}

function FileSelector({ files, selected, onSelect, onAddFile, onAdopt }: FileSelectorProps) {
  const { t } = useTranslation();

  return (
    <DropdownMenu>
      <DropdownMenuTrigger render={<Button variant="ghost" size="xs" />}>
        {selected.name}
        <ChevronDown data-icon="inline-end" className="text-fg-3" />
      </DropdownMenuTrigger>
      <DropdownMenuContent align="start" className="max-w-100">
        {files.map((file) => (
          <DropdownMenuItem
            key={file.id}
            onClick={() => onSelect(file.id)}
            className={cn('text-xs', file.id === selected.id && 'text-brand-bright')}
          >
            <span className="truncate" title={file.path}>
              {file.name}
            </span>
          </DropdownMenuItem>
        ))}
        <DropdownMenuSeparator />
        <DropdownMenuItem onClick={onAddFile} className="text-xs text-muted-foreground">
          <FilePlus2 />
          {t('extended.trackAnotherFile')}
        </DropdownMenuItem>
        <DropdownMenuItem onClick={onAdopt} className="text-xs text-muted-foreground">
          <CloudDownload />
          {t('extended.adopt.open')}
        </DropdownMenuItem>
      </DropdownMenuContent>
    </DropdownMenu>
  );
}

function NoTrackedFiles({ onAddFile, onAdopt }: { onAddFile(): void; onAdopt(): void }) {
  const { t } = useTranslation();

  return (
    <div className="flex flex-1 items-center justify-center">
      <Empty>
        <EmptyHeader>
          <EmptyMedia variant="icon">
            <FilePlus2 />
          </EmptyMedia>
          <EmptyTitle>{t('panel.empty.title')}</EmptyTitle>
          <EmptyDescription>{t('panel.empty.description')}</EmptyDescription>
        </EmptyHeader>
        <div className="flex items-center gap-2">
          <Button variant="outline" size="sm" onClick={onAddFile}>
            {t('panel.empty.action')}
          </Button>
          <Button variant="ghost" size="sm" onClick={onAdopt}>
            <CloudDownload data-icon="inline-start" />
            {t('extended.adopt.open')}
          </Button>
        </div>
      </Empty>
    </div>
  );
}

/** `decisions` is `null` when the two versions cannot be combined here. */
function ConflictBar({
  decisions,
  branch,
  onOpen,
}: {
  decisions: number | null;
  branch: string;
  onOpen(): void;
}) {
  const { t } = useTranslation();

  return (
    <div
      role="status"
      className="flex shrink-0 items-center gap-3 border-b border-border bg-card py-1.5 pr-2 pl-4"
    >
      <GitMerge aria-hidden className="size-3.5 shrink-0 text-warning" />
      <span className="min-w-0 flex-1 text-xs">
        {decisions === null
          ? t('extended.resolve.cannot', { branch })
          : t('extended.resolve.waiting', { count: decisions, branch })}
      </span>
      {decisions !== null && (
        <Button size="xs" onClick={onOpen}>
          {t('extended.resolve.open')}
        </Button>
      )}
    </div>
  );
}

function Strip({
  tone,
  message,
  onDismiss,
}: {
  tone: 'error' | 'notice';
  message: string;
  onDismiss(): void;
}) {
  const { t } = useTranslation();

  return (
    <div
      role={tone === 'error' ? 'alert' : 'status'}
      className={cn(
        'flex shrink-0 items-center gap-2 border-b py-1 pr-1 pl-4',
        tone === 'error'
          ? 'border-destructive/40 bg-diff-removed-bg text-destructive'
          : 'border-border bg-card text-muted-foreground',
      )}
    >
      <span className="min-w-0 flex-1 truncate font-mono text-xs" title={message}>
        {message}
      </span>
      <Button
        variant="ghost"
        size="icon-xs"
        onClick={onDismiss}
        aria-label={t('panel.dismissError')}
        className={cn(tone === 'error' && 'text-destructive hover:text-destructive')}
      >
        <X />
      </Button>
    </div>
  );
}
