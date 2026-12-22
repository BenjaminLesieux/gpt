import type { ComponentProps } from 'react';
import { cn } from '../../lib/utils';

/**
 * The gpt wordmark. There is no logo file: the mark is type, Space Mono bold,
 * with the `t` in the brand accent. Size it with a text utility.
 */
export function Logotype({ className, ...props }: ComponentProps<'span'>) {
  return (
    <span
      data-slot="logotype"
      className={cn(
        // -0.04em is the wordmark's own spacing, tighter than tracking-tight.
        'font-mono leading-none font-bold tracking-[-0.04em] text-foreground',
        className,
      )}
      {...props}
    >
      gp<span className="text-brand">t</span>
    </span>
  );
}
