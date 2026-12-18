import { useRef, useState } from "react";
import { AppTooltip } from "@/components/AppTooltip";
import { BrandIcon } from "@/components/BrandIcons";
import { Check, X } from "@/components/icons";
import { Command, CommandEmpty, CommandGroup, CommandInput, CommandItem, CommandList } from "@/components/ui/command";
import { Spinner } from "@/components/Spinner";
import { useModelCatalog } from "@/hooks/useModelCatalog";
import { useVerticalScrollMask } from "@/hooks/useVerticalScrollMask";
import { useI18n } from "@/i18n";
import { formatModelLabel } from "@/lib/model";
import { antigravityProfileID, codexProfileID, type ModelCatalogProfile } from "@/lib/modelCatalog";
import { providerBrandForModel } from "@/provider/presets";

export type CatalogModelChoice = { provider: string; model: string; label: string };

function profileBrandKey(profile?: ModelCatalogProfile) {
  if (profile?.id === codexProfileID) return "codex";
  if (profile?.localAgent) return profile.brand || "antigravity";
  return profile?.brand || profile?.displayName || profile?.id || "";
}

function modelBrandKey(id: string, displayName: string | undefined, profile?: ModelCatalogProfile) {
  return providerBrandForModel(id) || providerBrandForModel(displayName) || profileBrandKey(profile);
}

export function ModelCatalogMenu({ token, selected, onSelect, onClear, clearLabel, defaultLabel, defaultDetail, disabled, autoFocusSearch }: {
  token: string;
  selected?: { provider: string; model: string; label?: string };
  onSelect: (choice: CatalogModelChoice) => void;
  onClear: () => void;
  clearLabel: string;
  defaultLabel?: string;
  defaultDetail?: string;
  disabled?: boolean;
  autoFocusSearch?: boolean;
}) {
  const { t } = useI18n();
  const catalog = useModelCatalog(token, true, true);
  const selectedProfile = catalog.profiles.find(profile => profile.id === selected?.provider);
  const selectedModel = selectedProfile?.models.find(model => model.id === selected?.model);
  const selectedModelLabel = selected
    ? formatModelLabel(selectedModel?.id || selected.model, selectedModel?.displayName)
    : "";
  const label = selected ? selected.label || [selectedProfile?.displayName || selected.provider,
    selectedModelLabel].join(" · ") : defaultLabel;
  const [providerLabel, ...modelParts] = label?.split(" · ") ?? [];
  const profiles = catalog.profiles
    .map(profile => ({ ...profile, models: profile.models.filter(model => !model.configuration?.unavailable) }))
    .filter(profile => profile.models.length > 0);
  const showLoading = profiles.length === 0 && (
    catalog.isFetching || catalog.remoteQuery.isFetching || catalog.codex.account.isFetching || catalog.codex.models.isFetching
    || catalog.agentProfiles.isFetching || catalog.acpQueries.some(({ query }) => query.isFetching)
  );
  const failedAgent = catalog.acpQueries.find(({ query }) => query.error)?.agent;
  const loadError = catalog.error || catalog.agentProfiles.error ? t("provider.loadFailed")
    : catalog.remoteQuery.error || failedAgent?.id === antigravityProfileID ? t("picker.agentUnavailable")
    : failedAgent ? t("picker.acpCatalogUnavailable", { agent: failedAgent.displayName })
    : catalog.codex.account.error || catalog.codex.models.error ? t("codex.unavailable") : null;
  const list = useRef<HTMLDivElement>(null);
  useVerticalScrollMask(list, 16);
  const [search, setSearch] = useState({ text: "", listHeight: 0 });
  const words = search.text.trim().toLowerCase().split(/\s+/).filter(Boolean);
  return (
    <>
      <Command shouldFilter={false} label={t("picker.selectModel")} className="h-auto min-h-0"
        defaultValue={selected ? JSON.stringify([selected.provider, selected.model]) : undefined}>
        {label && (
          <div className="mx-1 mt-1 mb-0.5 flex items-center gap-1.5 rounded-md bg-muted/45 px-2 py-1 text-xs">
            {selected ? (
              <BrandIcon
                className="size-3.5 shrink-0"
                name={modelBrandKey(selected.model, selectedModel?.displayName, selectedProfile)}
                variant="mark"
              />
            ) : (
              <Check className="size-3.5 shrink-0 text-foreground" />
            )}
            <span className="min-w-0 flex-1 truncate leading-5 font-medium text-foreground" title={label}>
              {modelParts.length ? modelParts.join(" · ") : label}
            </span>
            {modelParts.length > 0 ? (
              <span className="max-w-[6rem] shrink-0 truncate text-[11px] text-muted-foreground">{providerLabel}</span>
            ) : defaultDetail ? (
              <span className="max-w-[8rem] shrink-0 truncate text-[11px] text-muted-foreground" title={defaultDetail}>
                {defaultDetail}
              </span>
            ) : null}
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
        <CommandInput autoFocus={autoFocusSearch} aria-label={t("selectionComment.searchModels")} placeholder={t("selectionComment.searchModels")}
          value={search.text} onValueChange={text => {
            // A bottom-aligned panel must not move away from the pointer while filtering.
            setSearch({ text, listHeight: text ? list.current?.clientHeight ?? 0 : 0 });
          }} />
        <CommandList ref={list} style={{ minHeight: search.listHeight }} className="mt-1 max-h-[min(18rem,45vh)]">
          {profiles.map(profile => {
            const models = profile.models.filter(model => {
              const formatted = formatModelLabel(model.id, model.displayName);
              const description = [profile.displayName, profile.id, model.displayName, formatted, model.id].join(" ").toLowerCase();
              return words.every(word => description.includes(word));
            });
            if (!models.length) return null;
            return <CommandGroup key={profile.id} heading={profile.displayName} className="**:[[cmdk-group-heading]]:px-2 **:[[cmdk-group-heading]]:py-1 **:[[cmdk-group-heading]]:text-[11px]">
              {models.map(model => {
                const formatted = formatModelLabel(model.id, model.displayName);
                return (
                  <CommandItem key={model.id} aria-label={formatted} disabled={disabled} className="h-8 gap-2 rounded-md px-2 py-1 text-xs" value={JSON.stringify([profile.id, model.id])}
                    data-checked={selected?.provider === profile.id && selected.model === model.id}
                    onSelect={() => onSelect({
                      provider: profile.id, model: model.id, label: [profile.displayName, formatted].join(" · "),
                    })}>
                    <BrandIcon className="size-3.5 shrink-0" name={modelBrandKey(model.id, model.displayName, profile)} variant="mark" />
                    <span className="min-w-0 flex-1 truncate">{formatted}</span>
                  </CommandItem>
                );
              })}
            </CommandGroup>;
          })}
          {!showLoading && (profiles.length > 0 || !loadError) && <CommandEmpty>
            {t(profiles.length ? "selectionComment.noMatchingModels" : "picker.noModels")}
          </CommandEmpty>}
        </CommandList>
      </Command>
      {showLoading && <div role="status" className="flex items-center gap-2 px-3 py-1.5 text-xs text-muted-foreground"><Spinner />{t("common.loading")}</div>}
      {loadError && <div role="status" className="px-3 py-1.5 text-xs text-muted-foreground">{loadError}</div>}
    </>
  );
}
