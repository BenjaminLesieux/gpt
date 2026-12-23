import { useState } from 'react';
import { Pause, Play, Repeat, Square } from 'lucide-react';
import {
  AlphaTab,
  usePlayback,
  usePlayerControls,
  usePlayerPosition,
  useScore,
  useSeek,
} from '@orphee/alphatab-react';
import { Button } from '../ui/button';
import { ButtonGroup } from '../ui/button-group';
import { Skeleton } from '../ui/skeleton';
import { Slider } from '../ui/slider';
import { Spinner } from '../ui/spinner';
import { cn } from '../../lib/utils';
import { useScorePalette } from './palette';
import { TrackList, type TrackListLabels } from './track-list';

export interface ScorePlayerLabels extends TrackListLabels {
  play: string;
  pause: string;
  stop: string;
  position: string;
  loop: string;
  speed: string;
  /** Shown in place of the score when alphaTab cannot read it. */
  failed: string;
  /** Shown while the soundfont, which arrives after the notation, loads. */
  loadingSounds: string;
}

export interface ScorePlayerProps {
  /** A URL alphaTab streams itself, or bytes already in hand. */
  src: string | Uint8Array;
  /** Names the version: a new one remounts rather than inheriting the last one's position. */
  identity: string;
  labels: ScorePlayerLabels;
  /** The track on screen, `null` for all. Omit to let the player keep its own. */
  track?: number | null;
  onTrackChange?(track: number | null): void;
  className?: string;
}

// Colours are not settings: they come from the theme, through `palette`.
const SETTINGS = {
  core: { engine: 'svg' as const, logLevel: 'error' as const },
  player: {
    enablePlayer: true,
    enableElementHighlighting: true,
    // Each app's alphaTab Vite plugin emits it into `public/`.
    soundFont: '/soundfont/sonivox.sf2',
  },
};

const SPEEDS = [0.5, 0.75, 1] as const;

/** One version, rendered and playable. */
export function ScorePlayer({
  src,
  identity,
  labels,
  track: controlledTrack,
  onTrackChange,
  className,
}: ScorePlayerProps) {
  const [ownTrack, setOwnTrack] = useState<number | null>(null);
  const track = controlledTrack === undefined ? ownTrack : controlledTrack;
  const setTrack = (value: number | null) => {
    setOwnTrack(value);
    onTrackChange?.(value);
  };
  const palette = useScorePalette();

  return (
    <div className={cn('flex min-h-0 flex-1 flex-col', className)}>
      <AlphaTab.Root
        key={identity}
        src={src}
        tracks={track === null ? undefined : [track]}
        settings={SETTINGS}
        palette={palette}
      >
        <PlayerContent track={track} onTrackChange={setTrack} labels={labels} />
      </AlphaTab.Root>
    </div>
  );
}

interface TrackProps {
  track: number | null;
  onTrackChange(value: number | null): void;
  labels: ScorePlayerLabels;
}

function PlayerContent({ track, onTrackChange, labels }: TrackProps) {
  const { error } = useScore();

  return (
    <>
      {!error && <PlaybackBar labels={labels} />}

      <div className="flex min-h-0 flex-1">
        <AlphaTab.Stage
          className="min-h-0 flex-1 overflow-auto bg-background"
          cursorClassNames={{
            // The cursors are drawn over the notation, so the bar is a tint, never a ground.
            bar: 'bg-brand-dim',
            beat: 'bg-brand',
            selection: 'bg-brand-dim',
            // The note being played, in sunburst: highlights and the current beat.
            highlightColor: 'var(--color-accent-2)',
          }}
          loading={<ScoreSkeleton />}
          failed={() => (
            <div className="flex h-full items-center justify-center bg-background p-8">
              <p className="max-w-md text-center text-sm text-muted-foreground">{labels.failed}</p>
            </div>
          )}
        />
        {!error && (
          <TrackList value={track} onChange={onTrackChange} labels={labels} className="m-2 ml-0" />
        )}
      </div>
    </>
  );
}

function formatTime(ms: number): string {
  const seconds = Math.floor(ms / 1000);
  return `${Math.floor(seconds / 60)}:${(seconds % 60).toString().padStart(2, '0')}`;
}

/** The soundfont loads after the score renders, so the controls start disabled. */
function PlaybackBar({ labels }: { labels: ScorePlayerLabels }) {
  const { state, play, pause, stop, isReadyForPlayback } = usePlayback();
  const { currentTime, endTime } = usePlayerPosition();
  const { playbackSpeed, setPlaybackSpeed, isLooping, setIsLooping } = usePlayerControls();
  const seek = useSeek();
  const isPlaying = state === 'playing';

  return (
    <div className="flex h-15 shrink-0 items-center gap-3 border-b border-border px-4">
      <span className="flex items-center gap-2">
        {/* The play button: the 44px disc, primary — it is the main action here. */}
        <Button
          size="icon-lg"
          onClick={isPlaying ? pause : play}
          disabled={!isReadyForPlayback}
          aria-label={isPlaying ? labels.pause : labels.play}
        >
          {!isReadyForPlayback ? (
            <Spinner />
          ) : isPlaying ? (
            <Pause className="fill-current" />
          ) : (
            <Play className="ml-0.5 fill-current" />
          )}
        </Button>
        <Button
          variant="secondary"
          size="icon"
          onClick={stop}
          disabled={!isReadyForPlayback || state === 'idle'}
          aria-label={labels.stop}
        >
          <Square />
        </Button>
      </span>

      <span className="shrink-0 font-mono text-xs tabular-nums text-muted-foreground">
        {formatTime(currentTime)}
        <span className="text-fg-3"> / </span>
        {formatTime(endTime)}
      </span>

      <Slider
        min={0}
        max={100}
        step={0.01}
        value={[seek.value]}
        disabled={seek.disabled}
        onValueChange={seek.onValueChange}
        onValueCommitted={seek.onValueCommitted}
        aria-label={labels.position}
        className="min-w-0 flex-1"
      />

      <Button
        variant="ghost"
        size="icon"
        onClick={() => setIsLooping(!isLooping)}
        disabled={!isReadyForPlayback}
        aria-pressed={isLooping}
        aria-label={labels.loop}
        className={cn(isLooping && 'bg-brand-2 text-brand-2-foreground hover:bg-brand-2 hover:text-brand-2-foreground')}
      >
        <Repeat />
      </Button>

      <ButtonGroup aria-label={labels.speed}>
        {SPEEDS.map((speed) => (
          <Button
            key={speed}
            variant="ghost"
            size="xs"
            onClick={() => setPlaybackSpeed(speed)}
            disabled={!isReadyForPlayback}
            aria-pressed={playbackSpeed === speed}
            className={cn('font-mono', playbackSpeed === speed && 'text-brand-bright')}
          >
            {speed}×
          </Button>
        ))}
      </ButtonGroup>

      {!isReadyForPlayback && (
        <span role="status" className="shrink-0 text-sm text-muted-foreground">
          {labels.loadingSounds}
        </span>
      )}
    </div>
  );
}

/** Static: hover and active states are the whole motion budget. */
function ScoreSkeleton() {
  return (
    <div className="flex h-full flex-col gap-4 bg-background p-4" aria-hidden>
      {[0, 1, 2].map((row) => (
        <div key={row} className="flex flex-col gap-1.5">
          {[0, 1, 2, 3, 4, 5].map((line) => (
            <Skeleton key={line} className="h-px w-full rounded-none bg-border" />
          ))}
        </div>
      ))}
    </div>
  );
}
