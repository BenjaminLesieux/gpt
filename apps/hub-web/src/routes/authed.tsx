import { useEffect } from 'react';
import { useQuery } from '@tanstack/react-query';
import { Outlet, createRoute, redirect, useParams } from '@tanstack/react-router';
import { TooltipProvider } from '@orphee/ui/tooltip';
import { Header } from '@/components/header';
import type { Band } from '@/lib/api';
import { pickBand, rememberBand } from '@/lib/current-band';
import { accountQuery, bandsQuery, songQuery, useLogout } from '@/lib/queries';
import { rootRoute, type RouterContext } from './root';

/**
 * The band on screen: the one in the URL, the one that owns the song in the
 * URL, or — on a page that belongs to neither — the last one looked at.
 */
function useCurrentBand(bands: Band[]): Band | undefined {
  const { bandId, songId } = useParams({ strict: false });
  const song = useQuery({ ...songQuery(songId ?? ''), enabled: songId !== undefined });
  const shown = bandId ?? song.data?.bandId;
  const band = bands.find(({ id }) => id === shown) ?? pickBand(bands);

  useEffect(() => {
    if (band) rememberBand(band.id);
  }, [band]);

  return band;
}

function AuthedLayout() {
  const { account } = authedRoute.useRouteContext();
  const logout = useLogout();
  const navigate = authedRoute.useNavigate();
  const bands = useQuery(bandsQuery).data ?? [];
  const band = useCurrentBand(bands);

  return (
    // One provider for the whole signed-in shell, as the companion does in
    // ExtendedApp — nothing below should nest another.
    <TooltipProvider>
      <div className="flex h-dvh flex-col">
        <Header
          email={account.email}
          bands={bands}
          band={band}
          onLogOut={async () => {
            await logout.mutateAsync();
            await navigate({ to: '/login' });
          }}
        />
        <Outlet />
      </div>
    </TooltipProvider>
  );
}

/**
 * A pathless layout: everything signed-in hangs off it, so the session check
 * and the header are written once. The content region is its Outlet, which
 * is where a left nav would be added without redrawing the header.
 */
export const authedRoute = createRoute({
  getParentRoute: () => rootRoute,
  id: 'authed',
  beforeLoad: async ({ context }: { context: RouterContext }) => {
    try {
      return { account: await context.queryClient.ensureQueryData(accountQuery) };
    } catch {
      throw redirect({ to: '/login' });
    }
  },
  component: AuthedLayout,
});
