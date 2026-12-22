import { afterEach, describe, expect, it } from 'vitest';
import { cleanup, render, screen } from '@testing-library/react';
import { DIFF_SYMBOL, DiffBadge } from './diff-badge';
import { Logotype } from './logotype';
import { TrackChip } from './track';

afterEach(cleanup);

describe('DiffBadge', () => {
  it('prints the symbol beside the colour, so the state never rests on hue alone', () => {
    render(<DiffBadge kind="removed">3 bars</DiffBadge>);
    const badge = screen.getByText('3 bars');
    expect(badge.textContent).toBe(`${DIFF_SYMBOL.removed}3 bars`);
    expect(badge.className).toContain('text-diff-removed');
  });

  it('uses a real minus sign for removals', () => {
    expect(DIFF_SYMBOL.removed).toBe('\u2212');
  });
});

describe('TrackChip', () => {
  it('sets the track colour on the chip and always shows the name', () => {
    render(<TrackChip instrument="drums" name="Kit" />);
    const chip = screen.getByText('Kit').closest('[data-slot="track-chip"]');
    expect(chip?.className).toContain('track-drums');
  });
});

describe('Logotype', () => {
  it('reads as the word gpt', () => {
    render(<Logotype />);
    expect(screen.getByText('t').parentElement?.textContent).toBe('gpt');
  });
});
