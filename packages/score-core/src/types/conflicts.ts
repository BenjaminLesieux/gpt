export type Side = "ours" | "theirs";

/** One thing somebody has to choose, and the smallest: a whole bar of one track. */
export type Decision =
  /** Both sides rewrote the same bar of the same track. */
  | { key: string; kind: "bar"; bar: number; track: number; trackName: string }
  /** Both sides changed a bar's signature, repeats or feel, for every track. */
  | { key: string; kind: "masterBar"; bar: number; fields: string[] }
  | {
      key: string;
      kind: "meta";
      field: "title" | "artist" | "album" | "tempo";
      ours: string | number;
      theirs: string | number;
    };

/** Keyed by `Decision.key`. */
export type Choices = Record<string, Side>;
