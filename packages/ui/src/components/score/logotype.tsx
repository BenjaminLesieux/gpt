import type { ComponentProps } from 'react';
import { cn } from '../../lib/utils';

/**
 * The Orphée wordmark: a lyre, then the name in Space Mono bold with the `é`
 * in the brand accent. Size it with a text utility. The app icon draws the
 * same lyre: apps/companion/src-tauri/icons/icon.svg.
 */
export function Logotype({ className, ...props }: ComponentProps<'span'>) {
  return (
    <span
      data-slot="logotype"
      className={cn(
        // -0.04em is the wordmark's own spacing, tighter than tracking-tight.
        'inline-flex items-center gap-[0.35em] font-mono leading-none font-bold tracking-[-0.04em] text-foreground',
        className,
      )}
      {...props}
    >
      {/* No pointer events: the companion drags its windows by the span. */}
      <svg
        aria-hidden
        viewBox="1.5 1.5 21 21"
        className="pointer-events-none size-[1em] shrink-0"
        fill="none"
        stroke="currentColor"
        strokeWidth={2}
        strokeLinecap="round"
        strokeLinejoin="round"
      >
        <path
          className="text-brand"
          d="M9.5 8v12M12 8v12M14.5 8v12"
          strokeWidth={1.2}
          strokeLinecap="butt"
        />
        <path d="M9.5 20.5C4.5 19.5 2 14.5 5 10 6.8 7.3 6.3 3.8 3.5 3" />
        <path d="M14.5 20.5C19.5 19.5 22 14.5 19 10 17.2 7.3 17.7 3.8 20.5 3" />
        <path d="M5.5 7.5h13" />
        <path d="M9 20.5h6" strokeWidth={3} />
      </svg>
      <span className="pointer-events-none">
        Orph<span className="text-brand">é</span>e
      </span>
    </span>
  );
}
