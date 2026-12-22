import { useEffect, useRef, useState } from 'react';
import { useTheme } from '@/lib/theme';
import { useTranslation } from 'react-i18next';
import { CircleAlert, Maximize2, X } from 'lucide-react';
import { cn } from '@gpt/ui/lib/utils';
import { Button } from '@gpt/ui/button';
import { hidePanel, openExtendedWindow } from '@/lib/ipc';
import { isMac } from '@/lib/platform';
import { SignIn } from '@/sign-in/SignIn';
import { useAuth } from '@/sign-in/useAuth';
import { BranchSwitcher } from './BranchSwitcher';
import { CommitView } from './CommitView';
import { FileSwitcher } from './FileSwitcher';
import { PanelBody, PanelFooter, PanelHeader, PanelHint, PanelMark, PanelShell } from './PanelShell';
import { TrackFirstFile } from './TrackFirstFile';
import { useEnterAnimation } from './useEnterAnimation';
import { usePanelSession } from './usePanelSession';
import { usePanelShown } from './usePanelShown';

type Mode = 'commit' | 'switcher' | 'branch';

/**
 * Hotkey panel — the product's main gesture.
 *
 * Mutually exclusive views, never mixed: signed out, nothing tracked yet, the
 * commit flow, the file switcher or the branch switcher. Escape always steps
 * back one level and then out.
 */
export function PanelApp() {
  const { t } = useTranslation();
  // The panel has no theme control of its own: it follows the OS, or the
  // choice made in the extended window.
  useTheme();
  const auth = useAuth();
  const signedIn = auth.state?.kind === 'signedIn';
  const shownAt = usePanelShown();
  const session = usePanelSession(shownAt);
  const [mode, setMode] = useState<Mode>('commit');
  const card = useRef<HTMLDivElement>(null);

  useEnterAnimation(card, shownAt);

  // Reopening the panel always lands on the commit flow, whatever was left
  // open last time. `clearError` is stable, so `shownAt` is the real trigger.
  const { clearError } = session;
  useEffect(() => {
    setMode('commit');
    clearError();
  }, [shownAt, clearError]);

  const canSwitch = signedIn && session.files.length > 0;

  useEffect(() => {
    function onKeyDown(event: KeyboardEvent) {
      if (event.key === 'Escape') {
        event.preventDefault();
        if (mode !== 'commit') setMode('commit');
        else void hidePanel();
        return;
      }
      if (event.key.toLowerCase() === 'k' && (event.metaKey || event.ctrlKey)) {
        event.preventDefault();
        if (canSwitch) setMode((current) => (current === 'switcher' ? 'commit' : 'switcher'));
      }
      if (event.key.toLowerCase() === 'b' && (event.metaKey || event.ctrlKey)) {
        event.preventDefault();
        if (canSwitch) setMode((current) => (current === 'branch' ? 'commit' : 'branch'));
      }
    }
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, [mode, canSwitch]);

  return (
    <PanelShell ref={card}>
      <PanelHeader>
        <span className="flex items-center gap-2" data-tauri-drag-region>
          <PanelMark />
          <span className="text-xs font-bold tracking-widest text-muted-foreground uppercase" data-tauri-drag-region>
            {t('panel.title')}
          </span>
        </span>
        {/* Nothing is watched while signed out. */}
        <WatchIndicator count={signedIn ? session.files.length : 0} />
      </PanelHeader>

      {session.error && <ErrorStrip message={session.error} onDismiss={session.clearError} />}

      {!signedIn ? (
        <PanelBody data-panel-stagger="">{auth.state && <SignIn auth={auth} compact />}</PanelBody>
      ) : session.active === null ? (
        <TrackFirstFile onAddFile={() => void session.addFile()} />
      ) : mode === 'switcher' ? (
        <FileSwitcher
          files={session.files}
          activeId={session.active.id}
          onSelect={(id) => {
            void session.select(id);
            setMode('commit');
          }}
          onAddFile={() => void session.addFile()}
        />
      ) : mode === 'branch' ? (
        <BranchSwitcher
          fileId={session.active.id}
          current={session.active.branch}
          onSelect={(branch) => {
            void session.switchBranch(branch);
            setMode('commit');
          }}
          onError={session.reportError}
        />
      ) : (
        <CommitView
          session={session}
          active={session.active}
          focusToken={shownAt}
          onOpenSwitcher={() => setMode('switcher')}
          onOpenBranches={() => setMode('branch')}
        />
      )}

      <PanelFooter>
        <span className="flex items-center gap-3">
          {signedIn &&
            session.active !== null &&
            (mode !== 'commit' ? (
              <>
                <PanelHint keys="⏎">{t('panel.hint.select')}</PanelHint>
                <PanelHint keys="esc">{t('panel.hint.back')}</PanelHint>
              </>
            ) : (
              <>
                <PanelHint keys="⏎">{t('panel.hint.commit')}</PanelHint>
                {canSwitch && <PanelHint keys={isMac ? '⌘K' : 'Ctrl K'}>{t('panel.hint.switch')}</PanelHint>}
              </>
            ))}
          {mode === 'commit' && <PanelHint keys="esc">{t('panel.hint.close')}</PanelHint>}
        </span>

        <Button
          variant="ghost"
          size="xs"
          onClick={() => void openExtendedWindow()}
          className="text-muted-foreground hover:text-foreground"
        >
          <Maximize2 data-icon="inline-start" />
          {t('panel.extendedWindow')}
        </Button>
      </PanelFooter>
    </PanelShell>
  );
}

/** How many files the watcher is holding — the panel's only ambient status. */
function WatchIndicator({ count }: { count: number }) {
  const { t } = useTranslation();

  return (
    <span
      className="relative flex items-center gap-1.5 font-mono text-xs text-muted-foreground"
      title={t('panel.watching', { count })}
      data-tauri-drag-region
    >
      <span
        aria-hidden
        className={cn('size-1.5 rounded-pill', count > 0 ? 'bg-success' : 'bg-border-strong')}
      />
      {count}
    </span>
  );
}

function ErrorStrip({ message, onDismiss }: { message: string; onDismiss(): void }) {
  const { t } = useTranslation();

  return (
    <div
      role="alert"
      className="flex shrink-0 items-center gap-2 border-b border-destructive/40 bg-diff-removed-bg py-1 pr-1 pl-3"
    >
      {/* Red on its tint misses 4.5:1 over the raised panel: the words stay in
          fg-1, and the tint, border and icon say it is an error. */}
      <CircleAlert aria-hidden className="size-3.5 shrink-0 text-destructive" />
      <span className="min-w-0 flex-1 truncate font-mono text-xs text-foreground" title={message}>
        {message}
      </span>
      <Button
        variant="ghost"
        size="icon-xs"
        onClick={onDismiss}
        aria-label={t('panel.dismissError')}
        className="text-destructive hover:text-destructive"
      >
        <X />
      </Button>
    </div>
  );
}
