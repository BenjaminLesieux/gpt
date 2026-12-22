import { beforeAll, describe, expect, it, vi } from 'vitest';
import { render, screen } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import i18n from '@/lib/i18n';
import { DiffTrackLanes } from './DiffTrackLanes';

const tracks = [
  {
    name: 'Guitar',
    instrument: 'guitar' as const,
    cells: [
      { type: 'equal' as const, number: 1 },
      { type: 'equal' as const, number: 2 },
    ],
    changes: 0,
  },
  {
    name: 'Bass',
    instrument: 'bass' as const,
    cells: [
      { type: 'changed' as const, number: 1 },
      { type: 'added' as const, number: 2 },
    ],
    changes: 2,
  },
];
const score = { cells: tracks[1]!.cells, changes: 2 };

function renderLanes(
  props: Partial<Parameters<typeof DiffTrackLanes>[0]> = {},
) {
  return render(
    <DiffTrackLanes
      tracks={tracks}
      score={score}
      value={null}
      onChange={vi.fn()}
      {...props}
    />,
  );
}

beforeAll(() => i18n.changeLanguage('en'));

describe('DiffTrackLanes', () => {
  it('leads with All, then the instruments, each saying where the edit landed', () => {
    renderLanes();

    const labels = screen
      .getAllByRole('button')
      .map((el) => el.getAttribute('aria-label'));
    expect(labels).toEqual([
      'All tracks — 2 bars with changes',
      'Guitar — no change',
      'Bass — 2 bars with changes',
    ]);
  });

  it('puts each lane in its track colour, beside the name', () => {
    renderLanes();

    expect(screen.getByLabelText(/^Bass/).closest('.track-bass')).toBeTruthy();
    expect(screen.getByLabelText(/^Bass/).textContent).toBe('Bass');
  });

  it('prints the symbol in every changed bar, and keeps the legend', () => {
    renderLanes();

    expect(screen.getAllByText('~')).toHaveLength(3);
    expect(screen.getByText('added')).toBeTruthy();
  });

  it('narrows to a track by its index, and back to All', async () => {
    const onChange = vi.fn();
    renderLanes({ onChange });

    await userEvent.click(screen.getByLabelText(/^Bass/));
    expect(onChange).toHaveBeenCalledWith(1);

    renderLanes({ value: 1, onChange });
    await userEvent.click(screen.getAllByLabelText(/^All tracks/)[1]!);
    expect(onChange).toHaveBeenCalledWith(null);
  });

  it('keeps the selection when the active lane is clicked again', async () => {
    const onChange = vi.fn();
    renderLanes({ onChange });

    await userEvent.click(screen.getByLabelText(/^All tracks/));

    expect(onChange).not.toHaveBeenCalled();
  });

  it('shows a single instrument as its own lane, with nothing to pick', async () => {
    const onChange = vi.fn();
    renderLanes({ tracks: [tracks[1]!], onChange });

    expect(screen.queryByLabelText(/^All tracks/)).toBeNull();
    await userEvent.click(screen.getByLabelText(/^Bass/));
    expect(onChange).not.toHaveBeenCalled();
  });
});
