# A resolved conflict is a merge commit on the branch, made by the companion

[ADR 0008](0008-the-hub-parses-scores-and-merges-them.md) lets the hub merge
what is clean and stop at what is not. The decision is made in the companion,
because that is where both versions can be heard. This is what the companion
does with the answer.

## The decision

- **The companion redoes the merge itself**, with `mergeScores`, from the refs
  it last fetched. The hub's answer to a refused landing says that there is
  something to decide; it is not the list being decided.
- **One bar of one track is one choice**: the song's bar or the branch's, whole
  ([ADR 0009](0009-a-measure-is-the-unit-of-merge.md)). A bar's signature or
  repeats is one choice for every track. Title, artist, album and tempo are one
  choice each.
- **The result is committed to the branch with two parents**, the branch's tip
  first and main second. Main is then an ancestor of the branch, so landing it
  is a fast-forward and the hub has nothing left to merge. With one parent the
  merge base would not move and the hub would report the same bars again.
- **It does not land.** Landing stays a press of its own, with ask-first intact.
- **Choices are kept beside the score's repository**, tagged with the two
  versions they were made between. If either moves they are dropped: a choice
  between two bars says nothing about a third.
- **The file on disk follows the rule a pull follows**: snapshot what is there,
  then replace it.

This lifts "no merge in v1" for landing a branch. A branch that diverged from
its own remote is still reported and not resolved.

## What it refuses

`mergeScores` still pairs tracks and bars by position, and `applyMerge` copies
the first stave only. Where that would lose music, the companion says it cannot
combine the two and writes nothing, and the hub refuses the landing with the
same check (`canCombine`): a track added or a second stave changed on the
branch, and tracks removed or moved or bars removed on either side. The merge is
written into the song, so a track the song added last, or a second stave only
the song changed, is kept and not refused. The rewrite in
`docs/measure-level-merge.md` is what removes these refusals.

A bar inserted on one side is not refused, but every later bar the other side
also changed is asked about against its shifted neighbour. Same rewrite.
