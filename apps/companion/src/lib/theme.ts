import { useCallback, useEffect, useState } from 'react';
import { isTauri } from '@tauri-apps/api/core';
import { getCurrentWindow } from '@tauri-apps/api/window';

/** The two themes tokens.json defines: "Dark stage" and "Daylight". */
export type Theme = 'dark' | 'light';
/** What the person picked: a theme, or whatever the OS is showing. */
export type ThemePreference = Theme | 'system';

/**
 * Shared with public/theme-boot.js, which sets data-theme before the first
 * paint. Both windows load from the same origin, so they share this key and
 * the `storage` event keeps them in step.
 */
export const THEME_STORAGE_KEY = 'gitarpro.theme';

const LIGHT_QUERY = '(prefers-color-scheme: light)';

export function readPreference(): ThemePreference {
  try {
    const stored = localStorage.getItem(THEME_STORAGE_KEY);
    return stored === 'dark' || stored === 'light' ? stored : 'system';
  } catch {
    return 'system';
  }
}

function osTheme(): Theme {
  return typeof matchMedia === 'function' && matchMedia(LIGHT_QUERY).matches ? 'light' : 'dark';
}

export function resolveTheme(preference: ThemePreference, system: Theme): Theme {
  return preference === 'system' ? system : preference;
}

/**
 * Keeps <html data-theme> on the theme the person chose, following the OS
 * while they chose "system", and returns the choice with a setter.
 *
 * Under Tauri the window's own appearance is set to match, so the native title
 * bar and the webview's prefers-color-scheme agree with the page; `null` hands
 * it back to the OS. Mount it once per window.
 */
export function useTheme() {
  const [preference, setPreference] = useState<ThemePreference>(readPreference);
  const [system, setSystem] = useState<Theme>(osTheme);
  const theme = resolveTheme(preference, system);

  // The OS theme: the media query everywhere…
  useEffect(() => {
    if (typeof matchMedia !== 'function') return;
    const query = matchMedia(LIGHT_QUERY);
    const onChange = () => setSystem(query.matches ? 'light' : 'dark');
    query.addEventListener('change', onChange);
    return () => query.removeEventListener('change', onChange);
  }, []);

  // …and Tauri's event as well, which fires for the window even when the
  // webview has not re-evaluated the query.
  useEffect(() => {
    if (!isTauri()) return;
    let unlisten: (() => void) | undefined;
    let disposed = false;
    getCurrentWindow()
      .onThemeChanged(({ payload }) => setSystem(payload))
      .then((fn) => (disposed ? fn() : (unlisten = fn)))
      .catch(() => undefined);
    return () => {
      disposed = true;
      unlisten?.();
    };
  }, []);

  // Another window changed the preference.
  useEffect(() => {
    const onStorage = (event: StorageEvent) => {
      if (event.key === THEME_STORAGE_KEY) setPreference(readPreference());
    };
    window.addEventListener('storage', onStorage);
    return () => window.removeEventListener('storage', onStorage);
  }, []);

  useEffect(() => {
    document.documentElement.dataset.theme = theme;
  }, [theme]);

  useEffect(() => {
    if (!isTauri()) return;
    getCurrentWindow()
      .setTheme(preference === 'system' ? null : preference)
      .catch(() => undefined);
  }, [preference]);

  const choose = useCallback((next: ThemePreference) => {
    try {
      if (next === 'system') localStorage.removeItem(THEME_STORAGE_KEY);
      else localStorage.setItem(THEME_STORAGE_KEY, next);
    } catch {
      // Storage can be unavailable; the choice still holds for this session.
    }
    setPreference(next);
  }, []);

  return { theme, preference, setPreference: choose };
}
