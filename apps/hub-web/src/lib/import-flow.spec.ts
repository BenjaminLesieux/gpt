import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { renderHook, waitFor } from '@testing-library/react';
import { createElement, type ReactNode } from 'react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { api, HubError, type CreatedScore, type Song } from './api';
import { HalfMade, useSaveSong } from './queries';

const song: Song = {
  id: 'so1',
  bandId: 'band1',
  name: 'Bridge rewrite',
  stage: 'idea',
  shelvedAt: null,
  createdAt: '2026-12-23T10:00:00.000Z',
  hasScore: false,
  scoreId: null,
};

const score: CreatedScore = {
  id: 'sc1',
  name: song.name,
  url: 'https://hub.example.com/git/band1/sc1.git',
  username: 'band1',
  token: 'gp_tok_123',
  tokenName: 'companion',
};

const imported = { id: score.id, name: score.name, version: 'c0ffee', message: 'Imported' };
const file = new File([new Uint8Array([0x50, 0x4b, 0x03, 0x04])], 'bridge.gp');
const draft = { bandId: 'band1', name: song.name, file };
const down = new HubError('internal', 'Something went wrong.', 500);

function wrapper({ children }: { children: ReactNode }) {
  const client = new QueryClient({ defaultOptions: { mutations: { retry: false } } });
  return createElement(QueryClientProvider, { client }, children);
}

function spies() {
  return {
    createSong: vi.spyOn(api, 'createSong').mockResolvedValue(song),
    addScore: vi.spyOn(api, 'addScore').mockResolvedValue(score),
    importScore: vi.spyOn(api, 'importScore').mockResolvedValue(imported),
  };
}

let calls: ReturnType<typeof spies>;
beforeEach(() => {
  calls = spies();
});
afterEach(() => {
  vi.restoreAllMocks();
});

function save() {
  const onSaved = vi.fn();
  return { onSaved, hook: renderHook(() => useSaveSong(onSaved), { wrapper }).result };
}

describe('a new song', () => {
  it('has no score when it came without a file', async () => {
    const { hook, onSaved } = save();
    hook.current.mutate({ ...draft, file: null });

    await waitFor(() => expect(onSaved).toHaveBeenCalledWith(null));
    expect(calls.createSong).toHaveBeenCalledWith('band1', song.name);
    expect(calls.addScore).not.toHaveBeenCalled();
  });

  it('becomes a song, a score and a version when it came with one', async () => {
    const { hook, onSaved } = save();
    hook.current.mutate(draft);

    await waitFor(() => expect(onSaved).toHaveBeenCalledWith(score));
    expect(calls.addScore).toHaveBeenCalledWith(song.id);
    expect(calls.importScore).toHaveBeenCalledWith(score.id, file);
  });
});

describe('a song that is already there', () => {
  it('can be given an empty score', async () => {
    const { hook, onSaved } = save();
    hook.current.mutate({ ...draft, song, file: null });

    await waitFor(() => expect(onSaved).toHaveBeenCalledWith(score));
    expect(calls.createSong).not.toHaveBeenCalled();
    expect(calls.importScore).not.toHaveBeenCalled();
  });
});

describe('trying again', () => {
  it('adds the score to the song the first attempt made', async () => {
    // Given
    calls.addScore.mockRejectedValueOnce(down);
    const { hook, onSaved } = save();
    hook.current.mutate(draft);
    await waitFor(() => expect(hook.current.error).toBeInstanceOf(HalfMade));
    const half = hook.current.error as HalfMade;
    expect(half).toMatchObject({ song, score: null, message: down.message });

    // When
    hook.current.mutate({ ...draft, song: half.song });

    // Then — a musician who retries twice must not end up with three songs.
    await waitFor(() => expect(onSaved).toHaveBeenCalledWith(score));
    expect(calls.createSong).toHaveBeenCalledTimes(1);
  });

  it('sends the file to the score the first attempt made', async () => {
    // Given
    calls.importScore.mockRejectedValueOnce(down);
    const { hook, onSaved } = save();
    hook.current.mutate(draft);

    // The credentials were minted and shown nowhere, and the server keeps no
    // copy, so losing them with the error would lose them for good.
    await waitFor(() => expect(hook.current.error).toBeInstanceOf(HalfMade));
    const half = hook.current.error as HalfMade;
    expect(half.score).toEqual(score);
    expect(onSaved).not.toHaveBeenCalled();

    // When
    hook.current.mutate({ ...draft, song: half.song, score });

    // Then
    await waitFor(() => expect(onSaved).toHaveBeenCalledWith(score));
    expect(calls.createSong).toHaveBeenCalledTimes(1);
    expect(calls.addScore).toHaveBeenCalledTimes(1);
  });
});
