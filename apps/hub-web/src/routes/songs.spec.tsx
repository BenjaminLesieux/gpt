import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { RouterProvider, createMemoryHistory } from '@tanstack/react-router';
import { fireEvent, render, screen, waitFor } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { createHubRouter } from '@/router';

// jsdom has no scrolling; the router restores scroll on every navigation.
window.scrollTo = vi.fn();

const BAND = { id: 'solo', name: 'ben', role: 'owner' };
const createdAt = new Date().toISOString();

/** A hub that remembers, so what the page shows is what it was told. */
function stubHub() {
  const songs: { id: string; name: string; scoreId: string | null }[] = [];
  let importFails = false;
  const calls: string[] = [];
  const reply = (status: number, body: unknown) => new Response(JSON.stringify(body), { status });
  const read = (song: (typeof songs)[number]) => ({
    ...song,
    bandId: BAND.id,
    createdAt,
    hasScore: song.scoreId !== null,
  });

  const fetch = vi.fn(async (path: string, init?: RequestInit) => {
    const method = init?.method ?? 'GET';
    if (method !== 'GET') calls.push(`${method} ${path}`);
    const [, root, id, leaf] = path.split('?')[0].split('/');
    const song = songs.find((s) => s.id === id || s.scoreId === id);

    switch (`${method} /${root}${leaf ? `/:id/${leaf}` : id ? '/:id' : ''}`) {
      case 'GET /auth/:id':
        return reply(200, { id: 'a', email: 'ben@example.com' });
      case 'GET /bands':
        return reply(200, [BAND]);
      case 'GET /bands/:id/members':
        return reply(200, { ...BAND, members: [] });
      case 'GET /companion/:id':
        return reply(200, []);
      case 'GET /bands/:id/songs':
        return reply(200, songs.map(read));
      case 'GET /scores':
        return reply(
          200,
          songs
            .filter((s) => s.scoreId)
            .map((s) => ({ id: s.scoreId, name: s.name, bandId: BAND.id, url: '', createdAt, tokens: [{ id: 't', name: 'c', createdAt, lastUsedAt: null, lastPushedAt: null }] }))
        );
      case 'POST /bands/:id/songs': {
        const added = { id: `song${songs.length + 1}`, name: JSON.parse(String(init?.body)).name, scoreId: null };
        songs.unshift(added);
        return reply(201, read(added));
      }
    }

    if (!song) return reply(404, { error: { code: 'not_found', message: path } });
    switch (`${method} /${root}${leaf ? `/:id/${leaf}` : '/:id'}`) {
      case 'GET /songs/:id/band':
        return reply(200, { ...read(song), band: BAND });
      case 'PATCH /songs/:id':
        song.name = JSON.parse(String(init?.body)).name;
        return reply(200, read(song));
      case 'POST /songs/:id/score':
        song.scoreId = `score-of-${song.id}`;
        return reply(201, { id: song.scoreId, name: song.name, url: 'http://hub/x.git', username: 'solo', token: 'gp_tok', tokenName: 'companion' });
      case 'POST /scores/:id/import':
        return importFails
          ? reply(500, { error: { code: 'internal', message: 'The hub fell over.' } })
          : reply(201, { id: song.scoreId, name: song.name, version: 'c0ffee', message: 'Imported' });
      case 'GET /scores/:id/members':
        return reply(200, { id: song.scoreId, songId: song.id, name: song.name, url: 'http://hub/x.git', createdAt, role: 'owner', band: BAND });
      case 'GET /scores/:id/history':
        return reply(200, { head: null, total: 0, branches: [], versions: [] });
      case 'GET /scores/:id/branches':
        return reply(200, { branches: [] });
      default:
        return reply(404, { error: { code: 'not_found', message: path } });
    }
  });
  vi.stubGlobal('fetch', fetch);

  return {
    calls,
    add: (name: string, scoreId: string | null = null) =>
      songs.unshift({ id: `song${songs.length + 1}`, name, scoreId }),
    failImports: (fails: boolean) => (importFails = fails),
  };
}

function mount(url: string) {
  const queryClient = new QueryClient({
    defaultOptions: { queries: { retry: false, staleTime: 30_000 } },
  });
  const router = createHubRouter(queryClient, createMemoryHistory({ initialEntries: [url] }));
  render(
    <QueryClientProvider client={queryClient}>
      <RouterProvider router={router} />
    </QueryClientProvider>
  );
  return router;
}

/** Not `user.upload`: it blurs to the window, which BaseUI's focus trap cannot read. */
async function chooseFile() {
  const file = new File([new Uint8Array([0x50, 0x4b])], 'Night bus.gp');
  fireEvent.change(await screen.findByLabelText('Guitar Pro file (optional)'), {
    target: { files: [file] },
  });
}

beforeEach(() => localStorage.clear());
afterEach(() => vi.unstubAllGlobals());

describe('a new song', () => {
  it('should need only a name, and take a score later', async () => {
    // Given
    const hub = stubHub();
    const user = userEvent.setup();
    const router = mount('/b/solo');

    // When
    await user.click((await screen.findAllByRole('button', { name: 'New song' }))[0]);
    await user.type(await screen.findByRole('textbox', { name: 'Name' }), 'Night bus');
    await user.click(screen.getByRole('button', { name: 'Add song' }));

    // Then
    const link = await screen.findByRole('link', { name: 'Night bus' });
    expect(screen.getByText('Not yet')).toBeTruthy();
    expect(screen.queryByRole('button', { name: /^Clone/ })).toBeNull();
    expect(hub.calls).toEqual(['POST /bands/solo/songs']);

    // When
    await user.click(link);
    await user.click(await screen.findByRole('button', { name: 'Add a score' }));
    await user.click(await screen.findByRole('button', { name: 'Add score' }));

    // Then
    await waitFor(() => expect(router.state.location.pathname).toBe('/credentials'));
    await router.navigate({ to: '/b/$bandId', params: { bandId: 'solo' } });
    expect(await screen.findByRole('button', { name: /^Clone/ })).toBeTruthy();
  });

  it('should not become two when its file has to be sent again', async () => {
    // Given
    const hub = stubHub();
    hub.failImports(true);
    const user = userEvent.setup();
    const router = mount('/b/solo');
    await user.click((await screen.findAllByRole('button', { name: 'New song' }))[0]);
    await chooseFile();
    await user.click(screen.getByRole('button', { name: 'Add song' }));
    expect((await screen.findByRole('alert')).textContent).toContain('The hub fell over.');

    // When
    hub.failImports(false);
    await user.click(screen.getByRole('button', { name: 'Try again' }));

    // Then
    await waitFor(() => expect(router.state.location.pathname).toBe('/credentials'));
    expect(hub.calls).toEqual([
      'POST /bands/solo/songs',
      'POST /songs/song1/score',
      'POST /scores/score-of-song1/import',
      'POST /scores/score-of-song1/import',
    ]);
  });
});

describe('a song page', () => {
  it('should keep the retry open when the score exists and its file does not', async () => {
    // Given
    const hub = stubHub();
    hub.add('Night bus');
    hub.failImports(true);
    const user = userEvent.setup();
    const router = mount('/songs/song1');
    await user.click(await screen.findByRole('button', { name: 'Add a score' }));
    await chooseFile();
    await user.click(screen.getByRole('button', { name: 'Add score' }));
    await screen.findByRole('alert');

    // When
    hub.failImports(false);
    await user.click(screen.getByRole('button', { name: 'Try again' }));

    // Then
    await waitFor(() => expect(router.state.location.pathname).toBe('/credentials'));
    expect(hub.calls.filter((call) => call === 'POST /songs/song1/score')).toHaveLength(1);
  });

  it('should rename the song in place', async () => {
    // Given
    stubHub().add('Night bus');
    const user = userEvent.setup();
    mount('/songs/song1');

    // When
    await user.click(await screen.findByRole('button', { name: 'Rename “Night bus”' }));
    const name = screen.getByRole('textbox', { name: 'Name' });
    await user.clear(name);
    await user.type(name, 'Last bus{Enter}');

    // Then
    expect(await screen.findByRole('heading', { name: 'Last bus' })).toBeTruthy();
    expect(screen.queryByRole('textbox')).toBeNull();
  });

  it('should be where a link to its score leads', async () => {
    stubHub().add('Night bus', 's1');
    const router = mount('/scores/s1');

    expect(await screen.findByRole('heading', { name: 'Night bus' })).toBeTruthy();
    expect(await screen.findByText('No versions yet.')).toBeTruthy();
    expect(router.state.location.pathname).toBe('/songs/song1');
  });
});
