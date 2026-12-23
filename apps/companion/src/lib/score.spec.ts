import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { rendering, Settings } from '@coderline/alphatab';
import type { Score } from '@orphee/score-core';
import { describe, expect, it } from 'vitest';
import { cutLinksBefore, parseScore } from './score';

const SAMPLE = readFileSync(
  join(import.meta.dirname, '../../../../packages/score-core/src/__fixtures__/sample.gp'),
);

/** Whether alphaTab can draw the three bars of a track that start at `first`. */
function draws(score: Score, track: number, first: number): boolean {
  const settings = new Settings();
  settings.core.engine = 'svg';
  settings.display.startBar = first + 1;
  settings.display.barCount = 3;
  const renderer = new rendering.ScoreRenderer(settings);
  renderer.width = 900;
  let failed = false;
  renderer.error.on(() => (failed = true));
  try {
    renderer.renderScore(score, [track]);
  } catch {
    failed = true;
  }
  return !failed;
}

describe('cutLinksBefore', () => {
  it('lets alphaTab draw a passage that a tie or slur enters from before', () => {
    const whole = parseScore(SAMPLE);
    const broken = whole.masterBars
      .slice(0, 24)
      .map(({ index }) => index)
      .filter((first) => !draws(whole, 0, first));

    // Once this is empty, alphaTab has fixed it and the cut can go.
    expect(broken).not.toEqual([]);

    for (const first of broken) {
      const score = parseScore(SAMPLE);
      cutLinksBefore(score, 0, first);
      expect(draws(score, 0, first), `from bar ${first + 1}`).toBe(true);
    }
  });
});
