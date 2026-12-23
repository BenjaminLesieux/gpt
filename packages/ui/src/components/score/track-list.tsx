import type { CSSProperties, ReactNode } from 'react';
import { usePlayback, useScore, useTrackControl } from '@orphee/alphatab-react';
import { instrumentOf, type Instrument, type Track } from '@orphee/score-core';
import { Toggle } from '../ui/toggle';
import { cn } from '../../lib/utils';
import { trackClass } from './track';

export interface TrackListLabels {
  /** Names the list for assistive technology. */
  tracks: string;
  allTracks: string;
  mute(track: string): string;
  solo(track: string): string;
}

interface TrackListProps {
  /** The track on screen, `null` for all of them. */
  value: number | null;
  onChange(value: number | null): void;
  labels: TrackListLabels;
  className?: string;
}

/**
 * The tracks of the score, each in its instrument colour beside its name, with
 * its tuning, a level meter and mute and solo. Picking a row narrows the score
 * to that track. Must render inside <AlphaTab.Root> once the score has parsed.
 */
export function TrackList({
  value,
  onChange,
  labels,
  className,
}: TrackListProps) {
  const { score } = useScore();
  const { state } = usePlayback();
  if (!score) return null;

  const playing = state === 'playing';
  // The meters move on the score's own beat, not a fixed 120 bpm click.
  const beat =
    score.tempo > 0
      ? { '--beat': `${Math.round(60000 / score.tempo)}ms` }
      : undefined;

  return (
    <section
      aria-label={labels.tracks}
      className={cn(
        'flex w-72 shrink-0 flex-col gap-0.5 overflow-y-auto rounded-lg border border-border bg-card p-2',
        className,
      )}
      style={beat as CSSProperties}
    >
      <Row selected={value === null} onSelect={() => onChange(null)}>
        <span className="flex min-w-0 flex-1 flex-col gap-0.5">
          <span className="truncate text-base font-bold text-foreground">
            {labels.allTracks}
          </span>
          <span className="font-mono text-xs text-fg-3">
            {score.tracks.length}
          </span>
        </span>
      </Row>
      {score.tracks.map((track, index) => (
        <TrackRow
          key={`${track.name}-${track.index}`}
          track={track}
          index={index}
          selected={value === index}
          onSelect={() => onChange(index)}
          playing={playing}
          labels={labels}
        />
      ))}
    </section>
  );
}

function TrackRow({
  track,
  index,
  selected,
  onSelect,
  playing,
  labels,
}: {
  track: Track;
  index: number;
  selected: boolean;
  onSelect(): void;
  playing: boolean;
  labels: TrackListLabels;
}) {
  const { isMuted, setMuted, isSolo, setSolo } = useTrackControl(index);
  const instrument = instrumentOf(track);
  const meta = tuningText(track);

  return (
    <Row
      selected={selected}
      onSelect={onSelect}
      instrument={instrument}
      controls={
        <>
          <Meter active={playing && !isMuted} muted={isMuted} />
          <span className="flex shrink-0 gap-1">
            <TrackToggle
              pressed={isMuted}
              onPressedChange={setMuted}
              label={labels.mute(track.name)}
            >
              M
            </TrackToggle>
            <TrackToggle
              pressed={isSolo}
              onPressedChange={setSolo}
              label={labels.solo(track.name)}
            >
              S
            </TrackToggle>
          </span>
        </>
      }
    >
      <span aria-hidden className="h-8 w-1.5 shrink-0 rounded-pill bg-track" />
      <span className="flex min-w-0 flex-1 flex-col gap-0.5">
        <span
          className={cn(
            'truncate text-base font-bold',
            isMuted ? 'text-fg-3' : 'text-foreground',
          )}
        >
          {track.name}
        </span>
        {meta && (
          <span className="truncate font-mono text-xs text-fg-3">{meta}</span>
        )}
      </span>
    </Row>
  );
}

/**
 * A row lifts on hover; the selected one takes the accent wash and a 4px pill
 * on its left. The name area is the button that selects it, so mute and solo
 * stay separate controls rather than nested inside another one.
 */
function Row({
  selected,
  onSelect,
  instrument,
  controls,
  children,
}: {
  selected: boolean;
  onSelect(): void;
  instrument?: Instrument;
  /** Mute, solo and the meter: beside the select button, not inside it. */
  controls?: ReactNode;
  children: ReactNode;
}) {
  return (
    <div
      data-selected={selected || undefined}
      className={cn(
        instrument && trackClass(instrument),
        'relative flex items-center gap-3 rounded-md px-3 py-2',
        '[transition:background-color_var(--transition-fast),box-shadow_var(--transition-fast),transform_var(--duration-sixteenth)_var(--ease-swing)]',
        'hover:-translate-y-px hover:bg-popover hover:shadow-lift',
        'data-selected:bg-brand-dim data-selected:hover:bg-brand-dim',
        'data-selected:before:absolute data-selected:before:inset-y-2 data-selected:before:left-0.5 data-selected:before:w-1 data-selected:before:rounded-pill data-selected:before:bg-brand',
      )}
    >
      <button
        type="button"
        onClick={onSelect}
        aria-pressed={selected}
        className="flex min-w-0 flex-1 items-center gap-3 rounded-sm text-left outline-none focus-visible:shadow-focus"
      >
        {children}
      </button>
      {controls}
    </div>
  );
}

/** Three bars on the beat while the track sounds; at rest otherwise. Decoration only. */
function Meter({ active, muted }: { active: boolean; muted: boolean }) {
  return (
    <span aria-hidden className="flex h-6 w-7.5 shrink-0 items-end gap-0.75">
      {[0, 1, 2].map((bar) => (
        <i
          key={bar}
          className={cn(
            'h-full flex-1 origin-bottom rounded-pill',
            muted ? 'scale-y-20 bg-border-strong' : 'scale-y-35 bg-track',
            active && 'animate-meter',
          )}
          // Offset by a quarter and a half beat so the three never move as one.
          style={
            active
              ? { animationDelay: `calc(var(--beat) * ${-bar / 4})` }
              : undefined
          }
        />
      ))}
    </span>
  );
}

function TrackToggle({
  pressed,
  onPressedChange,
  label,
  children,
}: {
  pressed: boolean;
  onPressedChange(pressed: boolean): void;
  label: string;
  children: ReactNode;
}) {
  return (
    <Toggle
      variant="outline"
      size="sm"
      pressed={pressed}
      onPressedChange={onPressedChange}
      aria-label={label}
      className="size-7 min-w-7 p-0 font-mono text-xs"
    >
      {children}
    </Toggle>
  );
}

const NOTE_NAMES = [
  'C',
  'C#',
  'D',
  'D#',
  'E',
  'F',
  'F#',
  'G',
  'G#',
  'A',
  'A#',
  'B',
];

/**
 * The tuning as Guitar Pro names it, else its notes low to high (alphaTab
 * stores them high to low). Drums have none.
 */
function tuningText(track: Track): string | null {
  const staff = track.staves[0];
  if (!staff || staff.isPercussion) return null;
  const tuning = staff.stringTuning;
  if (tuning?.name) return tuning.name;
  const notes = tuning?.tunings ?? [];
  if (notes.length === 0) return null;
  return [...notes]
    .reverse()
    .map((midi) => NOTE_NAMES[midi % 12])
    .join(' ');
}
