import { describe, expect, it } from 'vitest';
import { diffScores, measureLane } from './diff';
import type { Bar } from './types/score';
import {
  makeBar,
  makeBeat,
  makeNote,
  makeScore,
  makeTrack,
  makeVoice,
} from './__fixtures__/buildScore';

function simpleBar(fret: number): Bar {
  return makeBar([makeVoice([makeBeat([makeNote(1, fret)])])]);
}

describe('measureLane', () => {
  it('should give each track its own verdict on a measure another track changed', () => {
    // Given the bass line changed under an untouched guitar
    const base = makeScore(
      [makeTrack('Guitar', [simpleBar(5)]), makeTrack('Bass', [simpleBar(3)])],
      1,
    );
    const head = makeScore(
      [makeTrack('Guitar', [simpleBar(5)]), makeTrack('Bass', [simpleBar(4)])],
      1,
    );

    // When laned
    const diff = diffScores(base, head);

    // Then only the bass lane and the score lane say changed
    expect(measureLane(diff, 0)).toEqual([{ type: 'equal', number: 1 }]);
    expect(measureLane(diff, 1)).toEqual([{ type: 'changed', number: 1 }]);
    expect(measureLane(diff, null)).toEqual([{ type: 'changed', number: 1 }]);
  });

  it('should keep lanes aligned bar for bar, numbering in the head score', () => {
    // Given a bar added at the end
    const base = makeScore([makeTrack('Guitar', [simpleBar(5)])], 1);
    const head = makeScore(
      [makeTrack('Guitar', [simpleBar(5), simpleBar(7)])],
      2,
    );

    // When laned
    const lane = measureLane(diffScores(base, head), 0);

    // Then one cell per measure of the alignment
    expect(lane).toEqual([
      { type: 'equal', number: 1 },
      { type: 'added', number: 2 },
    ]);
  });

  it('should mark every bar of a new track added, and leave gaps where it has none', () => {
    // Given a vocal track that only head has
    const base = makeScore([makeTrack('Guitar', [simpleBar(5)])], 1);
    const head = makeScore(
      [
        makeTrack('Guitar', [simpleBar(5)]),
        makeTrack('Vocals', [simpleBar(2)]),
      ],
      1,
    );

    // When laned
    const diff = diffScores(base, head);
    const vocals = diff.tracks.findIndex(
      (track) => track.trackName === 'Vocals',
    );

    // Then the new track is added throughout
    expect(measureLane(diff, vocals)).toEqual([{ type: 'added', number: 1 }]);
  });

  it('should return nothing for a track the diff does not have', () => {
    const score = makeScore([makeTrack('Guitar', [simpleBar(5)])], 1);
    expect(measureLane(diffScores(score, score), 4)).toEqual([]);
  });
});
