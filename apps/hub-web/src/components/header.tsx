import { useState } from 'react';
import { useQuery } from '@tanstack/react-query';
import { Link } from '@tanstack/react-router';
import { useTranslation } from 'react-i18next';
import { Button } from '@orphee/ui/button';
import { Logotype } from '@orphee/ui/score/logotype';
import { Separator } from '@orphee/ui/separator';
import type { Band } from '@/lib/api';
import { bandMembersQuery, useCreateInvite } from '@/lib/queries';
import { BandSwitcher } from './band-switcher';
import { InviteDialog } from './invite-dialog';
import { MemberAvatars } from './member-avatars';

/**
 * The signed-in shell. Content starts below it, so a left nav can be added
 * later by splitting the region underneath rather than redrawing this.
 */
export function Header({
  email,
  bands,
  band,
  onLogOut,
}: {
  email: string;
  bands: Band[];
  /** The one on screen. Absent only until the list has loaded. */
  band: Band | undefined;
  onLogOut: () => void;
}) {
  const { t } = useTranslation();

  return (
    <header className="flex h-14 flex-none items-center justify-between gap-4 border-b border-border-subtle px-4 sm:px-6">
      <div className="flex min-w-0 items-center gap-2">
        {/* The way back. /credentials is otherwise a dead end — its only exit is
            the button that says the token has been pasted, which is a lie if it
            hasn't been. */}
        <Link
          to="/"
          aria-label={t('common.yourSongs')}
          className="rounded-sm focus-visible:outline-2 focus-visible:outline-offset-4 focus-visible:outline-ring"
        >
          <Logotype className="text-md" />
        </Link>
        {band && (
          <>
            <span aria-hidden className="pl-1 text-fg-3">
              /
            </span>
            <BandSwitcher bands={bands} current={band} />
          </>
        )}
      </div>
      <div className="flex min-w-0 items-center gap-2 sm:gap-4">
        {band && <BandPeople band={band} />}
        <Separator orientation="vertical" className="hidden h-5 self-center bg-border-subtle data-vertical:self-center sm:block" />
        <span className="hidden min-w-0 truncate font-mono text-sm text-muted-foreground lg:inline">
          {email}
        </span>
        <Button variant="ghost" size="sm" onClick={onLogOut}>
          {t('auth.logOut')}
        </Button>
      </div>
    </header>
  );
}

/** Who is in the band, and the way to add someone. */
function BandPeople({ band }: { band: Band }) {
  const { t } = useTranslation();
  const people = useQuery(bandMembersQuery(band.id));
  // The band being invited to, not a boolean: it is what the invite is minted
  // against.
  const [inviting, setInviting] = useState<Band | null>(null);
  const invite = useCreateInvite();

  return (
    <div className="flex flex-none items-center gap-3">
      <div className="hidden md:block">
        <MemberAvatars members={people.data?.members ?? []} />
      </div>
      <Button variant="outline" size="sm" onClick={() => setInviting(band)}>
        {t('band.invite')}
        <span className="sr-only">{t('band.inviteFor', { name: band.name })}</span>
      </Button>

      <InviteDialog
        band={inviting}
        onOpenChange={() => {
          setInviting(null);
          // The link is spent as far as this dialog is concerned: reopening
          // mints a new one, and showing the old one meanwhile would be a
          // code the inviter may already have pasted somewhere.
          invite.reset();
        }}
        onInvite={invite.mutateAsync}
        invite={invite.data ?? null}
        minting={invite.isPending}
        error={invite.error}
      />
    </div>
  );
}
