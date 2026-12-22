import type { ComponentProps } from 'react';
import type { Instrument } from '@gpt/gpt-core';
import { cn } from '../../lib/utils';

/** The class that sets `--track` (and the `bg-track`/`text-track` utilities) for an instrument. */
export function trackClass(instrument: Instrument): string {
  return `track-${instrument}`;
}

interface TrackChipProps extends ComponentProps<'span'> {
  instrument: Instrument;
  /** The track's name or short name. Always shown: the colour never stands alone. */
  name: string;
}

/**
 * A track chip: a pill in the track's colour with a dot and its name, as in
 * the design system's CommitList. Extra children (a count) go after the name.
 */
export function TrackChip({
  instrument,
  name,
  className,
  children,
  ...props
}: TrackChipProps) {
  return (
    <span
      data-slot="track-chip"
      className={cn(
        trackClass(instrument),
        'inline-flex h-4.5 max-w-40 shrink-0 items-center gap-1 rounded-pill bg-track/16 px-1.5 font-mono text-xs font-bold text-track',
        className,
      )}
      {...props}
    >
      <span aria-hidden className="size-1.5 shrink-0 rounded-pill bg-track" />
      <span className="truncate">{name}</span>
      {children}
    </span>
  );
}
