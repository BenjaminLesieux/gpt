import { useCallback, useEffect, useRef, useState } from 'react';
import type { Choices, Decision, Side } from '@orphee/score-core';
import { conflictSides, saveChoices, type ConflictSides } from '@/lib/ipc';
import { readDecisions, type MergeBytes } from '@/lib/score';
import { loadBlob } from './useVersionBytes';

export interface Conflicts {
  fileId: string;
  sides: ConflictSides;
  bytes: MergeBytes;
  /** `null` when the two versions cannot be combined here. */
  decisions: Decision[] | null;
  choices: Choices;
}

/**
 * What stands between this branch and the song. `null` when nothing does.
 *
 * `versions` and `sync` are only read as a sign that something moved.
 */
export function useConflicts(
  fileId: string | null,
  versions: unknown,
  sync: unknown,
  onError: (message: string) => void,
) {
  const [conflicts, setConflicts] = useState<Conflicts | null>(null);
  const current = useRef(conflicts);
  current.current = conflicts;
  const report = useRef(onError);
  report.current = onError;

  useEffect(() => {
    if (!fileId) {
      setConflicts(null);
      return;
    }
    let cancelled = false;

    async function read(id: string): Promise<Conflicts | null> {
      const sides = await conflictSides(id);
      if (!sides) return null;
      const known = current.current;
      if (
        known?.fileId === id &&
        known.sides.song.id === sides.song.id &&
        known.sides.branch.id === sides.branch.id
      ) {
        return known;
      }
      const [base, song, branch] = await Promise.all(
        [sides.base, sides.song.id, sides.branch.id].map((rev) => loadBlob(id, rev)),
      );
      const bytes = { base, song, branch };
      const decisions = readDecisions(bytes);
      if (decisions?.length === 0) return null;
      return { fileId: id, sides, bytes, decisions, choices: sides.choices };
    }

    read(fileId).then(
      (next) => !cancelled && setConflicts(next),
      (cause) => {
        if (cancelled) return;
        setConflicts(null);
        report.current(String(cause));
      },
    );
    return () => {
      cancelled = true;
    };
  }, [fileId, versions, sync]);

  const choose = useCallback((key: string, side: Side) => {
    const known = current.current;
    if (!known) return;
    const choices = { ...known.choices, [key]: side };
    setConflicts({ ...known, choices });
    saveChoices(known.fileId, known.sides.song.id, known.sides.branch.id, choices).catch((cause) =>
      report.current(String(cause)),
    );
  }, []);

  return { conflicts: conflicts?.fileId === fileId ? conflicts : null, choose };
}
