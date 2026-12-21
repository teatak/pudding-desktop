import * as React from "react"
import { Tooltip as TooltipPrimitive } from "radix-ui"

import { cn } from "@/lib/utils"
import { FloatingLayerFocus, useFloatingLayer, useFloatingLayerHidden } from "./floating-layer"

function TooltipProvider({
  delayDuration = 0,
  ...props
}: React.ComponentProps<typeof TooltipPrimitive.Provider>) {
  return (
    <TooltipPrimitive.Provider
      data-slot="tooltip-provider"
      delayDuration={delayDuration}
      {...props}
    />
  )
}

function Tooltip({
  ...props
}: React.ComponentProps<typeof TooltipPrimitive.Root>) {
  const layer = useFloatingLayer(props, { shield: false })
  return <FloatingLayerFocus outside={layer.outside} hidden={layer.hidden}><TooltipPrimitive.Root data-slot="tooltip" {...props} open={layer.open} onOpenChange={layer.onOpenChange} /></FloatingLayerFocus>
}

function TooltipTrigger({
  ...props
}: React.ComponentProps<typeof TooltipPrimitive.Trigger>) {
  return <TooltipPrimitive.Trigger data-slot="tooltip-trigger" {...props} />
}

function TooltipContent({
  className,
  collisionPadding = 8,
  sideOffset = 6,
  children,
  ...props
}: React.ComponentProps<typeof TooltipPrimitive.Content>) {
  const hidden = useFloatingLayerHidden()
  return (
    <TooltipPrimitive.Portal>
      <TooltipPrimitive.Content
        data-slot="tooltip-content"
        collisionPadding={collisionPadding}
        hideWhenDetached
        sideOffset={sideOffset}
        className={cn(
          "pointer-events-none z-50 inline-flex w-fit max-w-[min(20rem,var(--radix-tooltip-content-available-width))] select-none items-center gap-1.5 rounded-xl wrap-anywhere border border-black/10 bg-zinc-900/95 px-3 py-1 text-xs leading-4 font-normal text-zinc-50 shadow-md backdrop-blur-sm has-[kbd]:pr-1.5 [&_kbd]:rounded-full [&_kbd]:bg-white/15 [&_kbd]:px-1.5 [&_kbd]:py-0.5 [&_kbd]:font-sans [&_kbd]:text-[11px] [&_kbd]:leading-none [&_kbd]:text-zinc-200 dark:border-white/12 dark:bg-zinc-800/95 dark:text-zinc-100 data-[state=delayed-open]:animate-in data-[state=delayed-open]:fade-in-0 data-[state=delayed-open]:duration-100 data-open:animate-in data-open:fade-in-0 data-open:duration-100",
          className
        )}
        {...props}
        hidden={hidden || props.hidden}
      >
        {children}
      </TooltipPrimitive.Content>
    </TooltipPrimitive.Portal>
  )
}

export { Tooltip, TooltipContent, TooltipProvider, TooltipTrigger }
