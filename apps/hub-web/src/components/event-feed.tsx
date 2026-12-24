import type { ReactNode } from 'react';
import { useInfiniteQuery } from '@tanstack/react-query';
import { Link } from '@tanstack/react-router';
import { Trans, useTranslation } from 'react-i18next';
import { dateLocale, since } from '@orphee/ui/lib/time';
import { LoadMore, initials } from '@orphee/ui/score/history';
import { Skeleton } from '@orphee/ui/skeleton';
import { HubError, type BandEvent } from '@/lib/api';
import { eventsQuery } from '@/lib/queries';

function Name({ children }: { children?: ReactNode }) {
  return <span className="font-medium break-words text-foreground">{children}</span>;
}

/**
 * *sam@example.com moved Blackbird from Idea to Writing.* Names go in as
 * elements, never as interpolated text, which `Trans` would read for markup.
 */
export function EventSentence({ event, linked = false }: { event: BandEvent; linked?: boolean }) {
  const { t } = useTranslation();
  const { kind, data, songId } = event;

  return (
    <Trans
      i18nKey={`events.${kind}`}
      values={
        kind === 'stage_changed'
          ? { from: t(`stages.${data.from}`), to: t(`stages.${data.to}`) }
          : undefined
      }
      components={{
        who: <Name>{event.by ?? t('events.someone')}</Name>,
        old: <Name>{kind === 'song_renamed' && data.from}</Name>,
        song:
          linked && songId ? (
            <Link
              to="/songs/$songId"
              params={{ songId }}
              className="rounded-sm font-medium break-words text-foreground transition-colors hover:text-brand-bright focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-ring"
            >
              {data.name}
            </Link>
          ) : (
            <Name>{data.name}</Name>
          ),
      }}
    />
  );
}

/** Who did what, newest first: to one song, or to every song of the band. */
export function EventFeed({ bandId, songId }: { bandId: string; songId?: string }) {
  const { t, i18n } = useTranslation();
  const locale = dateLocale(i18n.language);
  const feed = useInfiniteQuery(eventsQuery(bandId, songId));
  const events = feed.data?.pages.flatMap((page) => page.events) ?? [];

  if (feed.isPending) {
    return (
      <div className="flex flex-col gap-3">
        <p role="status" className="sr-only">
          {t('events.loading')}
        </p>
        {[0, 1, 2].map((row) => (
          <Skeleton key={row} className="h-6 rounded-xs bg-card" />
        ))}
      </div>
    );
  }

  if (feed.isError && events.length === 0) {
    return (
      <p role="alert" className="border border-brand-border bg-brand-dim px-3 py-2.5 text-sm text-foreground">
        {feed.error instanceof HubError ? feed.error.message : t('events.loadFailed')}
      </p>
    );
  }

  if (events.length === 0) return <p className="text-base text-muted-foreground">{t('events.empty')}</p>;

  return (
    <div className="border border-b-0 border-border-subtle">
      <ol>
        {events.map((event) => (
          <li key={event.id} className="flex items-start gap-3 border-b border-border-subtle px-4 py-2.5">
            <span
              aria-hidden
              className="flex size-6 flex-none items-center justify-center rounded-sm border border-border bg-accent font-mono text-xs text-muted-foreground"
            >
              {event.by && initials(event.by)}
            </span>
            <p className="min-w-0 flex-1 text-sm leading-6 text-muted-foreground">
              <EventSentence event={event} linked={songId === undefined} />
            </p>
            <time
              dateTime={event.at}
              title={new Date(event.at).toLocaleString(locale)}
              className="flex-none text-sm leading-6 text-muted-foreground"
            >
              {since(new Date(event.at), locale)}
            </time>
          </li>
        ))}
      </ol>
      {feed.hasNextPage && (
        <LoadMore
          showing={t('events.showing', { loaded: events.length, total: feed.data?.pages[0].total })}
          loading={feed.isFetchingNextPage}
          labels={{ loading: t('history.loading'), loadMore: t('history.loadMore') }}
          onLoad={() => void feed.fetchNextPage()}
        />
      )}
    </div>
  );
}
