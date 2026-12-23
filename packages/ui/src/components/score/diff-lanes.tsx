import type { Instrument, LaneCell } from '@orphee/score-core';
import { cn } from '../../lib/utils';
import { DIFF_SYMBOL, type DiffKind } from './diff-badge';
import { trackClass } from './track';

export interface DiffLane {
  /** The track's name: always beside its colour. */
  name: string;
  /** Omit for the whole-score lane, which has no track colour. */
  instrument?: Instrument;
  /** One cell per measure of the alignment, `null` where this track has no bar. */
  cells: (LaneCell | null)[];
  /** What the lane says in words, for assistive technology: "Bass — 3 bars with changes". */
  description: string;
}

export interface DiffLanesLabels {
  /** Names the group of lane buttons. */
  lanes: string;
  legend: Record<Exclude<DiffKind, 'equal'>, string>;
}

interface DiffLanesProps {
  lanes: DiffLane[];
  /** Index into `lanes` of the lane on screen. */
  value: number;
  onChange(index: number): void;
  labels: DiffLanesLabels;
  className?: string;
}

const CELL: Record<DiffKind, string> = {
  added: 'border-diff-added bg-diff-added-bg text-diff-added',
  removed: 'border-diff-removed bg-diff-removed-bg text-diff-removed',
  changed: 'border-diff-changed bg-diff-changed-bg text-diff-changed',
  equal: 'border-border-subtle bg-card text-fg-3',
};

const SYMBOL_TEXT = {
  added: 'text-diff-added',
  removed: 'text-diff-removed',
  changed: 'text-diff-changed',
} as const;

/**
 * The design system's DiffBarGrid: one lane per track, one cell per bar, so
 * the whole edit can be read at a glance before opening a single pane. Each
 * lane's label is the button that narrows the score below to that track.
 * A score is longer than twelve bars, so the lanes scroll sideways and the
 * labels stay put.
 */
export function DiffLanes({
  lanes,
  value,
  onChange,
  labels,
  className,
}: DiffLanesProps) {
  return (
    <div className={cn('flex flex-col gap-3', className)}>
      <div
        className="min-h-0 overflow-auto"
        role="group"
        aria-label={labels.lanes}
      >
        <div className="flex w-max flex-col gap-1.5">
          {lanes.map((lane, index) => (
            <div
              // Lanes are positional: names can repeat, and the order is the diff's.
              // eslint-disable-next-line @eslint-react/no-array-index-key
              key={`${lane.name}-${index}`}
              className={cn(
                'flex items-center gap-1',
                lane.instrument && trackClass(lane.instrument),
              )}
            >
              {/* An opaque ground under the sticky label, so cells slide under it. */}
              <span className="sticky left-0 z-10 shrink-0 bg-card pr-1">
                <button
                  type="button"
                  aria-pressed={index === value}
                  aria-label={lane.description}
                  onClick={() => onChange(index)}
                  className={cn(
                    'flex h-10 w-22 items-center gap-1.5 rounded-sm px-1 text-left text-sm font-bold transition-colors outline-none',
                    'text-muted-foreground hover:bg-accent hover:text-foreground focus-visible:shadow-focus',
                    'aria-pressed:bg-brand-dim aria-pressed:text-foreground',
                  )}
                >
                  <span
                    aria-hidden
                    className={cn(
                      'h-6 w-1 shrink-0 rounded-pill',
                      lane.instrument ? 'bg-track' : 'bg-border-strong',
                    )}
                  />
                  <span className="truncate">{lane.name}</span>
                </button>
              </span>
              {lane.cells.map((cell, bar) =>
                cell ? (
                  <span
                    // A cell is its place in the measure alignment, which never reorders.
                    // eslint-disable-next-line @eslint-react/no-array-index-key
                    key={bar}
                    aria-hidden
                    className={cn(
                      'flex h-10 w-8 shrink-0 flex-col items-center justify-center gap-px rounded-xs border font-mono',
                      'transition-transform duration-(--duration-sixteenth) ease-swing hover:-translate-y-0.5',
                      CELL[cell.type],
                    )}
                  >
                    {cell.type !== 'equal' && (
                      <span className="text-sm leading-none font-bold">
                        {DIFF_SYMBOL[cell.type]}
                      </span>
                    )}
                    <span className="text-xs leading-none">{cell.number}</span>
                  </span>
                ) : (
                  // eslint-disable-next-line @eslint-react/no-array-index-key
                  <span key={bar} aria-hidden className="h-10 w-8 shrink-0" />
                ),
              )}
            </div>
          ))}
        </div>
      </div>

      {/* The legend stays under the lanes: symbol, colour and word together. */}
      <ul className="flex gap-4 pl-23 font-mono text-xs text-muted-foreground">
        {(['added', 'removed', 'changed'] as const).map((kind) => (
          <li key={kind} className="flex items-center gap-1.5">
            <b aria-hidden className={cn('text-sm', SYMBOL_TEXT[kind])}>
              {DIFF_SYMBOL[kind]}
            </b>
            {labels.legend[kind]}
          </li>
        ))}
      </ul>
    </div>
  );
}
