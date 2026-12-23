import { exporter, importer, type model } from '@coderline/alphatab';
import {
  applyDecisions,
  canCombine,
  decisionsOf,
  mergeScores,
  type Choices,
  type Decision,
  type Score,
} from '@orphee/score-core';

type Beat = model.Beat;

/**
 * Parse `.gp` bytes into an alphaTab score — the input for `diffScores`.
 *
 * AlphaTab calls `.subarray()` on what it is given, so the buffer has to be a
 * true zero-offset `Uint8Array`; the IPC layer hands back views over a larger
 * ArrayBuffer, and the copy is what makes them safe.
 */
export function parseScore(bytes: Uint8Array): Score {
  return importer.ScoreLoader.loadScoreFromBytes(new Uint8Array(bytes));
}

export interface MergeBytes {
  base: Uint8Array;
  song: Uint8Array;
  branch: Uint8Array;
}

/** What has to be chosen, or `null` where the two cannot be combined here. */
export function readDecisions(bytes: MergeBytes): Decision[] | null {
  const [base, song, branch] = [bytes.base, bytes.song, bytes.branch].map(parseScore);
  const decisions = decisionsOf(mergeScores(base, song, branch));
  return decisions.length > 0 && !canCombine(base, song, branch) ? null : decisions;
}

/** The merged score as a `.gp`. Throws rather than return one that won't open. */
export function combine(bytes: MergeBytes, choices: Choices): Uint8Array {
  const [base, song, branch] = [bytes.base, bytes.song, bytes.branch].map(parseScore);
  const bars = Math.max(song.masterBars.length, branch.masterBars.length);
  applyDecisions(song, branch, mergeScores(base, song, branch), choices);

  const merged = new exporter.Gp7Exporter().export(song, null);
  if (parseScore(merged).masterBars.length !== bars) {
    throw new Error('The combined score did not read back whole.');
  }
  return merged;
}

/**
 * Forget the ties and slurs that reach a track's bar `first` from earlier ones.
 *
 * alphaTab (1.8.2) throws while drawing a part of a score when one ends inside
 * it and starts before it. Its render worker rebuilds the links, so this holds
 * only with `core.useWorkers` off.
 */
export function cutLinksBefore(score: Score, track: number, first: number) {
  const before = (from: { beat: Beat } | null) => !!from && from.beat.voice.bar.index < first;

  for (const staff of score.tracks[track].staves) {
    for (const bar of staff.bars.slice(first)) {
      for (const beat of bar.voices.flatMap((voice) => voice.beats)) {
        if (beat.effectSlurOrigin && before({ beat: beat.effectSlurOrigin })) {
          beat.effectSlurOrigin = null;
        }
        for (const note of beat.notes) {
          if (before(note.effectSlurOrigin)) note.effectSlurOrigin = null;
          if (before(note.slurOrigin)) {
            note.slurOrigin = null;
            note.isSlurDestination = false;
          }
          if (before(note.tieOrigin)) {
            note.tieOrigin = null;
            note.isTieDestination = false;
          }
        }
      }
    }
  }
}
