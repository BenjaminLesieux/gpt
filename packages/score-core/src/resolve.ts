import type { Bar, Score, Track } from "./types/score";
import type { MergeCell, MergeResult } from "./types/merge";
import type { Choices, Decision } from "./types/conflicts";
import { applyMerge } from "./applyMerge";
import { barFingerprint } from "./fingerprint";

const META = ["title", "artist", "album", "tempo"] as const;

/** Everything in a merge that needs a person, in score order. Bars are 0-based. */
export function decisionsOf(result: MergeResult): Decision[] {
  const decisions: Decision[] = [];

  for (const field of META) {
    const cell: MergeCell<string | number> = result.meta[field];
    if (cell.status === "conflict") {
      decisions.push({
        key: `meta:${field}`,
        kind: "meta",
        field,
        ours: cell.ours,
        theirs: cell.theirs,
      });
    }
  }

  const bars: Extract<Decision, { bar: number }>[] = [];
  for (const { index, fields } of result.masterBars) {
    const conflicted = Object.entries(fields)
      .filter(([, cell]) => cell.status === "conflict")
      .map(([name]) => name);
    if (conflicted.length > 0) {
      bars.push({ key: `bar:${index}`, kind: "masterBar", bar: index, fields: conflicted });
    }
  }
  for (const { trackIndex, trackName, bars: merged } of result.tracks) {
    for (const { status, masterBarIndex: bar } of merged) {
      // `status`, not `hasConflict`: a bar both sides changed in different
      // voices has no field conflict, and `applyMerge` keeps ours whole for it.
      if (status !== "conflict") continue;
      bars.push({ key: `track:${trackIndex}:bar:${bar}`, kind: "bar", bar, track: trackIndex, trackName });
    }
  }

  bars.sort((a, b) => a.bar - b.bar);
  return [...decisions, ...bars];
}

export function undecided(decisions: Decision[], choices: Choices): Decision[] {
  return decisions.filter(({ key }) => !choices[key]);
}

/**
 * Whether `applyMerge` can write `theirs` into `ours` without losing music that
 * nobody is asked about. Not symmetric: what only `ours` holds is already in
 * the score being written into, so it may have tracks and lower staves of its
 * own.
 *
 * ponytail: refuses what a positional merge gets wrong; the aligned merge in
 * docs/measure-level-merge.md handles these instead.
 */
export function canCombine(base: Score, ours: Score, theirs: Score): boolean {
  const added = ours.tracks.length > base.tracks.length;
  const lower = lowerStaves(ours);

  if (
    [ours, theirs].some((side) => side.masterBars.length < base.masterBars.length) ||
    theirs.tracks.length !== base.tracks.length ||
    ours.tracks.length < base.tracks.length ||
    reordered(base.tracks, theirs.tracks) ||
    (added ? !addedLast(base.tracks, ours.tracks) : reordered(base.tracks, ours.tracks))
  ) {
    return false;
  }

  if (lower === lowerStaves(theirs)) {
    // An added track gets none of the bars theirs adds.
    return !added || theirs.masterBars.length <= ours.masterBars.length;
  }
  return (
    lowerStaves(theirs) === lowerStaves(base) &&
    theirs.masterBars.length <= ours.masterBars.length
  );
}

/**
 * Whether every track of `base` kept its place and the new ones follow. Told by
 * name, so a rename alongside an addition is refused, and so is a new track
 * named like the last one, which could be either of the two.
 */
function addedLast(base: Track[], side: Track[]): boolean {
  const last = base.at(-1)?.name;
  return (
    base.every((track, index) => track.name === side[index].name) &&
    side.slice(base.length).every((track) => track.name !== last)
  );
}

/** A rename leaves the other names where they were; a move does not. */
function reordered(base: Track[], side: Track[]): boolean {
  const names = base.map((track) => track.name);
  const moved = side.map((track) => track.name);
  return (
    names.some((name, index) => name !== moved[index]) &&
    [...names].sort().join("\n") === [...moved].sort().join("\n")
  );
}

function lowerStaves(score: Score): string {
  return JSON.stringify(
    score.tracks.map((track) =>
      track.staves.slice(1).map((stave) => stave.bars.map((bar: Bar) => barFingerprint(bar))),
    ),
  );
}

/** `applyMerge`, then every choice that went to theirs. Writes into `ours`. */
export function applyDecisions(
  ours: Score,
  theirs: Score,
  result: MergeResult,
  choices: Choices,
): void {
  const decisions = decisionsOf(result);
  if (undecided(decisions, choices).length > 0) {
    throw new Error("Every conflict needs a choice before the merge can be applied.");
  }

  const chosen = new Set(decisions.map(({ key }) => key).filter((key) => choices[key] === "theirs"));
  const take = <T>(key: string, cell: MergeCell<T>): MergeCell<T> =>
    cell.status === "conflict" && chosen.has(key) ? { status: "resolved", value: cell.theirs } : cell;

  applyMerge(ours, theirs, {
    ...result,
    meta: {
      ...result.meta,
      title: take("meta:title", result.meta.title),
      artist: take("meta:artist", result.meta.artist),
      album: take("meta:album", result.meta.album),
      tempo: take("meta:tempo", result.meta.tempo),
    },
    masterBars: result.masterBars.map((masterBar) => ({
      ...masterBar,
      fields: Object.fromEntries(
        Object.entries(masterBar.fields).map(([name, cell]) => [
          name,
          take(`bar:${masterBar.index}`, cell as MergeCell<unknown>),
        ]),
      ) as unknown as typeof masterBar.fields,
    })),
    tracks: result.tracks.map((track) => ({
      ...track,
      bars: track.bars.map((bar) =>
        chosen.has(`track:${track.trackIndex}:bar:${bar.masterBarIndex}`)
          ? { ...bar, status: "auto-resolved" as const, resolvedFrom: "theirs" as const }
          : bar,
      ),
    })),
  });
}
