import { memo, useMemo } from "react";
import { useCodeHighlight } from "@/hooks/useCodeHighlight";
import { cn } from "@/lib/utils";

export function makeHighlightedCodeNonTabbable(html: string) {
  return html.replace(/<pre\b([^>]*)>/i, (_match, attributes: string) => {
    const attributesWithoutTabIndex = attributes.replace(
      /\s+tabindex=(?:"[^"]*"|'[^']*'|[^\s>]+)/i,
      "",
    );
    return `<pre tabindex="-1"${attributesWithoutTabIndex}>`;
  });
}

export const HighlightedCode = memo(function HighlightedCode({
  code,
  lang,
  className,
  preClassName,
}: {
  code: string;
  lang?: string;
  className?: string;
  preClassName?: string;
}) {
  const highlighted = useCodeHighlight(code, lang);
  const nonTabbableHighlighted = useMemo(
    () => (highlighted ? makeHighlightedCodeNonTabbable(highlighted) : null),
    [highlighted],
  );
  if (nonTabbableHighlighted) {
    return (
      <div
        className={cn("pudding-shiki min-w-0 max-w-full", className)}
        dangerouslySetInnerHTML={{ __html: nonTabbableHighlighted }}
      />
    );
  }
  return (
    <pre
      className={cn(
        "m-0 min-w-0 max-w-full whitespace-pre-wrap break-words font-mono",
        className,
        preClassName,
      )}
      data-lang={lang}
      tabIndex={-1}
    >
      <code>{code}</code>
    </pre>
  );
});
