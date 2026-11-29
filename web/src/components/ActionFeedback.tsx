import { useCallback, useEffect, useRef, useState } from "react";
import { cn } from "@/lib/utils";

export function useActionFeedback(scope = "") {
  const [feedback, setFeedback] = useState<{ scope: string; message: string }>();
  const timer = useRef<ReturnType<typeof setTimeout>>(undefined);
  const currentScope = useRef(scope);
  currentScope.current = scope;
  useEffect(() => () => clearTimeout(timer.current), []);
  const show = useCallback((message: string) => {
    if (currentScope.current !== scope) return;
    clearTimeout(timer.current);
    setFeedback({ scope, message });
    timer.current = setTimeout(() => setFeedback(undefined), 4000);
  }, [scope]);
  return { message: feedback?.scope === scope ? feedback.message : undefined, show };
}

export function ActionFeedback({ message, className }: { message?: string; className?: string }) {
  if (!message) return null;
  return <span role="status" aria-live="polite" data-action-feedback
    className={cn("min-w-0 truncate text-xs text-muted-foreground", className)} title={message}>{message}</span>;
}
