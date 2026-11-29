"use client"

import { forwardRef, useCallback, useEffect, useLayoutEffect, useRef, useState, type ComponentProps, type Ref } from "react"

import { ResizableHandle } from "@/components/ui/resizable"
import { cn } from "@/lib/utils"
import { resizeTargetMinimumSize } from "@/lib/layoutConstants"

type WorkspaceResizableHandleProps = ComponentProps<typeof ResizableHandle> & {
  onCollapse?: () => void
  protectNativeGuests?: boolean
}

const workspaceHandleClass =
  "z-10 w-px bg-transparent before:absolute before:inset-y-0 before:left-1/2 before:w-px before:-translate-x-1/2 before:bg-border after:absolute after:inset-y-0 after:left-1/2 after:block after:w-2.5 after:-translate-x-1/2 after:bg-transparent after:pointer-events-auto focus-visible:before:bg-muted-foreground/70 focus-visible:ring-0 focus-visible:ring-offset-0 focus-visible:[&>div]:opacity-100 aria-[orientation=horizontal]:h-px aria-[orientation=horizontal]:w-full aria-[orientation=horizontal]:before:inset-x-0 aria-[orientation=horizontal]:before:inset-y-auto aria-[orientation=horizontal]:before:top-1/2 aria-[orientation=horizontal]:before:h-px aria-[orientation=horizontal]:before:w-full aria-[orientation=horizontal]:before:translate-x-0 aria-[orientation=horizontal]:before:-translate-y-1/2 aria-[orientation=horizontal]:after:inset-x-0 aria-[orientation=horizontal]:after:inset-y-auto aria-[orientation=horizontal]:after:left-0 aria-[orientation=horizontal]:after:top-1/2 aria-[orientation=horizontal]:after:h-2.5 aria-[orientation=horizontal]:after:w-full aria-[orientation=horizontal]:after:translate-x-0 aria-[orientation=horizontal]:after:-translate-y-1/2 [&>div]:h-8 [&>div]:w-1 [&>div]:rounded-lg [&>div]:border-0 [&>div]:bg-muted-foreground/55 [&>div]:opacity-0 [&>div]:transition-opacity hover:[&>div]:bg-muted-foreground/80 hover:[&>div]:opacity-100"

function setRef<T>(ref: Ref<T> | undefined, value: T | null) {
  if (!ref) {
    return
  }
  if (typeof ref === "function") {
    ref(value)
    return
  }
  ref.current = value
}

const WorkspaceResizableHandle = forwardRef<HTMLDivElement, WorkspaceResizableHandleProps>(
  function WorkspaceResizableHandle(
    {
      className,
      elementRef,
      onCollapse,
      protectNativeGuests = false,
      onPointerDownCapture,
      onPointerUpCapture,
      withHandle = true,
      ...props
    },
    ref
  ) {
    const pointerDownRef = useRef<{ x: number; y: number } | null>(null)
    const cleanupPointerUpRef = useRef<(() => void) | null>(null)
    const cleanupGuestDragRef = useRef<(() => void) | null>(null)
    const [element, setElement] = useState<HTMLDivElement | null>(null)
    const mergedElementRef = useCallback(
      (node: HTMLDivElement | null) => {
        setElement(node)
        setRef(ref, node)
        setRef(elementRef, node)
      },
      [elementRef, ref]
    )
    useNativeResizeTarget(element, protectNativeGuests && !props.disabled, withHandle)

    useEffect(() => () => {
      cleanupPointerUpRef.current?.()
      cleanupGuestDragRef.current?.()
    }, [])

    return (
      <ResizableHandle
        elementRef={mergedElementRef}
        className={cn(workspaceHandleClass, className)}
        withHandle={withHandle}
        onPointerDownCapture={(event) => {
          onPointerDownCapture?.(event)
          if (protectNativeGuests && !props.disabled && event.button === 0) {
            cleanupGuestDragRef.current?.()
            // Native guests live outside the panel group. Capture immediately
            // and cover them until release so the first move cannot escape.
            try {
              event.currentTarget.setPointerCapture(event.pointerId)
            } catch {
              // Forwarded pointer events rely on the full-screen shield below.
            }
            const shield = document.createElement("div")
            shield.className = "pudding-agent-console-resize-shield no-drag-region"
            shield.setAttribute("aria-hidden", "true")
            shield.style.cursor = event.currentTarget.getAttribute("aria-orientation") === "vertical" ? "ew-resize" : "ns-resize"
            document.body.appendChild(shield)
            const stop = () => {
              shield.remove()
              document.removeEventListener("pointerup", stop, true)
              document.removeEventListener("pointercancel", stop, true)
              window.removeEventListener("blur", stop)
              cleanupGuestDragRef.current = null
            }
            document.addEventListener("pointerup", stop, true)
            document.addEventListener("pointercancel", stop, true)
            window.addEventListener("blur", stop)
            cleanupGuestDragRef.current = stop
          }
          if (onCollapse && event.button === 0) {
            const pointerID = event.pointerId
            const start = { x: event.clientX, y: event.clientY }
            pointerDownRef.current = start
            cleanupPointerUpRef.current?.()

            const stop = () => {
              document.removeEventListener("pointerup", handlePointerUp, true)
              document.removeEventListener("pointercancel", stop, true)
              cleanupPointerUpRef.current = null
            }
            const handlePointerUp = (upEvent: PointerEvent) => {
              if (upEvent.pointerId !== pointerID) {
                return
              }
              stop()
              pointerDownRef.current = null
              if (Math.abs(upEvent.clientX - start.x) < 4 && Math.abs(upEvent.clientY - start.y) < 4) {
                onCollapse()
              }
            }

            document.addEventListener("pointerup", handlePointerUp, true)
            document.addEventListener("pointercancel", stop, true)
            cleanupPointerUpRef.current = stop
          }
        }}
        onPointerUpCapture={(event) => {
          onPointerUpCapture?.(event)
          pointerDownRef.current = null
        }}
        {...props}
      />
    )
  }
)

export { WorkspaceResizableHandle, useNativeResizeTarget, syncNativeResizeTargets }

const activeResizeTargetSyncs = new Set<() => void>()

function syncNativeResizeTargets() {
  activeResizeTargetSyncs.forEach(sync => sync())
}

// Native surfaces are in a root layer above the isolated application layout.
// Keep the separator in its panel group, but lift its hit target above guests.
// Forward the initial event to the real separator so its resize library, focus,
// pointer capture and drag shield continue to own the entire interaction.
function useNativeResizeTarget(
  element: HTMLDivElement | null,
  enabled: boolean,
  withHandle = true,
  targetClassName = "pudding-native-resize-target",
) {
  useLayoutEffect(() => {
    if (!element || !enabled) return
    const target = document.createElement("div")
    target.className = `${targetClassName} no-drag-region`
    target.setAttribute("aria-hidden", "true")
    element.dataset.nativeResizeTarget = "true"
    if (withHandle) target.appendChild(document.createElement("div"))
    const forward = (event: PointerEvent) => {
      event.stopPropagation()
      if (event.type === "pointerdown") event.preventDefault()
      element.dispatchEvent(new PointerEvent(event.type, event))
    }
    target.addEventListener("pointerdown", forward)
    target.addEventListener("pointermove", forward)
    target.addEventListener("dblclick", event => {
      event.stopPropagation()
      element.dispatchEvent(new MouseEvent("dblclick", event))
    })
    document.body.appendChild(target)
    let frame = 0
    const sync = () => {
      const rect = element.getBoundingClientRect()
      const visible = rect.width > 0 && rect.height > 0 && element.checkVisibility()
      target.hidden = !visible
      if (visible) {
        const vertical = element.getAttribute("aria-orientation") === "vertical"
        const size = resizeTargetMinimumSize.fine
        const style = getComputedStyle(element)
        target.dataset.orientation = vertical ? "vertical" : "horizontal"
        target.dataset.active = String(element.dataset.separator === "active" || element.matches(":focus-visible"))
        Object.assign(target.style, {
          left: `${vertical ? rect.left + (rect.width - size) / 2 : rect.left}px`,
          top: `${vertical ? rect.top : rect.top + (rect.height - size) / 2}px`,
          width: `${vertical ? size : rect.width}px`,
          height: `${vertical ? rect.height : size}px`,
          paddingTop: vertical ? style.paddingTop : "0px",
          cursor: vertical ? "ew-resize" : "ns-resize",
        })
      }
    }
    const update = () => {
      sync()
      frame = requestAnimationFrame(update)
    }
    activeResizeTargetSyncs.add(sync)
    const resizeObserver = new ResizeObserver(sync)
    resizeObserver.observe(element)
    if (element.parentElement) resizeObserver.observe(element.parentElement)
    if (element.previousElementSibling) {
      resizeObserver.observe(element.previousElementSibling)
      if (element.previousElementSibling.firstElementChild) {
        resizeObserver.observe(element.previousElementSibling.firstElementChild)
      }
    }
    if (element.nextElementSibling) resizeObserver.observe(element.nextElementSibling)
    update()
    return () => {
      cancelAnimationFrame(frame)
      activeResizeTargetSyncs.delete(sync)
      resizeObserver.disconnect()
      target.remove()
      delete element.dataset.nativeResizeTarget
    }
  }, [element, enabled, targetClassName, withHandle])
}
