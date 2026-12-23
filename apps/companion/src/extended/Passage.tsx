import { useEffect, useMemo, useRef } from 'react';
import { AlphaTab, useAlphaTabApi, usePlayback, useScore } from '@orphee/alphatab-react';
import { Skeleton } from '@orphee/ui/skeleton';
import { useScorePalette } from '@orphee/ui/score/palette';
import { cutLinksBefore } from '@/lib/score';

interface PassageProps {
  src: Uint8Array;
  /** 0-based. The bar in question; one bar either side comes with it. */
  bar: number;
  /** The track drawn. Every track is heard. */
  track: number;
  playing: boolean;
  onFinished(): void;
  /** Shown when alphaTab cannot draw it. */
  failed: string;
}

/** One bar of a score between its neighbours, drawn and playable. Remount for another. */
export function Passage({ src, bar, track, ...player }: PassageProps) {
  const palette = useScorePalette();
  const first = Math.max(bar - 1, 0);
  const count = bar - first + 2;
  const settings = useMemo(
    () => ({
      // No worker: see cutLinksBefore.
      core: { engine: 'svg' as const, logLevel: 'error' as const, useWorkers: false },
      display: { startBar: first + 1, barCount: count, barsPerRow: count },
      player: { enablePlayer: true, soundFont: '/soundfont/sonivox.sf2' },
    }),
    [first, count],
  );
  const tracks = useMemo(() => [track], [track]);

  return (
    <AlphaTab.Root
      src={src}
      tracks={tracks}
      settings={settings}
      palette={palette}
      // onScoreLoaded is subscribed after the load has already drawn the score.
      onApiReady={(api) => api?.scoreLoaded.on((score) => cutLinksBefore(score, track, first))}
    >
      <PassagePlayer first={first} last={bar + 1} {...player} />
    </AlphaTab.Root>
  );
}

function PassagePlayer({
  first,
  last,
  playing,
  onFinished,
  failed,
}: Pick<PassageProps, 'playing' | 'onFinished' | 'failed'> & { first: number; last: number }) {
  const { api } = useAlphaTabApi();
  const { score } = useScore();
  const { isReadyForPlayback, play, stop } = usePlayback();
  const finished = useRef(onFinished);
  finished.current = onFinished;

  useEffect(() => {
    if (!api || !score || !isReadyForPlayback || !playing) return;
    const end = score.masterBars[Math.min(last, score.masterBars.length - 1)];
    api.playbackRange = {
      startTick: score.masterBars[first].start,
      endTick: end.start + end.calculateDuration(),
    };
    const onEnd = () => finished.current();
    api.playerFinished.on(onEnd);
    play();
    return () => {
      api.playerFinished.off(onEnd);
      stop();
    };
  }, [api, score, isReadyForPlayback, playing, first, last, play, stop]);

  return (
    <AlphaTab.Stage
      className="min-h-0 flex-1 overflow-auto bg-background"
      cursorClassNames={{
        bar: 'bg-brand-dim',
        beat: 'bg-brand',
        selection: 'bg-transparent',
        highlightColor: 'var(--color-accent-2)',
      }}
      loading={<Skeleton className="m-4 h-24" />}
      failed={() => <p className="p-8 text-center text-sm text-muted-foreground">{failed}</p>}
    />
  );
}
