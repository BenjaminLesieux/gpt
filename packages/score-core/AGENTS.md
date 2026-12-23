# @orphee/score-core

## Purpose

The score-aware half of Orphée, with no UI and no runtime of its own:

- **Diff engine** — what changed between two scores, aligned by content and
  attributed per track.
- **Merge engine** — three-way merge at note level, reporting conflicts rather
  than guessing at them.
- **Layout helpers** — `alignedSystems` and `barContent`, for a consumer
  drawing two scores side by side.

**One runtime dependency: `@coderline/alphatab`.** The types here are AlphaTab's
own model classes (`model.Score`, `model.Bar`, …) rather than a canonical tree
of our own — the comment at the top of `types/score.ts` says why they are
aliased the way they are.

**AlphaTab's importer runs under Node with no DOM.** `vite.config.mts` sets
`environment: 'node'` and `diff.integration.spec.ts` parses a real four-track
`.gp` through `importer.ScoreLoader.loadScoreFromBytes` on every test run. Its
*renderer* is a different matter and does need a DOM; nothing here reaches it,
and nothing should start.

## Who uses it

- `apps/companion` — `diffScores`, behind the extended window's diff view, and
  the merge, behind its resolve view.
- `packages/alphatab-react` — `alignedSystems`, `changedBars`, `changedContent`
  in `<TabDiff>`.
- `apps/hub` — `diffScores` for what a branch changes, and the merge that lands
  it ([ADR 0008](../../docs/adr/0008-the-hub-parses-scores-and-merges-them.md)).

## Merging

`apps/hub` lands a branch with `mergeScores` and `applyMerge` when nothing
conflicts. When something does, `apps/companion` resolves it: `decisionsOf`
turns a merge result into the choices a person makes, `canCombine` says whether
the merge can be written back whole, and `applyDecisions` writes it with those
choices. See
[ADR 0016](../../docs/adr/0016-a-resolved-conflict-is-a-merge-commit-on-the-branch.md).

`applyMerge` moves bars between two separately loaded scores, and alphaTab
restarts its ids on every load while the exporter files bars, voices, beats and
notes by id. That is why it renumbers everything at the end: without it, two
bars can share an id and one silently overwrites the other in the `.gp`.

## Dormant, and why

`barsForTrack` has no consumer today, and `types/commit.ts` (`Commit`, `Branch`,
`RepoStatus`) is orphaned. Both belonged to the CLI deleted in
`9a6c7b5 refactor: delete the CLI`.

## Public API

```typescript
// AlphaTab model aliases
import type { Score, Track, Staff, Bar, Voice, Beat, Note, MasterBar } from "@orphee/score-core";

// Diff
import { diffScores, barsForTrack, changedBars, changeCounts } from "@orphee/score-core";
import type { ScoreDiff, MeasureDiff, BarDiff, TrackPairing } from "@orphee/score-core";

// Merge
import { mergeScores, applyMerge } from "@orphee/score-core";
import type { MergeResult, MergeCell, ConflictLocation } from "@orphee/score-core";

// Side-by-side layout
import { alignedSystems, barContent, changedContent, DEFAULT_BARS_PER_ROW } from "@orphee/score-core";

// Resolving conflicts (decisions and choices are serializable)
import { decisionsOf, undecided, canCombine, applyDecisions } from "@orphee/score-core";
import type { Decision, Choices, Side } from "@orphee/score-core";
```

## Source layout

```
src/
  types/
    score.ts      — AlphaTab model aliases
    diff.ts       — ScoreDiff, MeasureDiff, BarDiff, TrackPairing
    merge.ts      — MergeResult and its cell/conflict types
    conflicts.ts  — Decision, Choices, Side
    commit.ts     — Commit, Branch, RepoStatus (orphaned, see above)
  align.ts        — LCS over bar fingerprints
  compare.ts      — field-level comparison
  fingerprint.ts  — the bar fingerprint allowlist
  diff.ts         — score-level alignment, per-track projection
  merge.ts        — three-way merge
  applyMerge.ts   — writes a MergeResult back onto a score
  resolve.ts      — a conflicting merge as choices, and writing them back
  barContent.ts   — what changed inside a bar, for marking
  systems.ts      — row breaks shared by both panes
  index.ts        — public re-exports
```

## Key invariants

1. **Diff never mutates its inputs.** Both `base` and `head` are treated as
   immutable; `diff.integration.spec.ts` reparses its fixture on every call to
   keep that honest.
2. **Measures are aligned by content, not by index.** `diffScores` runs an LCS
   over bar fingerprints, so inserting a measure reports one added bar instead
   of marking every later measure changed. Consequently a `BarDiff` carries
   **two** positions — `baseIndex` and `headIndex` — which diverge after any
   structural edit; anything rendering base and head side by side must address
   each pane with its own index. `masterBarIndex` is the display number only.
   Tracks are paired on identity (name + instrument + tuning) first, falling
   back to position.
3. **Alignment is score-level; attribution is per track.**
   [ADR 0002](../../docs/adr/0002-alignment-is-score-level-attribution-is-per-track.md).
4. **The diff reports facts; intent is derived.**
   [ADR 0004](../../docs/adr/0004-the-diff-reports-facts-intent-is-derived.md).
5. **The fingerprint is an allowlist with a drift test.** Adding a field to the
   model does not silently change what counts as a changed bar.
   [ADR 0003](../../docs/adr/0003-fingerprint-is-an-allowlist-with-a-drift-test.md).
6. **`ScoreDiff.summary` is read by a musician.** Keep it free of jargon.

## Adding new logic

- New types → `src/types/`
- New algorithms → top-level `src/*.ts`
- Re-export through `src/index.ts`
- Never import from `apps/` — this package must remain a clean dependency leaf
- Never import AlphaTab's renderer; only `importer` and `model`

## Testing

```bash
pnpm nx build @orphee/score-core
pnpm nx test @orphee/score-core
```

All logic here must be unit-tested. Tests live in `src/**/*.spec.ts`.
Every exported function wants the happy path, the edges (empty, single
element) and the boundaries.

Test naming: **`should <action> when <condition>`**, Given / When / Then inside.

The alignment in `diff.ts` and the merge in `merge.ts` are the critical pair —
a regression in either breaks everything downstream of it.
