import { useMemo, useState } from 'react';
import { useTranslation } from 'react-i18next';
import { TabDiff } from '@orphee/alphatab-react';
import { useScorePalette } from '@orphee/ui/score/palette';
import { changeCounts, instrumentOf, measureLane } from '@orphee/score-core';
import { DiffBadge } from '@orphee/ui/score/diff-badge';
import type { Version } from '@/lib/ipc';
import { StageMessage, StageSpinner } from './ScoreStage';
import { DiffTrackLanes } from './DiffTrackLanes';
import { useVersionDiff } from './useVersionBytes';

// Colours come from the theme, through `palette`, not from settings.
const SETTINGS = {
  core: { engine: 'svg' as const, logLevel: 'error' as const },
  // Two rendered scores side by side, and nothing to play: the synth would
  // only cost startup time here.
  player: { enablePlayer: false },
};

interface DiffStageProps {
  fileId: string;
  base: Version;
  head: Version;
}

/** Two versions of the same file, bar-for-bar. */
export function DiffStage({ fileId, base, head }: DiffStageProps) {
  const { t } = useTranslation();
  const { diff, baseBytes, headBytes, loading, error } = useVersionDiff(fileId, base.id, head.id);
  // null is "All tracks": the stage opens on the whole score and narrows to one
  // instrument only when asked.
  const [track, setTrack] = useState<number | null>(null);
  const palette = useScorePalette();

  // Every track carries its lane and its tally so the lanes can say where the
  // edit landed before you switch to it. A track's instrument is read from the
  // side that has it, head first.
  const tracks = useMemo(
    () =>
      diff?.tracks.map((entry) => {
        const source =
          entry.headTrack !== null
            ? diff.head.tracks[entry.headTrack]
            : entry.baseTrack !== null
              ? diff.base.tracks[entry.baseTrack]
              : undefined;
        return {
          name: entry.trackName,
          instrument: source ? instrumentOf(source) : ('other' as const),
          cells: measureLane(diff, entry.trackIndex),
          changes: changeCounts(diff, entry.trackIndex).total,
        };
      }) ?? [],
    [diff],
  );
  const scoreLane = useMemo(() => (diff ? measureLane(diff, null) : []), [diff]);
  // score-core's own summary is a fixed English sentence across all tracks; the
  // toolbar breaks down only what the selected tab shows.
  const counts = useMemo(
    () => (diff ? changeCounts(diff, track) : { changed: 0, added: 0, removed: 0, total: 0 }),
    [diff, track],
  );
  const scoreCounts = useMemo(
    () => (diff ? changeCounts(diff, null) : { changed: 0, added: 0, removed: 0, total: 0 }),
    [diff],
  );

  if (loading) return <StageSpinner label={t('extended.stage.computingDiff')} />;
  if (error) return <StageMessage message={error} />;
  if (!diff || !baseBytes || !headBytes) {
    return <StageMessage message={t('extended.stage.noDiff')} />;
  }

  const isIdentical = counts.total === 0;

  return (
    <>
      <div className="flex h-10 shrink-0 items-center gap-2 border-b border-border px-4">
        {isIdentical ? (
          <DiffBadge kind="equal">
            {t(track === null ? 'extended.stage.identicalScore' : 'extended.stage.identical')}
          </DiffBadge>
        ) : (
          <>
            {counts.changed > 0 && (
              <DiffBadge kind="changed">{t('extended.stage.changedBars', { count: counts.changed })}</DiffBadge>
            )}
            {counts.added > 0 && (
              <DiffBadge kind="added">{t('extended.stage.addedBars', { count: counts.added })}</DiffBadge>
            )}
            {counts.removed > 0 && (
              <DiffBadge kind="removed">{t('extended.stage.removedBars', { count: counts.removed })}</DiffBadge>
            )}
          </>
        )}
      </div>

      <DiffTrackLanes
        tracks={tracks}
        score={{ cells: scoreLane, changes: scoreCounts.total }}
        value={track}
        onChange={setTrack}
        className="max-h-64 shrink-0 border-b border-border bg-card px-4 py-3"
      />

      <TabDiff
        base={baseBytes}
        head={headBytes}
        diff={diff}
        trackIndex={track}
        settings={SETTINGS}
        palette={palette}
        baseLabel={versionLabel(base, t('extended.timeline.autoSnapshot'))}
        headLabel={versionLabel(head, t('extended.timeline.autoSnapshot'))}
        style={{ flex: 1, minHeight: 0 }}
      />
    </>
  );
}

function versionLabel(version: Version, snapshotLabel: string): string {
  return version.kind === 'named' ? version.message : snapshotLabel;
}
