import type { ComponentProps } from 'react';
import { cn } from '../../lib/utils';

export type DiffKind = 'added' | 'removed' | 'changed' | 'equal';

/**
 * Each state's symbol. Always printed next to its colour, so no one has to
 * tell teal from red; the minus is U+2212, not a hyphen.
 */
export const DIFF_SYMBOL: Record<DiffKind, string> = {
  added: '+',
  removed: '\u2212',
  changed: '~',
  equal: '=',
};

const KIND_CLASS: Record<DiffKind, string> = {
  added: 'border-diff-added/40 bg-diff-added-bg text-diff-added',
  removed: 'border-diff-removed/40 bg-diff-removed-bg text-diff-removed',
  changed: 'border-diff-changed/40 bg-diff-changed-bg text-diff-changed',
  equal: 'border-border bg-secondary text-muted-foreground',
};

interface DiffBadgeProps extends ComponentProps<'span'> {
  kind: DiffKind;
}

/** A diff badge: a pill in the state's tint, its symbol, then the words. */
export function DiffBadge({
  kind,
  className,
  children,
  ...props
}: DiffBadgeProps) {
  return (
    <span
      data-slot="diff-badge"
      data-kind={kind}
      className={cn(
        'inline-flex h-5.5 shrink-0 items-center gap-1 rounded-pill border px-2 font-mono text-xs font-bold whitespace-nowrap',
        KIND_CLASS[kind],
        className,
      )}
      {...props}
    >
      <span aria-hidden className="text-sm leading-none">
        {DIFF_SYMBOL[kind]}
      </span>
      {children}
    </span>
  );
}
