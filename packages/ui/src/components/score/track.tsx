import type { Instrument } from '@orphee/score-core';

/**
 * The class that sets `--track` (and with it the `bg-track`/`text-track`
 * utilities) for an instrument. Put it on the row, lane or chip that also
 * carries the track's name: a track colour never stands alone.
 */
export function trackClass(instrument: Instrument): string {
  return `track-${instrument}`;
}
