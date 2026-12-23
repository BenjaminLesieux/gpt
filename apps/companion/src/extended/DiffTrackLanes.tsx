import { useTranslation } from 'react-i18next';
import type { Instrument, LaneCell } from '@orphee/score-core';
import { DiffLanes, type DiffLane } from '@orphee/ui/score/diff-lanes';

export interface DiffTrackLane {
  name: string;
  instrument: Instrument;
  /** The track's verdict on each measure, aligned across tracks. */
  cells: (LaneCell | null)[];
  /** Bars this track gained, lost, or had rewritten. */
  changes: number;
}

interface DiffTrackLanesProps {
  tracks: DiffTrackLane[];
  /** The whole score's lane — the "All tracks" row. */
  score: { cells: (LaneCell | null)[]; changes: number };
  /** `null` is All: every instrument rendered, every change highlighted. */
  value: number | null;
  onChange(value: number | null): void;
  className?: string;
}

/**
 * Where the edit landed, track by track and bar by bar, and the picker for
 * the panes below: a lane's label narrows them to that instrument. With one
 * instrument there is nothing to pick, so its lane stands alone.
 */
export function DiffTrackLanes({
  tracks,
  score,
  value,
  onChange,
  className,
}: DiffTrackLanesProps) {
  const { t } = useTranslation();
  const describe = (name: string, changes: number) =>
    changes > 0
      ? `${name} — ${t('extended.stage.trackChanges', { count: changes })}`
      : `${name} — ${t('extended.stage.trackUnchanged')}`;

  const single = tracks.length <= 1;
  const lanes: DiffLane[] = single
    ? tracks.map((track) => ({
        ...track,
        cells: score.cells,
        description: describe(track.name, score.changes),
      }))
    : [
        {
          name: t('extended.stage.allTracks'),
          cells: score.cells,
          description: describe(t('extended.stage.allTracks'), score.changes),
        },
        ...tracks.map((track) => ({
          ...track,
          description: describe(track.name, track.changes),
        })),
      ];
  const selected = single || value === null ? 0 : value + 1;

  return (
    <DiffLanes
      lanes={lanes}
      value={selected}
      onChange={(index) => {
        if (single || index === selected) return;
        onChange(index === 0 ? null : index - 1);
      }}
      labels={{
        lanes: t('extended.stage.tracks'),
        legend: {
          added: t('extended.stage.legend.added'),
          removed: t('extended.stage.legend.removed'),
          changed: t('extended.stage.legend.changed'),
        },
      }}
      className={className}
    />
  );
}
