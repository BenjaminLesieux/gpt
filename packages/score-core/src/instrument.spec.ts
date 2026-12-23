import { describe, expect, it } from "vitest";
import { makeTrack } from "./__fixtures__/buildScore";
import { INSTRUMENTS, instrumentFromProgram, instrumentOf } from "./instrument";

const track = (name: string, program: number, options: { percussion?: boolean; channel?: number } = {}) =>
  makeTrack(name, [], {
    percussion: options.percussion,
    playbackInfo: { program, primaryChannel: options.channel ?? 0 },
  });

describe("instrumentFromProgram", () => {
  it.each([
    [0, "keys"], // acoustic grand
    [19, "keys"], // church organ
    [22, "other"], // harmonica
    [25, "guitar"], // steel acoustic
    [30, "guitar"], // distortion
    [33, "bass"], // finger bass
    [40, "strings"], // violin
    [48, "strings"], // string ensemble
    [47, "other"], // timpani
    [53, "vocals"], // voice oohs
    [56, "other"], // trumpet
    [117, "drums"], // melodic tom
    [-1, "other"], // no program at all
  ] as const)("program %i is %s", (program, expected) => {
    expect(instrumentFromProgram(program)).toBe(expected);
  });
});

describe("instrumentOf", () => {
  it("reads a percussion staff as drums, whatever the program", () => {
    expect(instrumentOf(track("Kit", 0, { percussion: true }))).toBe("drums");
  });

  it("reads the General MIDI drum channel as drums", () => {
    expect(instrumentOf(track("Perc", 0, { channel: 9 }))).toBe("drums");
  });

  it("trusts a vocal name over the program it is played back with", () => {
    expect(instrumentOf(track("Lead Vocals", 73))).toBe("vocals");
    expect(instrumentOf(track("Vox", 0))).toBe("vocals");
    expect(instrumentOf(track("Voix", 0))).toBe("vocals");
  });

  it("does not mistake a word containing 'vox' for a voice", () => {
    expect(instrumentOf(track("Voxel Synth", 81))).toBe("other");
  });

  it("falls back to the program for everything else", () => {
    expect(instrumentOf(track("Rhythm Guitar", 29))).toBe("guitar");
    expect(instrumentOf(track("Bass", 34))).toBe("bass");
  });

  it("only ever answers one of the seven design-system families", () => {
    for (let program = 0; program < 128; program++) {
      expect(INSTRUMENTS).toContain(instrumentFromProgram(program));
    }
  });
});
