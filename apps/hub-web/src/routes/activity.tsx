import { Link, createRoute, redirect } from '@tanstack/react-router';
import { useTranslation } from 'react-i18next';
import { EventFeed } from '@/components/event-feed';
import { bandsQuery } from '@/lib/queries';
import { authedRoute } from './authed';

function ActivityPage() {
  const { t } = useTranslation();
  const { bandId } = activityRoute.useParams();

  return (
    <main className="flex min-h-0 flex-1 flex-col gap-5 overflow-y-auto px-4 py-8 wide:px-6">
      <div className="flex flex-wrap items-baseline justify-between gap-4">
        <h1 className="text-xl font-medium tracking-tight">{t('events.title')}</h1>
        <Link
          to="/b/$bandId"
          params={{ bandId }}
          className="rounded-sm text-sm text-muted-foreground transition-colors hover:text-foreground focus-visible:outline-2 focus-visible:outline-offset-4 focus-visible:outline-ring"
        >
          {t('songs.title')}
        </Link>
      </div>
      <EventFeed bandId={bandId} />
    </main>
  );
}

export const activityRoute = createRoute({
  getParentRoute: () => authedRoute,
  path: '/b/$bandId/activity',
  loader: async ({ context, params }) => {
    const bands = await context.queryClient.ensureQueryData(bandsQuery);
    if (!bands.some((band) => band.id === params.bandId)) {
      throw redirect({ to: '/', replace: true });
    }
  },
  remountDeps: ({ params }) => params,
  component: ActivityPage,
});
