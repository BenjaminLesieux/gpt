import { useTranslation } from 'react-i18next';
import { Monitor, Moon, Sun } from 'lucide-react';
import { Button } from '@orphee/ui/button';
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuGroup,
  DropdownMenuLabel,
  DropdownMenuRadioGroup,
  DropdownMenuRadioItem,
  DropdownMenuTrigger,
} from '@orphee/ui/dropdown-menu';
import { useTheme, type ThemePreference } from '@/lib/theme';

const ICONS = { system: Monitor, dark: Moon, light: Sun } as const;

/**
 * The theme override: follow the OS, or pin Dark stage or Daylight. Owns the
 * window's theme (it mounts `useTheme`), so it renders in every state of the
 * extended window, signed out included.
 */
export function ThemeMenu() {
  const { t } = useTranslation();
  const { preference, setPreference } = useTheme();
  const Icon = ICONS[preference];

  return (
    <DropdownMenu>
      <DropdownMenuTrigger
        render={<Button variant="ghost" size="icon-sm" aria-label={t('extended.theme.label')} />}
      >
        <Icon aria-hidden />
      </DropdownMenuTrigger>
      <DropdownMenuContent align="end">
        <DropdownMenuGroup>
          <DropdownMenuLabel>{t('extended.theme.label')}</DropdownMenuLabel>
          <DropdownMenuRadioGroup
            value={preference}
            onValueChange={(value) => setPreference(value as ThemePreference)}
          >
            {(['system', 'dark', 'light'] as const).map((option) => {
              const OptionIcon = ICONS[option];
              return (
                <DropdownMenuRadioItem key={option} value={option}>
                  <OptionIcon aria-hidden />
                  {t(`extended.theme.${option}`)}
                </DropdownMenuRadioItem>
              );
            })}
          </DropdownMenuRadioGroup>
        </DropdownMenuGroup>
      </DropdownMenuContent>
    </DropdownMenu>
  );
}
