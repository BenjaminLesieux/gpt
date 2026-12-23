import type { Track } from "./types/score";

/**
 * The instrument families the design system gives a colour to. Each one is a
 * `track-<instrument>` class and a `--color-track-<instrument>` token.
 */
export const INSTRUMENTS = ["guitar", "bass", "drums", "vocals", "keys", "strings", "other"] as const;
export type Instrument = (typeof INSTRUMENTS)[number];

/**
 * General MIDI program ranges (0-based, as AlphaTab stores them) and the
 * family each one belongs to. Anything not listed is `other`: brass, reeds,
 * pipes, synth leads and pads, ethnic and sound effects.
 */
const PROGRAM_RANGES: ReadonlyArray<readonly [from: number, to: number, Instrument]> = [
  [0, 7, "keys"], // pianos
  [16, 21, "keys"], // organs and accordion (22 is harmonica)
  [23, 23, "keys"], // tango accordion
  [24, 31, "guitar"],
  [32, 39, "bass"],
  [40, 46, "strings"], // violin … harp (47 is timpani)
  [48, 51, "strings"], // string ensembles
  [52, 54, "vocals"], // choir aahs, voice oohs, synth voice
  [115, 118, "drums"], // woodblock, taiko, melodic tom, synth drum
];

/**
 * A name that says "voice" outranks the program: Guitar Pro vocal lines are
 * often written on a piano or flute sound so they can be heard back.
 */
const VOCAL_NAME = /\b(vocals?|vox|voice|voix|chant|singer|lyrics?|lead\s*vox)\b/i;

/** Channel 10 (index 9) is the General MIDI drum channel. */
const GM_DRUM_CHANNEL = 9;

export function instrumentFromProgram(program: number): Instrument {
  for (const [from, to, instrument] of PROGRAM_RANGES) {
    if (program >= from && program <= to) return instrument;
  }
  return "other";
}

/**
 * Which instrument family a Guitar Pro track belongs to, for its colour.
 *
 * In order: a percussion staff or the drum channel is drums; a name that says
 * voice is vocals; otherwise the General MIDI program decides.
 */
export function instrumentOf(track: Track): Instrument {
  const playback = track.playbackInfo;
  if (
    track.staves.some((staff) => staff.isPercussion) ||
    playback?.primaryChannel === GM_DRUM_CHANNEL
  ) {
    return "drums";
  }
  if (VOCAL_NAME.test(track.name) || VOCAL_NAME.test(track.shortName ?? "")) return "vocals";
  return instrumentFromProgram(playback?.program ?? -1);
}
