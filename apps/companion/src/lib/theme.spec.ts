import { act, renderHook } from '@testing-library/react';
import { resolveTheme, THEME_STORAGE_KEY, useTheme } from './theme';

function mockSystem(light: boolean) {
  const listeners = new Set<() => void>();
  const query = {
    get matches() {
      return light;
    },
    addEventListener: (_: string, fn: () => void) => listeners.add(fn),
    removeEventListener: (_: string, fn: () => void) => listeners.delete(fn),
  };
  vi.stubGlobal('matchMedia', () => query);
  return {
    change(next: boolean) {
      light = next;
      listeners.forEach((fn) => fn());
    },
  };
}

afterEach(() => {
  localStorage.clear();
  vi.unstubAllGlobals();
  delete document.documentElement.dataset.theme;
});

describe('resolveTheme', () => {
  it('follows the OS only while the preference is system', () => {
    expect(resolveTheme('system', 'light')).toBe('light');
    expect(resolveTheme('dark', 'light')).toBe('dark');
    expect(resolveTheme('light', 'dark')).toBe('light');
  });
});

describe('useTheme', () => {
  it('follows the OS by default, and keeps following it', () => {
    const system = mockSystem(true);
    const { result } = renderHook(() => useTheme());
    expect(result.current.preference).toBe('system');
    expect(document.documentElement.dataset.theme).toBe('light');

    act(() => system.change(false));
    expect(document.documentElement.dataset.theme).toBe('dark');
  });

  it('pins a manual choice, persists it and ignores the OS', () => {
    const system = mockSystem(false);
    const { result } = renderHook(() => useTheme());

    act(() => result.current.setPreference('light'));
    expect(localStorage.getItem(THEME_STORAGE_KEY)).toBe('light');
    expect(document.documentElement.dataset.theme).toBe('light');

    act(() => system.change(false));
    expect(document.documentElement.dataset.theme).toBe('light');

    act(() => result.current.setPreference('system'));
    expect(localStorage.getItem(THEME_STORAGE_KEY)).toBeNull();
    expect(document.documentElement.dataset.theme).toBe('dark');
  });

  it('picks up a choice made in the other window', () => {
    mockSystem(false);
    const { result } = renderHook(() => useTheme());

    act(() => {
      localStorage.setItem(THEME_STORAGE_KEY, 'light');
      window.dispatchEvent(new StorageEvent('storage', { key: THEME_STORAGE_KEY }));
    });
    expect(result.current.theme).toBe('light');
  });
});
