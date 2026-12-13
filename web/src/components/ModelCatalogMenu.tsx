import { useRef, useState } from "react";
import { AppTooltip } from "@/components/AppTooltip";
import { Check, X } from "@/components/icons";
import { Command, CommandEmpty, CommandGroup, CommandInput, CommandItem, CommandList } from "@/components/ui/command";
import { Spinner } from "@/components/Spinner";
import { useModelCatalog } from "@/hooks/useModelCatalog";
import { useI18n } from "@/i18n";

export type CatalogModelChoice = { provider: string; model: string; label: string };

export function ModelCatalogMenu({ token, selected, onSelect, onClear, clearLabel, defaultLabel, disabled }: {
  token: string;
  selected?: { provider: string; model: string; label?: string };
  onSelect: (choice: CatalogModelChoice) => void;
  onClear: () => void;
  clearLabel: string;
  defaultLabel?: string;
  disabled?: boolean;
}) {
  const { t } = useI18n();
  const catalog = useModelCatalog(token, true, true);
  const selectedProfile = catalog.profiles.find(profile => profile.id === selected?.provider);
  const selectedModel = selectedProfile?.models.find(model => model.id === selected?.model);
  const label = selected ? selected.label || [selectedProfile?.displayName || selected.provider,
    selectedModel?.displayName || selected.model].join(" · ") : defaultLabel;
  const [providerLabel, ...modelParts] = label?.split(" · ") ?? [];
  const profiles = catalog.profiles
    .map(profile => ({ ...profile, models: profile.models.filter(model => !model.configuration?.unavailable) }))
    .filter(profile => profile.models.length > 0);
  const showLoading = profiles.length === 0 && (
    catalog.isFetching || catalog.localQuery.isFetching || catalog.codex.account.isFetching || catalog.codex.models.isFetching
  );
  const loadError = catalog.error ? "provider.loadFailed" : catalog.localQuery.error ? "picker.agentUnavailable"
    : catalog.codex.account.error || catalog.codex.models.error ? "codex.unavailable" : null;
  const list = useRef<HTMLDivElement>(null);
  const [search, setSearch] = useState({ text: "", listHeight: 0 });
  const words = search.text.trim().toLowerCase().split(/\s+/).filter(Boolean);
  return (
    <>
      <Command shouldFilter={false} label={t("picker.selectModel")} className="h-auto min-h-0"
        defaultValue={selected ? JSON.stringify([selected.provider, selected.model]) : undefined}>
        <CommandInput aria-label={t("selectionComment.searchModels")} placeholder={t("selectionComment.searchModels")}
          value={search.text} onValueChange={text => {
            // A bottom-aligned panel must not move away from the pointer while filtering.
            setSearch({ text, listHeight: text ? list.current?.clientHeight ?? 0 : 0 });
          }} />
        {label && (
          <div className="flex items-center gap-1.5 border-b border-border/50 bg-muted/25 px-2.5 py-1.5 text-xs">
            <Check className="size-3.5 shrink-0 text-foreground" />
            <span className="min-w-0 flex-1 truncate leading-5 font-medium text-foreground" title={label}>
              {modelParts.length ? modelParts.join(" · ") : label}
            </span>
            {modelParts.length > 0 && (
              <span className="max-w-[6rem] shrink-0 truncate text-[11px] text-muted-foreground">{providerLabel}</span>
            )}
            {selected && <AppTooltip content={clearLabel} side="left">
              <button
                type="button"
                aria-label={clearLabel}
                disabled={disabled}
                className="flex size-5 shrink-0 items-center justify-center rounded text-muted-foreground transition-colors hover:bg-interactive-hover hover:text-foreground"
                onKeyDown={event => {
                  // Enter on this button must not select the highlighted model in Command.
                  if (event.key === "Enter") event.stopPropagation();
                }}
                onClick={onClear}
              >
                <X className="size-3" />
                <span className="sr-only">{clearLabel}</span>
              </button>
            </AppTooltip>}
          </div>
        )}
        <CommandList ref={list} style={{ minHeight: search.listHeight }} className="max-h-[min(22rem,50vh)]">
          {profiles.map(profile => {
            const models = profile.models.filter(model => {
              const description = [profile.displayName, profile.id, model.displayName, model.id].join(" ").toLowerCase();
              return words.every(word => description.includes(word));
            });
            if (!models.length) return null;
            return <CommandGroup key={profile.id} heading={profile.displayName}>
              {models.map(model => <CommandItem key={model.id} disabled={disabled} className="ps-6" value={JSON.stringify([profile.id, model.id])}
                data-checked={selected?.provider === profile.id && selected.model === model.id}
                onSelect={() => onSelect({
                  provider: profile.id, model: model.id, label: [profile.displayName, model.displayName || model.id].join(" · "),
                })}>
                {model.displayName || model.id}
              </CommandItem>)}
            </CommandGroup>;
          })}
          {!showLoading && (profiles.length > 0 || !loadError) && <CommandEmpty>
            {t(profiles.length ? "selectionComment.noMatchingModels" : "picker.noModels")}
          </CommandEmpty>}
        </CommandList>
      </Command>
      {showLoading && <div role="status" className="flex items-center gap-2 px-3 py-1.5 text-xs text-muted-foreground"><Spinner />{t("common.loading")}</div>}
      {loadError && <div role="status" className="px-3 py-1.5 text-xs text-muted-foreground">{t(loadError)}</div>}
    </>
  );
}
