import { describe, expect, it } from 'vitest';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { exporter, importer } from '@coderline/alphatab';
import { barFingerprint } from './fingerprint';
import { applyMerge } from './applyMerge';
import { mergeScores } from './merge';
import { applyDecisions, canCombine, decisionsOf, undecided } from './resolve';
import type { Score } from './types/score';
import type { Choices } from './types/conflicts';

const FIXTURE = readFileSync(join(import.meta.dirname, '__fixtures__/sample.gp'));

function parse(bytes: Uint8Array = FIXTURE): Score {
  return importer.ScoreLoader.loadScoreFromBytes(new Uint8Array(bytes));
}

/** The fixture after `edit`, through a save, as a version really arrives. */
function version(edit: (score: Score) => void = () => undefined): Uint8Array {
  const score = parse();
  edit(score);
  return new exporter.Gp7Exporter().export(score, null);
}

function setFret(score: Score, track: number, bar: number, fret: number) {
  const beats = score.tracks[track].staves[0].bars[bar].voices[0].beats;
  const note = beats.flatMap((beat) => beat.notes)[0];
  note.fret = fret;
}

function setTempo(score: Score, bpm: number) {
  score.masterBars[0].tempoAutomations[0].value = bpm;
}

const bar = (score: Score, track: number, index: number) =>
  barFingerprint(score.tracks[track].staves[0].bars[index]);

const base = version();
const song = version((score) => {
  setFret(score, 0, 2, 21);
  setFret(score, 0, 5, 21);
  setFret(score, 1, 4, 21);
  setTempo(score, 100);
  score.masterBars[8].tripletFeel = 1;
});
const branch = version((score) => {
  setFret(score, 0, 2, 22);
  setFret(score, 0, 5, 22);
  setFret(score, 0, 8, 22);
  setTempo(score, 140);
  score.masterBars[8].tripletFeel = 2;
});

function resolve(choices: Choices): Score {
  const ours = parse(song);
  const theirs = parse(branch);
  applyDecisions(ours, theirs, mergeScores(parse(base), ours, theirs), choices);
  return parse(new exporter.Gp7Exporter().export(ours, null));
}

const KEYS = ['meta:tempo', 'track:0:bar:2', 'track:0:bar:5', 'bar:8'];

describe('resolving a conflicted merge', () => {
  const decisions = decisionsOf(mergeScores(parse(base), parse(song), parse(branch)));

  it('asks once per bar and track, in score order', () => {
    expect(decisions.map(({ key }) => key)).toEqual(KEYS);
  });

  it('knows what is left to decide', () => {
    expect(undecided(decisions, { 'bar:8': 'ours' }).map(({ key }) => key)).toEqual(
      KEYS.slice(0, 3),
    );
  });

  it('writes each choice, and what needed none, into a score that reads back', () => {
    const merged = resolve({
      'meta:tempo': 'theirs',
      'track:0:bar:2': 'ours',
      'track:0:bar:5': 'theirs',
      'bar:8': 'theirs',
    });

    expect(merged.tempo).toBe(140);
    expect(bar(merged, 0, 2)).toBe(bar(parse(song), 0, 2));
    expect(bar(merged, 0, 5)).toBe(bar(parse(branch), 0, 5));
    expect(merged.masterBars[8].tripletFeel).toBe(2);
    // Nobody was asked about these: one side each.
    expect(bar(merged, 1, 4)).toBe(bar(parse(song), 1, 4));
    expect(bar(merged, 0, 8)).toBe(bar(parse(branch), 0, 8));
  });

  it('leaves the song alone where the song was kept', () => {
    const merged = resolve(Object.fromEntries(KEYS.map((key) => [key, 'ours'])));

    expect(merged.tempo).toBe(100);
    expect(bar(merged, 0, 5)).toBe(bar(parse(song), 0, 5));
    expect(merged.masterBars[8].tripletFeel).toBe(1);
  });

  it('refuses to guess at an undecided bar', () => {
    expect(() => resolve({ 'meta:tempo': 'ours' })).toThrow(/needs a choice/);
  });
});

describe('canCombine', () => {
  it('accepts edits, a rename and added bars', () => {
    expect(canCombine(parse(base), parse(song), parse(branch))).toBe(true);
    const renamed = parse();
    renamed.tracks[0].name = 'Fretless';
    expect(canCombine(parse(), renamed, parse())).toBe(true);
  });

  it.each<[string, (score: Score) => void]>([
    ['a removed track', (score) => void score.tracks.pop()],
    ['a moved track', (score) => void score.tracks.reverse()],
    ['removed bars', (score) => void score.masterBars.pop()],
  ])('refuses %s, on either side', (_, edit) => {
    const edited = parse();
    edit(edited);
    expect(canCombine(parse(), edited, parse())).toBe(false);
    expect(canCombine(parse(), parse(), edited)).toBe(false);
  });

  describe('with a track added', () => {
    const named = (name: string, at?: number) => {
      const score = parse();
      const track = parse().tracks[1];
      track.name = name;
      score.tracks.splice(at ?? score.tracks.length, 0, track);
      return score;
    };

    it('refuses it on the branch and accepts it on the song', () => {
      expect(canCombine(parse(), parse(), named('Keys'))).toBe(false);
      expect(canCombine(parse(), named('Keys'), parse())).toBe(true);
    });

    it('refuses it on the song anywhere but last', () => {
      const last = parse().tracks.at(-1)?.name ?? '';
      expect(canCombine(parse(), named('Keys', 1), parse())).toBe(false);
      expect(canCombine(parse(), named(last, parse().tracks.length - 1), parse())).toBe(false);
    });

    it('refuses it when the branch added bars, which it would not get', () => {
      const shorter = (score: Score) => {
        score.masterBars.pop();
        return score;
      };
      expect(canCombine(shorter(parse()), shorter(named('Keys')), parse())).toBe(false);
      expect(canCombine(shorter(parse()), shorter(parse()), parse())).toBe(true);
    });
  });

  it('refuses a second stave changed on the branch, not on the song', () => {
    const twoStaves = () => {
      const score = parse();
      score.tracks[0].addStaff(parse().tracks[0].staves[0]);
      return score;
    };
    const edited = twoStaves();
    edited.tracks[0].staves[1].bars[2].voices[0].beats.flatMap((beat) => beat.notes)[0].fret = 9;

    expect(canCombine(twoStaves(), twoStaves(), twoStaves())).toBe(true);
    expect(canCombine(twoStaves(), twoStaves(), edited)).toBe(false);
    expect(canCombine(twoStaves(), edited, twoStaves())).toBe(true);
  });
});

/**
 * alphaTab numbers bars, beats and notes per load and a `.gp` refers to them by
 * number, so two scores loaded apart use the same numbers for different music.
 */
describe('a merge of files whose bars are not built alike', () => {
  function merged(base: Uint8Array, song: Uint8Array, branch: Uint8Array): Score {
    const ours = parse(song);
    const theirs = parse(branch);
    applyMerge(ours, theirs, mergeScores(parse(base), ours, theirs));
    return parse(new exporter.Gp7Exporter().export(ours, null));
  }

  /** Rests out a beat: one note fewer, and every later number moves. */
  const dropNotes = (track: number, index: number) => (score: Score) => {
    score.tracks[track].staves[0].bars[index].voices[0].beats[0].notes.length = 0;
  };

  it('keeps every bar of both sides', () => {
    const song = version(dropNotes(0, 1));
    const branch = version((score) => {
      dropNotes(0, 6)(score);
      dropNotes(1, 7)(score);
      score.tracks[0].staves[0].bars[9].voices[0].beats.length = 3;
    });

    const result = merged(base, song, branch);

    // Read off the files rather than listed: emptying a beat also changes the
    // bar before it, where a slide led into that beat.
    const [was, theirs, ours] = [parse(base), parse(branch), parse(song)];
    const fromBranch: string[] = [];
    result.tracks.forEach((track, t) =>
      track.staves[0].bars.forEach((_, index) => {
        const changed = bar(theirs, t, index) !== bar(was, t, index);
        if (changed) fromBranch.push(`${t}:${index}`);
        const side = changed ? theirs : ours;
        expect(bar(result, t, index) === bar(side, t, index), `track ${t} bar ${index}`).toBe(true);
      }),
    );
    expect(fromBranch).toEqual(expect.arrayContaining(['0:6', '0:9', '1:7']));
  });

  it('takes bars the branch added at the end', () => {
    const cut = (length: number, edit?: (score: Score) => void) =>
      version((score) => {
        score.masterBars.length = length;
        score.masterBars[length - 1].nextMasterBar = null;
        for (const { staves } of score.tracks) {
          staves[0].bars.length = length;
          staves[0].bars[length - 1].nextBar = null;
        }
        edit?.(score);
      });
    const song = cut(10, (score) => setFret(score, 0, 2, 21));
    const branch = cut(12);

    const result = merged(cut(10), song, branch);

    expect(result.masterBars).toHaveLength(12);
    expect(bar(result, 0, 2)).toBe(bar(parse(song), 0, 2));
    expect(bar(result, 1, 11)).toBe(bar(parse(branch), 1, 11));
  });
});
