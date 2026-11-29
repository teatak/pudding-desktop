import { useEffect, useRef, useState, type KeyboardEvent, type MouseEvent, type ToggleEvent } from "react";

export function useLocalDisclosure(defaultOpen: boolean, onOpenChange?: (open: boolean) => void) {
  const [open, setOpen] = useState(defaultOpen);
  const openRef = useRef(defaultOpen);

  useEffect(() => {
    openRef.current = defaultOpen;
    setOpen(defaultOpen);
  }, [defaultOpen]);

  function setDisclosureOpen(next: boolean) {
    if (openRef.current === next) {
      return;
    }
    openRef.current = next;
    setOpen(next);
    onOpenChange?.(next);
  }

  function handleToggle(event: ToggleEvent<HTMLDetailsElement>) {
    setDisclosureOpen(event.currentTarget.open);
  }

  function handleSummaryClick(event: MouseEvent<HTMLElement>) {
    event.preventDefault();
    setDisclosureOpen(!openRef.current);
  }

  function handleSummaryKeyDown(event: KeyboardEvent<HTMLElement>) {
    if (event.key !== "Enter" && event.key !== " ") {
      return;
    }
    event.preventDefault();
    setDisclosureOpen(!openRef.current);
  }

  return { handleSummaryClick, handleSummaryKeyDown, handleToggle, open };
}
