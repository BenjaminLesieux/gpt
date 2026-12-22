import * as alphaTab from "@coderline/alphatab";

/** The notation colours a palette can set, from alphaTab's RenderingResources. */
export type ResourceColor =
  | "mainGlyphColor"
  | "secondaryGlyphColor"
  | "scoreInfoColor"
  | "barSeparatorColor"
  | "staffLineColor"
  | "barNumberColor";

/**
 * Colours for a rendered score, as CSS colour strings alphaTab can parse
 * (hex, `rgb()`, `rgba()`). Unlike `settings`, a palette is live: pass a new
 * one and the score re-renders in it, which is how a theme change reaches the
 * notation. Memoize it — every new object is a re-render.
 */
export interface ScorePalette {
  resources?: Partial<Record<ResourceColor, string>>;
  /**
   * The colour of a track's name, its bracket and its tuning, or `undefined`
   * for the default. The name is always drawn, so the colour is never alone.
   */
  track?: (track: alphaTab.model.Track) => string | undefined;
}

/** Read when used rather than at import, so a test can mock alphaTab without `model`. */
const trackParts = () => [
  alphaTab.model.TrackSubElement.TrackName,
  alphaTab.model.TrackSubElement.BracesAndBrackets,
  alphaTab.model.TrackSubElement.StringTuning,
];

/** Sets the palette's notation colours on the api. Call `updateSettings` after. */
export function applyResources(api: alphaTab.AlphaTabApi, palette: ScorePalette | undefined) {
  if (!palette?.resources) return;
  const resources = api.settings.display.resources;
  for (const [key, value] of Object.entries(palette.resources)) {
    const color = value ? alphaTab.model.Color.fromJson(value) : null;
    if (color) resources[key as ResourceColor] = color;
  }
}

/** Colours each track's name, bracket and tuning; takes effect on the next render. */
export function applyTrackColors(score: alphaTab.model.Score, palette: ScorePalette | undefined) {
  const tracks = score.tracks ?? [];
  if (!palette?.track && !tracks.some((track) => track.style)) return;
  for (const track of tracks) {
    const value = palette?.track?.(track);
    const color = value ? alphaTab.model.Color.fromJson(value) : null;
    if (color) {
      track.style ??= new alphaTab.model.TrackStyle();
      for (const part of trackParts()) track.style.colors.set(part, color);
    } else if (track.style) {
      for (const part of trackParts()) track.style.colors.delete(part);
    }
  }
}
