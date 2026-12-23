import { useMemo, useSyncExternalStore } from 'react';
import type { ScorePalette } from '@orphee/alphatab-react';
import { instrumentOf } from '@orphee/score-core';

/**
 * The theme on <html data-theme>, as a store: alphaTab paints into SVG and
 * canvas, so it cannot follow a CSS variable the way markup does. It has to be
 * handed the resolved colours, and handed them again when the theme changes.
 */
function subscribe(onChange: () => void) {
  const observer = new MutationObserver(onChange);
  observer.observe(document.documentElement, {
    attributes: true,
    attributeFilter: ['data-theme'],
  });
  return () => observer.disconnect();
}

const readTheme = () => document.documentElement.dataset.theme ?? 'dark';

export function useDocumentTheme(): string {
  return useSyncExternalStore(subscribe, readTheme, () => 'dark');
}

/** A token's value in the theme on screen, e.g. `token('color-fg-1')`. */
function token(name: string): string {
  return getComputedStyle(document.documentElement)
    .getPropertyValue(`--${name}`)
    .trim();
}

/**
 * The design-system palette for a rendered score: notation in the text and
 * stroke tokens, and each track's name, bracket and tuning in its instrument's
 * colour. Re-made, and the score re-rendered, when the theme changes.
 */
export function useScorePalette(): ScorePalette {
  const theme = useDocumentTheme();

  return useMemo<ScorePalette>(() => {
    // Keyed on the theme so the values are read again after it switches.
    void theme;
    const trackColors = new Map<string, string>();
    return {
      resources: {
        mainGlyphColor: token('color-fg-1'),
        scoreInfoColor: token('color-fg-1'),
        secondaryGlyphColor: token('color-fg-2'),
        barNumberColor: token('color-fg-3'),
        barSeparatorColor: token('color-border-strong'),
        staffLineColor: token('color-border'),
      },
      track: (track) => {
        const instrument = instrumentOf(track);
        if (!trackColors.has(instrument)) {
          trackColors.set(instrument, token(`color-track-${instrument}`));
        }
        return trackColors.get(instrument) || undefined;
      },
    };
  }, [theme]);
}
