import { useState } from 'react';
import { useNavigate } from '@tanstack/react-router';
import { ChevronsUpDownIcon } from 'lucide-react';
import { useTranslation } from 'react-i18next';
import { Button } from '@orphee/ui/button';
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuGroup,
  DropdownMenuItem,
  DropdownMenuLabel,
  DropdownMenuRadioGroup,
  DropdownMenuRadioItem,
  DropdownMenuSeparator,
  DropdownMenuTrigger,
} from '@orphee/ui/dropdown-menu';
import type { Band } from '@/lib/api';
import { RenameBandDialog } from './rename-band-dialog';

/** Which band is open, the others one press away, and its name to change. */
export function BandSwitcher({ bands, current }: { bands: Band[]; current: Band }) {
  const { t } = useTranslation();
  const navigate = useNavigate();
  const [renaming, setRenaming] = useState(false);

  return (
    <>
      <DropdownMenu>
        <DropdownMenuTrigger
          render={
            <Button
              variant="ghost"
              size="sm"
              className="min-w-0 shrink text-foreground"
            />
          }
        >
          <span className="sr-only">{t('band.current')}</span>
          <span className="max-w-60 truncate">{current.name}</span>
          <ChevronsUpDownIcon data-icon="inline-end" className="text-muted-foreground" />
        </DropdownMenuTrigger>
        <DropdownMenuContent className="w-auto max-w-80 min-w-56">
          <DropdownMenuGroup>
            <DropdownMenuLabel>{t('band.yours')}</DropdownMenuLabel>
            <DropdownMenuRadioGroup value={current.id}>
              {bands.map((band) => (
                // On the item and not the group's onValueChange, which stays
                // silent for the band already open — and from a song, that
                // band is the way back to its list.
                <DropdownMenuRadioItem
                  key={band.id}
                  value={band.id}
                  closeOnClick
                  onClick={() =>
                    void navigate({ to: '/b/$bandId', params: { bandId: band.id } })
                  }
                >
                  <span className="truncate">{band.name}</span>
                </DropdownMenuRadioItem>
              ))}
            </DropdownMenuRadioGroup>
          </DropdownMenuGroup>
          <DropdownMenuSeparator />
          <DropdownMenuItem
            onClick={() =>
              void navigate({ to: '/b/$bandId/activity', params: { bandId: current.id } })
            }
          >
            {t('events.title')}
          </DropdownMenuItem>
          {current.role === 'owner' && (
            <DropdownMenuItem onClick={() => setRenaming(true)}>
              <span className="truncate">{t('band.rename.open', { name: current.name })}</span>
            </DropdownMenuItem>
          )}
        </DropdownMenuContent>
      </DropdownMenu>

      <RenameBandDialog band={current} open={renaming} onOpenChange={setRenaming} />
    </>
  );
}
