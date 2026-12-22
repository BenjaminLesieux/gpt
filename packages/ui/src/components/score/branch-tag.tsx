import type { ComponentProps } from 'react';
import { cn } from '../../lib/utils';

/** Branches the hub treats as the trunk: they take the accent dot. */
const TRUNK = new Set(['main', 'master']);

/**
 * Feature branches borrow the track colours for their dot, as the design
 * system's branch tags do. The name is hashed so a branch keeps its colour
 * from one launch to the next; the name always sits beside it.
 */
const BRANCH_DOTS = [
  'strings',
  'vocals',
  'bass',
  'keys',
  'other',
  'guitar',
] as const;

export function branchDotClass(name: string): string {
  if (TRUNK.has(name)) return 'bg-brand';
  let hash = 0;
  for (const char of name) hash = (hash * 31 + char.charCodeAt(0)) | 0;
  return `track-${BRANCH_DOTS[Math.abs(hash) % BRANCH_DOTS.length]} bg-track`;
}

/** The coloured dot of a branch tag, for rows that print the name themselves. */
export function BranchDot({
  name,
  className,
}: {
  name: string;
  className?: string;
}) {
  return (
    <span
      aria-hidden
      className={cn(
        'size-1.5 shrink-0 rounded-pill',
        branchDotClass(name),
        className,
      )}
    />
  );
}

interface BranchTagProps extends ComponentProps<'span'> {
  name: string;
}

/** A branch tag: a mono pill with the branch's dot. */
export function BranchTag({ name, className, ...props }: BranchTagProps) {
  return (
    <span
      data-slot="branch-tag"
      className={cn(
        'inline-flex h-6 max-w-full min-w-0 items-center gap-1.5 rounded-pill border border-border bg-popover pr-3 pl-2 font-mono text-xs text-foreground',
        className,
      )}
      {...props}
    >
      <BranchDot name={name} />
      <span className="truncate">{name}</span>
    </span>
  );
}
