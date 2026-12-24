import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { RouterProvider, createMemoryHistory } from '@tanstack/react-router';
import { render, screen, waitFor } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { createHubRouter } from '@/router';

// jsdom has no scrolling; the router restores scroll on every navigation.
window.scrollTo = vi.fn();

const SOLO = { id: 'solo', name: 'ben', role: 'owner' };
const NIGHT = { id: 'night', name: 'Night Shift', role: 'member' };

function score(id: string, name: string, bandId: string) {
  const createdAt = new Date().toISOString();
  return {
    id,
    name,
    bandId,
    url: `http://hub/git/${bandId}/${id}.git`,
    createdAt,
    tokens: [{ id: `t-${id}`, name: 'companion', createdAt, lastUsedAt: null, lastPushedAt: null }],
  };
}

function song(id: string, name: string, bandId: string, scoreId: string) {
  return {
    id,
    bandId,
    name,
    stage: 'idea',
    shelvedAt: null,
    createdAt: new Date().toISOString(),
    hasScore: true,
    scoreId,
  };
}

function stubHub() {
  let bands = [SOLO];
  const join = () => (bands = [SOLO, NIGHT]);
  const reply = (status: number, body: unknown) => new Response(JSON.stringify(body), { status });

  const fetch = vi.fn(async (path: string, init?: RequestInit) => {
    switch (`${init?.method ?? 'GET'} ${path}`) {
      case 'GET /auth/me':
        return reply(200, { id: 'a', email: 'ben@example.com' });
      case 'GET /bands':
        return reply(200, bands);
      case 'GET /scores':
        return reply(200, [
          score('s1', 'Bedroom riff', SOLO.id),
          ...(bands.length > 1 ? [score('s2', 'Blackbird', NIGHT.id)] : []),
        ]);
      case 'GET /bands/solo/songs?shelved=1':
        return reply(200, [song('so1', 'Bedroom riff', SOLO.id, 's1')]);
      case 'GET /bands/night/songs?shelved=1':
        return reply(200, [song('so2', 'Blackbird', NIGHT.id, 's2')]);
      case 'GET /bands/solo/members':
        return reply(200, { ...bands[0], members: [] });
      case 'GET /bands/night/members':
        return reply(200, { ...NIGHT, members: [] });
      case 'PATCH /bands/solo':
        bands = [{ ...SOLO, ...JSON.parse(String(init?.body)) }, ...bands.slice(1)];
        return reply(200, bands[0]);
      case 'GET /companion/tokens':
        return reply(200, []);
      case 'GET /invites/c0de':
        return reply(200, { bandName: NIGHT.name, invitedBy: 'sam@example.com' });
      case 'POST /invites/c0de':
        join();
        return reply(201, { ...NIGHT });
      default:
        return reply(404, { error: { code: 'not_found', message: path } });
    }
  });
  vi.stubGlobal('fetch', fetch);
  return { join };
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

const switcher = (name: string) => screen.findByRole('button', { name: `Band: ${name}` });

beforeEach(() => localStorage.clear());
afterEach(() => vi.unstubAllGlobals());

describe('switching bands', () => {
  it('should show only the open band’s songs, and come back to the last one', async () => {
    // Given someone in two bands, on the first
    stubHub().join();
    const user = userEvent.setup();
    const router = mount('/');
    expect(await screen.findByText('Bedroom riff')).toBeTruthy();
    expect(screen.queryByText('Blackbird')).toBeNull();

    // When
    await user.click(await switcher('ben'));
    await user.click(await screen.findByRole('menuitemradio', { name: 'Night Shift' }));

    // Then
    expect(await screen.findByText('Blackbird')).toBeTruthy();
    expect(screen.queryByText('Bedroom riff')).toBeNull();
    expect(router.state.location.pathname).toBe('/b/night');

    await router.navigate({ to: '/' });
    await waitFor(() => expect(router.state.location.pathname).toBe('/b/night'));
  });

  it('should open the first band when the remembered one is not theirs', async () => {
    // Given what another account left in this browser
    stubHub();
    localStorage.setItem('orphee.band', 'someone-elses');

    // When
    const router = mount('/');

    // Then
    expect(await screen.findByText('Bedroom riff')).toBeTruthy();
    expect(router.state.location.pathname).toBe('/b/solo');
  });

  it('should still open a band when storage is blocked', async () => {
    // Given
    stubHub();
    const blocked = vi.spyOn(Storage.prototype, 'getItem').mockImplementation(() => {
      throw new DOMException('denied', 'SecurityError');
    });

    // When
    mount('/');

    // Then
    expect(await screen.findByText('Bedroom riff')).toBeTruthy();
    blocked.mockRestore();
  });

  it('should go home when the band in the URL is not theirs', async () => {
    stubHub();
    const router = mount('/b/night');

    expect(await screen.findByText('Bedroom riff')).toBeTruthy();
    expect(router.state.location.pathname).toBe('/b/solo');
  });
});

describe('joining a band', () => {
  it('should land in the band just joined, even with the old list cached', async () => {
    // Given somebody already looking at their own band
    stubHub();
    const user = userEvent.setup();
    const router = mount('/');
    await screen.findByText('Bedroom riff');
    await router.navigate({ to: '/join/$code', params: { code: 'c0de' } });

    // When
    await user.click(await screen.findByRole('button', { name: 'Join the band' }));

    // Then
    expect(await switcher('Night Shift')).toBeTruthy();
    expect(await screen.findByText('Blackbird')).toBeTruthy();
  });
});

describe('renaming a band', () => {
  it('should rename the owner’s band where it is shown', async () => {
    // Given
    stubHub();
    const user = userEvent.setup();
    mount('/');
    await user.click(await switcher('ben'));

    // When
    await user.click(await screen.findByRole('menuitem', { name: /Rename/ }));
    const name = await screen.findByRole('textbox', { name: 'Name' });
    await user.clear(name);
    await user.type(name, 'Day Shift');
    await user.click(screen.getByRole('button', { name: 'Rename' }));

    // Then
    expect(await switcher('Day Shift')).toBeTruthy();
    expect(screen.queryByRole('dialog')).toBeNull();
  });

  it('should not offer it to a member', async () => {
    stubHub().join();
    const user = userEvent.setup();
    mount('/b/night');
    await user.click(await switcher('Night Shift'));

    expect(await screen.findByRole('menuitemradio', { name: 'ben' })).toBeTruthy();
    expect(screen.queryByRole('menuitem', { name: /Rename/ })).toBeNull();
  });
});
