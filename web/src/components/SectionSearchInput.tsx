import { useRef, type ComponentProps } from "react";
import { Search, X } from "@/components/icons";
import { InputGroup, InputGroupAddon, InputGroupButton, InputGroupInput } from "@/components/ui/input-group";
import { useI18n } from "@/i18n";
import { cn } from "@/lib/utils";

export function SectionSearchInput({ value, onValueChange, onKeyDown, className, ...props }: Omit<ComponentProps<"input">, "value" | "onChange"> & {
  value: string;
  onValueChange: (value: string) => void;
}) {
  const { t } = useI18n();
  const inputRef = useRef<HTMLInputElement>(null);
  return (
    <InputGroup className={cn("h-9 w-[clamp(8rem,18cqw,12rem)] max-w-full border-border/70 bg-muted/35 dark:bg-muted/35", className)}>
      <InputGroupAddon><Search aria-hidden="true" /></InputGroupAddon>
      <InputGroupInput
        {...props}
        ref={inputRef}
        type="search"
        autoComplete="off"
        className="[&::-webkit-search-cancel-button]:appearance-none"
        value={value}
        onChange={event => onValueChange(event.target.value)}
        onKeyDown={event => {
          onKeyDown?.(event);
          if (!event.defaultPrevented && !event.nativeEvent.isComposing && event.key === "Escape" && value) {
            event.preventDefault();
            event.stopPropagation();
            onValueChange("");
          }
        }}
      />
      {value ? <InputGroupAddon align="inline-end">
        <InputGroupButton size="icon-xs" aria-label={t("workspace.clearSearch")} onClick={() => {
          onValueChange("");
          inputRef.current?.focus();
        }}><X aria-hidden="true" /></InputGroupButton>
      </InputGroupAddon> : null}
    </InputGroup>
  );
}
