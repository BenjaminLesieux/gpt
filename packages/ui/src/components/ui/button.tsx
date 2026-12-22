import { Button as ButtonPrimitive } from "@base-ui/react/button"
import { cva, type VariantProps } from "class-variance-authority"

import { cn } from "../../lib/utils"

// Gitarpro "Buttons": pills that lift 1px on hover and squeeze to 96% when
// pressed, on --ease-swing over a sixteenth. Colours fade over the same
// sixteenth on --ease-out, so only the movement overshoots. Icon-only sizes
// are discs; `icon-lg` with the default variant is the 44px play button.
// Icon-only buttons need an aria-label.
const buttonVariants = cva(
  "group/button inline-flex shrink-0 items-center justify-center rounded-pill border border-transparent bg-clip-padding font-sans font-bold whitespace-nowrap outline-none select-none [transition:background-color_var(--transition-fast),color_var(--transition-fast),border-color_var(--transition-fast),box-shadow_var(--transition-fast),transform_var(--duration-sixteenth)_var(--ease-swing)] hover:-translate-y-px focus-visible:shadow-focus active:not-aria-[haspopup]:translate-y-0 active:not-aria-[haspopup]:scale-96 disabled:pointer-events-none disabled:opacity-40 aria-invalid:border-destructive [&_svg]:pointer-events-none [&_svg]:shrink-0 [&_svg:not([class*='size-'])]:size-4",
  {
    variants: {
      variant: {
        // Primary: one per view, for the main action.
        default: "bg-primary text-primary-foreground hover:bg-brand-bright",
        // Routine actions on a bordered surface.
        secondary:
          "border-input bg-secondary text-secondary-foreground hover:bg-accent aria-expanded:bg-accent",
        // The secondary edge without its fill, for actions over content.
        outline:
          "border-input bg-transparent text-foreground hover:bg-secondary aria-expanded:bg-secondary",
        // Dismissive actions.
        ghost:
          "text-muted-foreground hover:bg-secondary hover:text-foreground aria-expanded:bg-secondary aria-expanded:text-foreground",
        // Destructive actions: a tint, never a solid red slab.
        destructive:
          "border-brand-border bg-brand-dim text-brand-bright hover:border-brand-bright",
        link: "text-brand-bright underline-offset-4 hover:translate-y-0 hover:underline",
      },
      size: {
        default:
          "h-8.5 gap-2 px-4 text-base in-data-[slot=button-group]:rounded-md has-data-[icon=inline-end]:pr-3 has-data-[icon=inline-start]:pl-3",
        xs: "h-6 gap-1 px-2 text-xs in-data-[slot=button-group]:rounded-md has-data-[icon=inline-end]:pr-1.5 has-data-[icon=inline-start]:pl-1.5 [&_svg:not([class*='size-'])]:size-3",
        sm: "h-7 gap-1.5 px-3 text-sm in-data-[slot=button-group]:rounded-md has-data-[icon=inline-end]:pr-2 has-data-[icon=inline-start]:pl-2",
        lg: "h-11 gap-2 px-6 text-md has-data-[icon=inline-end]:pr-5 has-data-[icon=inline-start]:pl-5",
        icon: "size-8.5",
        "icon-xs":
          "size-6 in-data-[slot=button-group]:rounded-md [&_svg:not([class*='size-'])]:size-3",
        "icon-sm": "size-7 in-data-[slot=button-group]:rounded-md",
        // The play button: a 44px disc.
        "icon-lg": "size-11 [&_svg:not([class*='size-'])]:size-4.5",
      },
    },
    defaultVariants: {
      variant: "default",
      size: "default",
    },
  }
)

function Button({
  className,
  variant = "default",
  size = "default",
  ...props
}: ButtonPrimitive.Props & VariantProps<typeof buttonVariants>) {
  return (
    <ButtonPrimitive
      data-slot="button"
      className={cn(buttonVariants({ variant, size, className }))}
      {...props}
    />
  )
}

export { Button, buttonVariants }
