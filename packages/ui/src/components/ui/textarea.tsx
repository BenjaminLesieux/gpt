import * as React from "react"

import { cn } from "../../lib/utils"

function Textarea({ className, ...props }: React.ComponentProps<"textarea">) {
  return (
    <textarea
      data-slot="textarea"
      className={cn(
        "flex field-sizing-content min-h-16 w-full rounded-sm border border-input bg-card px-3 py-2 text-base leading-normal text-foreground transition-[background-color,border-color,box-shadow] duration-(--duration-sixteenth) ease-out outline-none hover:bg-popover placeholder:text-fg-3 focus-visible:border-primary focus-visible:shadow-focus disabled:cursor-not-allowed disabled:opacity-40 aria-invalid:border-destructive",
        className
      )}
      {...props}
    />
  )
}

export { Textarea }
