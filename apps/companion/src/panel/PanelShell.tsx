import type { ComponentProps, ReactNode } from 'react';
import { Kbd } from '@orphee/ui/kbd';
import { Logotype } from '@orphee/ui/score/logotype';
import { cn } from '@orphee/ui/lib/utils';

/**
 * The panel's chrome: a floating card in a transparent, frameless window.
 *
 * Header, body and footer are separate exports rather than props so each view
 * composes the parts it needs — the commit flow, the switcher and the empty
 * state all want a different footer.
 */
export function PanelShell({ className, children, ...props }: ComponentProps<'div'>) {
  return (
    <div
      data-panel-enter=""
      className={cn(
        'relative flex h-screen flex-col overflow-hidden rounded-lg',
        'border border-border bg-popover text-foreground shadow-overlay',
        className,
      )}
      {...props}
    >
      {children}
    </div>
  );
}

export function PanelHeader({ children }: { children: ReactNode }) {
  return (
    <header
      data-tauri-drag-region
      className="relative flex h-9 shrink-0 items-center justify-between gap-2 overflow-hidden border-b border-border pr-2 pl-3"
    >
      {/* Five hairlines fading in from the left: a staff, as texture. */}
      <span
        aria-hidden
        className="panel-staff pointer-events-none absolute inset-y-2 right-14 w-20"
        data-tauri-drag-region
      />
      {children}
    </header>
  );
}

/** The Orphée wordmark at its UI size, 18px in a surface pill. */
export function PanelMark() {
  return (
    <span
      className="flex h-6 shrink-0 items-center rounded-pill border border-border bg-card px-2"
      data-tauri-drag-region
    >
      <Logotype className="text-lg" data-tauri-drag-region />
    </span>
  );
}

export function PanelBody({ className, children, ...props }: ComponentProps<'main'>) {
  return (
    <main className={cn('flex min-h-0 flex-1 flex-col', className)} {...props}>
      {children}
    </main>
  );
}

export function PanelFooter({ children }: { children: ReactNode }) {
  return (
    <footer className="flex h-8 shrink-0 items-center justify-between gap-2 border-t border-border pr-1.5 pl-3">
      {children}
    </footer>
  );
}

/** `⏎ commit` — a key and what it does, at the size the footer allows. */
export function PanelHint({ keys, children }: { keys: string; children: ReactNode }) {
  return (
    <span className="flex items-center gap-1.5 text-xs text-muted-foreground">
      <Kbd className="h-4 min-w-4 bg-transparent px-0 font-mono text-foreground">{keys}</Kbd>
      {children}
    </span>
  );
}
