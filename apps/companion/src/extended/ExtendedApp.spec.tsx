import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { exporter } from '@coderline/alphatab';
import { beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';
import { act, render, screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import type { TrackedFile, Version } from '@/lib/ipc';
import i18n from '@/lib/i18n';
import { parseScore } from '@/lib/score';
import { ExtendedApp } from './ExtendedApp';

vi.mock('@/lib/ipc', () => ({
  listTrackedFiles: vi.fn(),
  getActiveFile: vi.fn(),
  pickAndTrackFile: vi.fn(),
  listVersions: vi.fn(),
  listSnapshots: vi.fn(),
  restoreVersion: vi.fn(),
  setRemote: vi.fn(),
  syncState: vi.fn(),
  fetchRemote: vi.fn(),
  pullRemote: vi.fn(),
  conflictSides: vi.fn(),
  saveChoices: vi.fn(),
  commitResolution: vi.fn(),
  getVersionBlob: vi.fn(),
  pickAndAdoptRemote: vi.fn(),
  listScores: vi.fn(),
  adoptScore: vi.fn(),
  peekClaim: vi.fn(),
  adoptClaim: vi.fn(),
  onFileSaved: vi.fn(() => Promise.resolve(() => {})),
  onTrackedFilesChanged: vi.fn(() => Promise.resolve(() => {})),
  onPushStatusChanged: vi.fn(() => Promise.resolve(() => {})),
  onClaimArrived: vi.fn(() => Promise.resolve(() => {})),
  updateReady: vi.fn(() => Promise.resolve(null)),
  onUpdateReady: vi.fn(() => Promise.resolve(() => {})),
  restartToUpdate: vi.fn(),
  onScoreLinkOpened: vi.fn(() => Promise.resolve(() => {})),
  authState: vi.fn(),
  signIn: vi.fn(),
  signOut: vi.fn(),
  onAuthStateChanged: vi.fn(() => Promise.resolve(() => {})),
}));

// The stages own alphaTab, which needs a real browser to render anything.
// What this spec is about is which stage gets asked for, and with what.
vi.mock('./ScoreStage', () => ({
  ScoreStage: ({ version }: { version: Version }) => <div>score:{version.id}</div>,
  StageMessage: ({ message }: { message: string }) => <p>{message}</p>,
  StageSpinner: ({ label }: { label: string }) => <p>{label}</p>,
}));

vi.mock('./DiffStage', () => ({
  DiffStage: ({ base, head }: { base: Version; head: Version }) => (
    <div>
      diff:{base.id}→{head.id}
    </div>
  ),
}));

vi.mock('./Passage', () => ({
  Passage: ({ bar, track, playing }: { bar: number; track: number; playing: boolean }) => (
    <div>
      passage:{track}:{bar}:{playing ? 'playing' : 'still'}
    </div>
  ),
}));

const ipc = vi.mocked(await import('@/lib/ipc'));

const NOW = Math.round(Date.now() / 1000);

const blackbird: TrackedFile = {
  id: 'a1',
  path: '/Users/ben/Songs/Blackbird.gp',
  name: 'Blackbird',
  addedAt: NOW - 9000,
  branch: 'main',
};

const bridge: Version = { id: 'v2', message: 'Bridge take 3', at: new Date((NOW - 90) * 1000), kind: 'named' };
const intro: Version = { id: 'v1', message: 'Intro reworked', at: new Date((NOW - 300) * 1000), kind: 'named' };
const snapshot: Version = { id: 's1', message: '', at: new Date((NOW - 40) * 1000), kind: 'snapshot' };

beforeAll(() => {
  globalThis.ResizeObserver ??= class {
    observe() {}
    unobserve() {}
    disconnect() {}
  };
  Element.prototype.scrollIntoView ??= () => {};
  Element.prototype.getAnimations ??= () => [];
  return i18n.changeLanguage('en');
});

beforeEach(() => {
  vi.clearAllMocks();
  ipc.authState.mockResolvedValue({
    kind: 'signedIn',
    hub: 'https://hub.example.com',
    email: 'ben@example.com',
  });
  ipc.listTrackedFiles.mockResolvedValue([blackbird]);
  ipc.getActiveFile.mockResolvedValue(blackbird);
  ipc.listVersions.mockResolvedValue([bridge, intro]);
  ipc.listSnapshots.mockResolvedValue([snapshot]);
  ipc.restoreVersion.mockResolvedValue(null);
  ipc.setRemote.mockResolvedValue(undefined);
  ipc.syncState.mockResolvedValue({ kind: 'unconfigured' });
  ipc.listScores.mockResolvedValue([]);
  ipc.conflictSides.mockResolvedValue(null);
  ipc.saveChoices.mockResolvedValue(undefined);
});

/** The same file, but pointed at a server. */
const synced: TrackedFile = {
  ...blackbird,
  remote: {
    url: 'https://git.example.com/ben/blackbird.git',
    auth: { kind: 'token', username: 'ben' },
  },
};

describe('ExtendedApp', () => {
  it('opens on the newest named version of the active file', async () => {
    render(<ExtendedApp />);

    expect(await screen.findByText('score:v2')).toBeTruthy();
    expect(screen.getByText('Intro reworked')).toBeTruthy();
  });

  it('keeps auto-snapshots out of the way until recovery is opened', async () => {
    const user = userEvent.setup();
    render(<ExtendedApp />);
    await screen.findByText('score:v2');

    expect(screen.queryByText('Automatic save')).toBeNull();

    await user.click(screen.getByRole('button', { name: /Recovery/ }));
    expect(await screen.findByText('Automatic save')).toBeTruthy();
  });

  it('diffs the pinned version against the selected one', async () => {
    const user = userEvent.setup();
    render(<ExtendedApp />);
    await screen.findByText('score:v2');

    const introRow = screen.getByText('Intro reworked').closest('li');
    await user.click(within(introRow as HTMLElement).getByRole('button', { name: /Compare from/ }));

    expect(await screen.findByText('diff:v1→v2')).toBeTruthy();
  });

  it('compares a version with the one before it in a single click', async () => {
    const user = userEvent.setup();
    render(<ExtendedApp />);
    await screen.findByText('score:v2');

    await user.click(screen.getByRole('button', { name: /Compare with previous/ }));

    expect(await screen.findByText('diff:v1→v2')).toBeTruthy();

    await user.click(screen.getByRole('button', { name: /Exit compare/ }));
    expect(await screen.findByText('score:v2')).toBeTruthy();
  });

  it('restores only after confirmation, and says a safety snapshot was taken', async () => {
    ipc.restoreVersion.mockResolvedValue({
      id: 's2',
      message: '',
      at: new Date(NOW * 1000),
      kind: 'snapshot',
    });
    const user = userEvent.setup();
    render(<ExtendedApp />);
    await screen.findByText('score:v2');

    await user.click(screen.getByRole('button', { name: /^Restore/ }));
    expect(ipc.restoreVersion).not.toHaveBeenCalled();

    await user.click(await screen.findByRole('button', { name: 'Restore' }));

    expect(ipc.restoreVersion).toHaveBeenCalledWith('a1', 'v2');
    await waitFor(() =>
      expect(screen.getByRole('status').textContent).toMatch(/safety|snapshot/i),
    );
  });

  it('leaves compare mode when the pinned base is selected as the version to show', async () => {
    const user = userEvent.setup();
    render(<ExtendedApp />);
    await screen.findByText('score:v2');

    await user.click(screen.getByRole('button', { name: /Compare with previous/ }));
    await screen.findByText('diff:v1→v2');

    // The base is also named in the stage header — this is the timeline row.
    const introRow = screen
      .getAllByRole('listitem')
      .find((row) => row.textContent?.includes('Intro reworked')) as HTMLElement;
    await user.click(within(introRow).getByRole('button', { name: /Intro reworked/ }));

    expect(await screen.findByText('score:v1')).toBeTruthy();
  });

  it('lets a history failure be dismissed', async () => {
    ipc.listVersions.mockRejectedValue(new Error('io error: repository is locked'));
    const user = userEvent.setup();
    render(<ExtendedApp />);

    const strip = await screen.findByRole('alert');
    expect(strip.textContent).toMatch(/repository is locked/);

    await user.click(within(strip).getByRole('button', { name: 'Dismiss' }));

    expect(screen.queryByRole('alert')).toBeNull();
  });

  it('points a score at a remote, sending the token separately from the url', async () => {
    const user = userEvent.setup();
    render(<ExtendedApp />);
    await screen.findByText('score:v2');

    await user.click(screen.getByRole('button', { name: /Set up sync/ }));
    await user.type(
      await screen.findByLabelText('Repository URL'),
      'https://git.example.com/ben/blackbird.git',
    );
    await user.type(screen.getByLabelText('Username'), 'ben');
    await user.type(screen.getByLabelText('Access token'), 'gp_tok_123');
    await user.click(screen.getByRole('button', { name: 'Save' }));

    expect(ipc.setRemote).toHaveBeenCalledWith(
      'a1',
      'https://git.example.com/ben/blackbird.git',
      { kind: 'token', username: 'ben' },
      'gp_tok_123',
    );
  });

  it('warns when a token would travel over plain http', async () => {
    const user = userEvent.setup();
    render(<ExtendedApp />);
    await screen.findByText('score:v2');

    await user.click(screen.getByRole('button', { name: /Set up sync/ }));
    await user.type(await screen.findByLabelText('Repository URL'), 'http://git.example.com/x.git');

    expect(screen.queryByText(/not https/i)).toBeNull();

    await user.type(screen.getByLabelText('Access token'), 'gp_tok_123');

    expect(await screen.findByText(/not https/i)).toBeTruthy();
  });

  it('sends no auth for a remote that asks for none', async () => {
    const user = userEvent.setup();
    render(<ExtendedApp />);
    await screen.findByText('score:v2');

    await user.click(screen.getByRole('button', { name: /Set up sync/ }));
    await user.type(await screen.findByLabelText('Repository URL'), '/Volumes/backup/blackbird');
    await user.click(screen.getByRole('button', { name: 'Save' }));

    expect(ipc.setRemote).toHaveBeenCalledWith(
      'a1',
      '/Volumes/backup/blackbird',
      { kind: 'none' },
      undefined,
    );
  });

  it('offers to keep a stored token rather than showing it back', async () => {
    ipc.listTrackedFiles.mockResolvedValue([synced]);
    const user = userEvent.setup();
    render(<ExtendedApp />);
    await screen.findByText('score:v2');

    await user.click(screen.getByRole('button', { name: /Sync/ }));

    const tokenField = (await screen.findByLabelText('Access token')) as HTMLInputElement;
    expect(tokenField.value).toBe('');
    expect(tokenField.placeholder).toMatch(/leave empty to keep/i);

    // Saving without retyping must not clear the stored secret.
    await user.click(screen.getByRole('button', { name: 'Save' }));
    expect(ipc.setRemote).toHaveBeenCalledWith(
      'a1',
      'https://git.example.com/ben/blackbird.git',
      { kind: 'token', username: 'ben' },
      undefined,
    );
  });

  it('brings in versions published elsewhere, and says what was kept', async () => {
    ipc.listTrackedFiles.mockResolvedValue([synced]);
    ipc.syncState.mockResolvedValue({ kind: 'behind', versions: 2 });
    ipc.pullRemote.mockResolvedValue({
      state: { kind: 'upToDate' },
      version: { id: 'v3', message: 'Outro', at: new Date(NOW * 1000), kind: 'named' },
      safety: { id: 's9', message: '', at: new Date(NOW * 1000), kind: 'snapshot' },
    });
    const user = userEvent.setup();
    render(<ExtendedApp />);
    await screen.findByText('score:v2');

    expect(await screen.findByText(/2 versions waiting/)).toBeTruthy();

    await user.click(screen.getByRole('button', { name: /Bring them in/ }));

    expect(ipc.pullRemote).toHaveBeenCalledWith('a1');
    await waitFor(() => expect(screen.getByRole('status').textContent).toMatch(/Outro/));
    expect(screen.getByRole('status').textContent).toMatch(/snapshot/i);
  });

  it('offers nothing to click when the score is only ahead', async () => {
    ipc.listTrackedFiles.mockResolvedValue([synced]);
    ipc.syncState.mockResolvedValue({ kind: 'ahead', versions: 1 });
    render(<ExtendedApp />);
    await screen.findByText('score:v2');

    // Sending happens on its own; a button would imply otherwise.
    expect(await screen.findByText(/1 version to send/)).toBeTruthy();
    expect(screen.queryByRole('button', { name: /Bring them in/ })).toBeNull();
  });

  it('says a score changed in two places instead of offering to combine them', async () => {
    ipc.listTrackedFiles.mockResolvedValue([synced]);
    ipc.syncState.mockResolvedValue({ kind: 'diverged', ahead: 1, behind: 2 });
    render(<ExtendedApp />);
    await screen.findByText('score:v2');

    expect(await screen.findByText(/changed in two places/)).toBeTruthy();
    expect(screen.queryByRole('button', { name: /Bring them in/ })).toBeNull();
  });

  it('surfaces a refused pull without touching the timeline', async () => {
    ipc.listTrackedFiles.mockResolvedValue([synced]);
    ipc.syncState.mockResolvedValue({ kind: 'behind', versions: 1 });
    ipc.pullRemote.mockRejectedValue(
      new Error('Blackbird changed here and on the remote (1 version(s) here, 2 there)'),
    );
    const user = userEvent.setup();
    render(<ExtendedApp />);
    await screen.findByText('score:v2');

    await user.click(await screen.findByRole('button', { name: /Bring them in/ }));

    const strip = await screen.findByRole('alert');
    expect(strip.textContent).toMatch(/changed here and on the remote/);
  });

  it('asks the remote only when told to', async () => {
    ipc.listTrackedFiles.mockResolvedValue([synced]);
    ipc.syncState.mockResolvedValue({ kind: 'upToDate' });
    ipc.fetchRemote.mockResolvedValue({ kind: 'behind', versions: 1 });
    const user = userEvent.setup();
    render(<ExtendedApp />);
    await screen.findByText('score:v2');

    expect(ipc.fetchRemote).not.toHaveBeenCalled();

    await user.click(screen.getByRole('button', { name: /Check the remote/ }));

    expect(ipc.fetchRemote).toHaveBeenCalledWith('a1');
    expect(await screen.findByRole('button', { name: /Bring them in/ })).toBeTruthy();
  });

  it('brings in a score that only exists on a remote', async () => {
    ipc.pickAndAdoptRemote.mockResolvedValue({
      id: 'b2',
      path: '/Users/ben/Songs/Lasagna.gp',
      name: 'Lasagna',
      addedAt: NOW,
      branch: 'main',
      remote: { url: 'https://hub.example.com/git/lasagna.git', auth: { kind: 'token', username: 'ben' } },
    });
    const user = userEvent.setup();
    render(<ExtendedApp />);
    await screen.findByText('score:v2');

    await user.click(screen.getByRole('button', { name: 'Blackbird' }));
    await user.click(await screen.findByRole('menuitem', { name: /Bring in a score/ }));
    await user.click(await screen.findByRole('button', { name: 'Different hub…' }));

    await user.type(
      await screen.findByLabelText('Repository URL'),
      'https://hub.example.com/git/lasagna.git',
    );
    await user.type(screen.getByLabelText('Username'), 'ben');
    await user.type(screen.getByLabelText('Access token'), 'gp_tok_123');
    await user.click(screen.getByRole('button', { name: /Choose where to save/ }));

    // The path is the host's to ask for: this side only sends the triple.
    expect(ipc.pickAndAdoptRemote).toHaveBeenCalledWith(
      'https://hub.example.com/git/lasagna.git',
      { kind: 'token', username: 'ben' },
      'gp_tok_123',
    );
    // The notice, not the a11y tree: an open dialog hides the rest of the
    // page from `getByRole`, and this one closes as it lands.
    expect(await screen.findByText(/is on disk and tracked/)).toBeTruthy();
  });

  it('keeps the pasted remote when the save dialog is cancelled', async () => {
    ipc.pickAndAdoptRemote.mockResolvedValue(null);
    const user = userEvent.setup();
    render(<ExtendedApp />);
    await screen.findByText('score:v2');

    await user.click(screen.getByRole('button', { name: 'Blackbird' }));
    await user.click(await screen.findByRole('menuitem', { name: /Bring in a score/ }));
    await user.click(await screen.findByRole('button', { name: 'Different hub…' }));
    const url = (await screen.findByLabelText('Repository URL')) as HTMLInputElement;
    await user.type(url, 'https://hub.example.com/git/lasagna.git');
    await user.click(screen.getByRole('button', { name: /Choose where to save/ }));

    expect(url.value).toBe('https://hub.example.com/git/lasagna.git');
    expect(screen.queryByRole('status')).toBeNull();
  });

  it('reports a refused adoption without closing the dialog', async () => {
    ipc.pickAndAdoptRemote.mockRejectedValue(
      new Error('a file already exists at /Users/ben/Songs/Lasagna.gp'),
    );
    const user = userEvent.setup();
    render(<ExtendedApp />);
    await screen.findByText('score:v2');

    await user.click(screen.getByRole('button', { name: 'Blackbird' }));
    await user.click(await screen.findByRole('menuitem', { name: /Bring in a score/ }));
    await user.click(await screen.findByRole('button', { name: 'Different hub…' }));
    await user.type(
      await screen.findByLabelText('Repository URL'),
      'https://hub.example.com/git/lasagna.git',
    );
    await user.click(screen.getByRole('button', { name: /Choose where to save/ }));

    expect(await screen.findByText(/already exists/)).toBeTruthy();
    // Still open, so the triple can be corrected rather than retyped.
    expect(screen.getByLabelText('Repository URL')).toBeTruthy();
  });

  it('offers adoption as well as the file picker when nothing is tracked', async () => {
    ipc.listTrackedFiles.mockResolvedValue([]);
    ipc.getActiveFile.mockResolvedValue(null);
    const user = userEvent.setup();
    render(<ExtendedApp />);

    await user.click(await screen.findByRole('button', { name: /Bring in a score/ }));

    expect(await screen.findByText('No scores yet')).toBeTruthy();
  });

  describe("the account's scores", () => {
    const lasagna = {
      id: 'k7m2x',
      name: 'Lasagna',
      url: 'https://hub.example.com/git/ben/k7m2x.git',
      createdAt: '2026-09-01T10:00:00.000Z',
    };
    const tracked = { ...lasagna, id: 'q9r4t', name: 'Blackbird', url: synced.remote?.url ?? '' };

    async function openAdopt() {
      const user = userEvent.setup();
      render(<ExtendedApp />);
      await screen.findByText('score:v2');
      await user.click(screen.getByRole('button', { name: 'Blackbird' }));
      await user.click(await screen.findByRole('menuitem', { name: /Bring in a score/ }));
      return user;
    }

    it('lists them and marks the ones already on this machine', async () => {
      ipc.listTrackedFiles.mockResolvedValue([synced]);
      ipc.listScores.mockResolvedValue([lasagna, tracked]);
      await openAdopt();

      const here = await screen.findByRole('button', { name: /Blackbird/ });
      expect(within(here).getByText('On this machine')).toBeTruthy();
      expect((here as HTMLButtonElement).disabled).toBe(true);
      const elsewhere = screen.getByRole('button', { name: 'Lasagna' });
      expect(within(elsewhere).queryByText('On this machine')).toBeNull();
    });

    it('leaves the save dialog and the token to the host', async () => {
      ipc.listScores.mockResolvedValue([lasagna]);
      ipc.adoptScore.mockResolvedValue({
        id: 'b2',
        path: '/Users/ben/Songs/Lasagna.gp',
        name: 'Lasagna',
        addedAt: NOW,
        remote: { url: lasagna.url, auth: { kind: 'token', username: 'ben' } },
      });
      const user = await openAdopt();

      await user.click(await screen.findByRole('button', { name: 'Lasagna' }));

      expect(ipc.adoptScore).toHaveBeenCalledWith('k7m2x', 'Lasagna');
      expect(ipc.pickAndAdoptRemote).not.toHaveBeenCalled();
      expect(await screen.findByText(/is on disk and tracked/)).toBeTruthy();
    });

    it('keeps the triple behind a different hub', async () => {
      ipc.listScores.mockResolvedValue([lasagna]);
      const user = await openAdopt();
      await screen.findByRole('button', { name: 'Lasagna' });
      expect(screen.queryByLabelText('Repository URL')).toBeNull();

      await user.click(screen.getByRole('button', { name: 'Different hub…' }));

      expect(await screen.findByLabelText('Repository URL')).toBeTruthy();
      expect(screen.queryByRole('button', { name: 'Lasagna' })).toBeNull();
    });

    it('says when the list could not be loaded, and tries again', async () => {
      ipc.listScores.mockRejectedValueOnce(new Error('the hub could not be reached'));
      ipc.listScores.mockResolvedValueOnce([lasagna]);
      const user = await openAdopt();

      expect(await screen.findByText(/could not be reached/)).toBeTruthy();
      await user.click(screen.getByRole('button', { name: 'Try again' }));

      expect(await screen.findByRole('button', { name: 'Lasagna' })).toBeTruthy();
    });
  });

  /**
   * The clone path. A `gitarpro://` link reaches the host, which raises this
   * window and emits what arrived; everything the dialog says about it is
   * read back from the hub rather than taken from the link.
   */
  describe('a score arriving on a gitarpro:// link', () => {
    const LINK = { hub: 'https://hub.example.com', claim: 'abc123' };

    /** Fires the event the host emits when a link lands. */
    function arrive(link = LINK) {
      const handler = ipc.onClaimArrived.mock.calls[0][0];
      return handler(link);
    }

    const lasagna: TrackedFile = {
      id: 'b2',
      path: '/Users/ben/Songs/Lasagna.gp',
      name: 'Lasagna',
      addedAt: NOW,
      branch: 'main',
      remote: {
        url: 'https://hub.example.com/git/ben/k7m2x.git',
        auth: { kind: 'token', username: 'ben' },
      },
    };

    it('names the score from the hub and shows the origin it came from', async () => {
      ipc.peekClaim.mockResolvedValue({ scoreName: 'Lasagna', hubName: 'hub.example.com' });
      render(<ExtendedApp />);
      await screen.findByText('score:v2');

      await arrive();

      expect(await screen.findByText(/Add “Lasagna” to this computer/)).toBeTruthy();
      // The origin as it arrived, because that is the value being trusted.
      expect(screen.getByText('https://hub.example.com')).toBeTruthy();
      expect(ipc.peekClaim).toHaveBeenCalledWith('https://hub.example.com', 'abc123');
    });

    it('adopts on confirmation and says the score is on disk', async () => {
      ipc.peekClaim.mockResolvedValue({ scoreName: 'Lasagna', hubName: 'hub.example.com' });
      ipc.adoptClaim.mockResolvedValue(lasagna);
      const user = userEvent.setup();
      render(<ExtendedApp />);
      await screen.findByText('score:v2');
      await arrive();
      await screen.findByText(/Add “Lasagna”/);

      await user.click(screen.getByRole('button', { name: /Choose where to save/ }));

      expect(ipc.adoptClaim).toHaveBeenCalledWith('https://hub.example.com', 'abc123');
      expect(await screen.findByText(/is on disk and tracked/)).toBeTruthy();
    });

    /**
     * The save dialog comes before the redemption, so a cancel spends
     * nothing — the dialog stays up and the same link still works.
     */
    it('stays open when the save dialog is cancelled', async () => {
      ipc.peekClaim.mockResolvedValue({ scoreName: 'Lasagna', hubName: 'hub.example.com' });
      ipc.adoptClaim.mockResolvedValue(null);
      const user = userEvent.setup();
      render(<ExtendedApp />);
      await screen.findByText('score:v2');
      await arrive();
      await screen.findByText(/Add “Lasagna”/);

      await user.click(screen.getByRole('button', { name: /Choose where to save/ }));

      expect(screen.getByText(/Add “Lasagna”/)).toBeTruthy();
    });

    it('says why a link that no longer works does not, without offering to try it', async () => {
      ipc.peekClaim.mockRejectedValue(
        new Error('That link has already been used. Press Clone again for a new one.'),
      );
      render(<ExtendedApp />);
      await screen.findByText('score:v2');

      await arrive();

      expect(await screen.findByText(/already been used/)).toBeTruthy();
      // Nothing to press: the claim is spent, and the retry is on the website.
      expect(
        screen.getByRole('button', { name: /Choose where to save/ }).hasAttribute('disabled')
      ).toBe(true);
    });

    it('refuses a link pointing at a plain-http hub before asking it anything', async () => {
      ipc.peekClaim.mockRejectedValue(
        new Error('http://hub.example.com/ is not an https address'),
      );
      render(<ExtendedApp />);
      await screen.findByText('score:v2');

      await arrive({ hub: 'http://hub.example.com', claim: 'abc123' });

      expect(await screen.findByText(/not an https address/)).toBeTruthy();
      expect(ipc.adoptClaim).not.toHaveBeenCalled();
    });
  });

  /**
   * `gitarpro://open` — the host has already found the score and switched it
   * by the time this window hears about it. Nothing here adopts or redeems.
   */
  describe('a score opened from a gitarpro://open link', () => {
    function opened(event: { id: string | null; error: string | null }) {
      const [handler] = ipc.onScoreLinkOpened.mock.lastCall!;
      act(() =>
        handler({
          hub: 'https://hub.example.com',
          branch: 'new-chorus',
          ...event,
        }),
      );
    }

    it('shows the score on its branch, history read again', async () => {
      render(<ExtendedApp />);
      await screen.findByText('score:v2');
      const reads = ipc.listVersions.mock.calls.length;

      opened({ id: 'a1', error: null });

      expect(await screen.findByText(/Now on branch “new-chorus”/)).toBeTruthy();
      await waitFor(() => expect(ipc.listVersions.mock.calls.length).toBeGreaterThan(reads));
      expect(ipc.adoptClaim).not.toHaveBeenCalled();
    });

    it('says the score is not on this computer and points at the hub', async () => {
      render(<ExtendedApp />);
      await screen.findByText('score:v2');

      opened({ id: null, error: null });

      expect((await screen.findByRole('alert')).textContent).toMatch(
        /isn't on this computer. Open it on https:\/\/hub.example.com and press Clone/,
      );
      expect(ipc.peekClaim).not.toHaveBeenCalled();
    });

    it('says why the branch could not be opened', async () => {
      render(<ExtendedApp />);
      await screen.findByText('score:v2');

      opened({
        id: null,
        error: 'Blackbird has no branch "new-chorus" here or on its hub',
      });

      expect((await screen.findByRole('alert')).textContent).toMatch(/has no branch "new-chorus"/);
    });
  });

  it('sends the user to the file picker when nothing is tracked', async () => {
    ipc.listTrackedFiles.mockResolvedValue([]);
    ipc.getActiveFile.mockResolvedValue(null);
    ipc.pickAndTrackFile.mockResolvedValue(blackbird);
    const user = userEvent.setup();
    render(<ExtendedApp />);

    await user.click(await screen.findByRole('button', { name: /Choose a file/ }));

    expect(ipc.pickAndTrackFile).toHaveBeenCalled();
  });
});

describe('update', () => {
  it('waits for a push in flight instead of restarting under it', async () => {
    ipc.updateReady.mockResolvedValue('0.1.1');
    ipc.restartToUpdate.mockResolvedValue(false);
    const user = userEvent.setup();
    render(<ExtendedApp />);

    await user.click(await screen.findByRole('button', { name: /Restart to update/ }));

    expect(ipc.restartToUpdate).toHaveBeenCalled();
    expect((await screen.findByRole('alert')).textContent).toMatch(/still on its way/);
  });
});

describe('ExtendedApp account', () => {
  it('signs out only once the confirm is accepted', async () => {
    ipc.signOut.mockResolvedValue({
      kind: 'signedOut',
      waiting: false,
      failure: null,
      hub: 'https://hub.example.com',
    });
    const user = userEvent.setup();
    render(<ExtendedApp />);
    await screen.findByText('score:v2');

    await user.click(screen.getByRole('button', { name: 'ben@example.com' }));
    await user.click(await screen.findByRole('menuitem', { name: 'Sign out' }));
    const confirm = await screen.findByRole('alertdialog');
    expect(within(confirm).getByText(/saves are not snapshotted/)).toBeTruthy();
    expect(ipc.signOut).not.toHaveBeenCalled();

    await user.click(within(confirm).getByRole('button', { name: 'Sign out' }));

    expect(ipc.signOut).toHaveBeenCalledTimes(1);
    // Back on the sign-in screen, with the hub just left.
    expect(
      ((await screen.findByLabelText('Hub address')) as HTMLInputElement).value,
    ).toBe('https://hub.example.com');
  });
});

describe('ExtendedApp signed out', () => {
  it('opens on the sign-in screen instead of the history', async () => {
    ipc.authState.mockResolvedValue({ kind: 'signedOut', waiting: false, failure: null, hub: null });
    ipc.signIn.mockResolvedValue({
      kind: 'signedOut',
      waiting: true,
      failure: null,
      hub: 'https://hub.example.com',
    });
    const user = userEvent.setup();
    render(<ExtendedApp />);

    await user.type(await screen.findByLabelText('Hub address'), 'https://hub.example.com');
    await user.click(screen.getByRole('button', { name: 'Sign in with the browser' }));

    expect(ipc.signIn).toHaveBeenCalledWith('https://hub.example.com');
    expect(await screen.findByText('Waiting for the browser…')).toBeTruthy();
    expect(screen.queryByText('score:v2')).toBeNull();
  });
});

describe('a branch and a song that changed the same bars', () => {
  const SAMPLE = new Uint8Array(
    readFileSync(join(import.meta.dirname, '../../../../packages/gpt-core/src/__fixtures__/sample.gp')),
  );

  /** The sample with the first note of bars 5 and 9 of the bass moved to `fret`. */
  function edited(fret: number): Uint8Array {
    const score = parseScore(SAMPLE);
    for (const bar of [4, 8]) frets(score, bar)[0].fret = fret;
    return new exporter.Gp7Exporter().export(score, null);
  }

  function frets(score: ReturnType<typeof parseScore>, bar: number) {
    return score.tracks[0].staves[0].bars[bar].voices[0].beats.flatMap(({ notes }) => notes);
  }

  const song: Version = { ...intro, id: 'song', message: 'New verse', authorEmail: 'sam@example.com' };
  const branch: Version = { ...bridge, id: 'branch' };

  beforeEach(() => {
    const blobs: Record<string, Uint8Array> = { base: SAMPLE, song: edited(21), branch: edited(22) };
    ipc.getVersionBlob.mockImplementation(async (_file, rev) => blobs[rev]);
    ipc.getActiveFile.mockResolvedValue({ ...synced, branch: 'bass-line' });
    ipc.listTrackedFiles.mockResolvedValue([{ ...synced, branch: 'bass-line' }]);
    ipc.commitResolution.mockResolvedValue(null);
    // Bar 5 was decided before the app was last closed.
    ipc.conflictSides.mockResolvedValue({
      base: 'base',
      song,
      branch,
      choices: { 'track:0:bar:4': 'theirs' },
    });
  });

  it('picks up where it was left, and combines once every bar is chosen', async () => {
    const user = userEvent.setup();
    render(<ExtendedApp />);

    expect(await screen.findByText(/1 thing to decide before “bass-line”/)).toBeTruthy();
    await user.click(screen.getByRole('button', { name: 'Choose…' }));

    expect(screen.getByText('1 of 2 decided')).toBeTruthy();
    expect(screen.getAllByText('passage:0:8:still')).toHaveLength(2);
    expect(screen.queryByRole('button', { name: 'Combine' })).toBeNull();

    await user.click(screen.getByRole('button', { name: 'Keep the song' }));
    const choices = { 'track:0:bar:4': 'theirs', 'track:0:bar:8': 'ours' };
    expect(ipc.saveChoices).toHaveBeenCalledWith('a1', 'song', 'branch', choices);

    await user.click(screen.getByRole('button', { name: 'Combine' }));
    await screen.findByText(/“bass-line” now includes the song/);

    const [file, ours, theirs, , bytes] = ipc.commitResolution.mock.calls[0];
    expect([file, ours, theirs]).toEqual(['a1', 'song', 'branch']);
    const merged = parseScore(bytes);
    expect(frets(merged, 4)[0].fret).toBe(22);
    expect(frets(merged, 8)[0].fret).toBe(21);
  });

  it('keeps the choices on screen when the combined version is refused', async () => {
    ipc.commitResolution.mockRejectedValue(new Error('the song moved'));
    const user = userEvent.setup();
    render(<ExtendedApp />);
    await user.click(await screen.findByRole('button', { name: 'Choose…' }));
    await user.click(screen.getByRole('button', { name: 'Take the branch' }));
    await user.click(screen.getByRole('button', { name: 'Combine' }));

    expect((await screen.findByRole('alert')).textContent).toMatch(/the song moved/);
    expect(screen.getByText('2 of 2 decided')).toBeTruthy();
  });
});
