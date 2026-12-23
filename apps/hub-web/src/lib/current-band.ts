import type { Band } from './api';

const KEY = 'orphee.band';

/**
 * Storage throws outright when a browser blocks it. Forgetting which band was
 * open is the whole cost, so neither side reports it.
 */
export function rememberBand(id: string): void {
  try {
    localStorage.setItem(KEY, id);
  } catch {
    // The first band is the answer next time.
  }
}

/**
 * The band last looked at, or the first. Looked up in the caller's own list,
 * so an id left by another account on this browser counts for nothing.
 */
export function pickBand(bands: Band[]): Band | undefined {
  let remembered: string | null = null;
  try {
    remembered = localStorage.getItem(KEY);
  } catch {
    // As above.
  }
  return bands.find((band) => band.id === remembered) ?? bands[0];
}
