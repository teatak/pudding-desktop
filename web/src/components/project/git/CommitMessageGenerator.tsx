import { useState } from "react";
import { create } from "zustand";
import { persist } from "zustand/middleware";

import { AppPopoverContent } from "@/components/AppPopover";
import { AppTooltip } from "@/components/AppTooltip";
import { Command, CommandEmpty, CommandGroup, CommandInput, CommandItem, CommandList } from "@/components/ui/command";
import { Check, ChevronDown, Sparkles, X } from "@/components/icons";
import { Spinner } from "@/components/Spinner";
import { Popover, PopoverTrigger } from "@/components/ui/popover";
import { useModelCatalog } from "@/hooks/useModelCatalog";
import { useI18n } from "@/i18n";
import { cn } from "@/lib/utils";

export type CommitModel = { provider: string; model: string; label: string };
type CommitModelPreferences = {
  selections: Record<string, CommitModel>;
  select: (scope: string, choice?: CommitModel) => void;
};
const useCommitModels = create<CommitModelPreferences>()(persist(set => ({
  selections: {},
  select: (scope, choice) => set(state => {
    const selections = { ...state.selections };
    if (choice) selections[scope] = choice;
    else delete selections[scope];
    return { selections };
  }),
}), { name: "pudding.gitCommitModels" }));

function CommitModelMenu({ token, selected, onSelect, onClear }: {
  token: string;
  selected?: CommitModel;
  onSelect: (choice: CommitModel) => void;
  onClear: () => void;
}) {
  const { t } = useI18n();
  const catalog = useModelCatalog(token, true, true);
  const profiles = catalog.profiles
    .map(profile => ({ ...profile, models: profile.models.filter(model => !model.configuration?.unavailable) }))
    .filter(profile => profile.models.length > 0);
  const showLoading = profiles.length === 0 && (
    catalog.isFetching || catalog.localQuery.isFetching || catalog.codex.account.isFetching || catalog.codex.models.isFetching
  );
  const loadError = catalog.error ? "provider.loadFailed" : catalog.localQuery.error ? "picker.agentUnavailable"
    : catalog.codex.account.error || catalog.codex.models.error ? "codex.unavailable" : null;
  const [search, setSearch] = useState("");
  const words = search.trim().toLowerCase().split(/\s+/).filter(Boolean);
  return (
    <AppPopoverContent align="end" aria-label={t("picker.selectModel")} className="w-72 max-w-[90vw] gap-0 p-0">
      <Command shouldFilter={false} label={t("picker.selectModel")} className="h-auto">
        <CommandInput aria-label={t("selectionComment.searchModels")} placeholder={t("selectionComment.searchModels")}
          value={search} onValueChange={setSearch} />
        {selected ? (() => {
          const [providerLabel, ...modelParts] = selected.label.split(" · ");
          const modelLabel = modelParts.length > 0 ? modelParts.join(" · ") : selected.label;
          return (
            <div className="flex items-center gap-1.5 border-b border-border/50 bg-muted/25 px-2.5 py-1.5 text-xs">
              <Check className="size-3.5 shrink-0 text-foreground" />
              <span className="min-w-0 flex-1 truncate font-medium text-foreground" title={selected.label}>
                {modelLabel}
              </span>
              {modelParts.length > 0 ? (
                <span className="max-w-[6rem] shrink-0 truncate text-[11px] text-muted-foreground">
                  {providerLabel}
                </span>
              ) : null}
              <AppTooltip content={t("project.gitClearModel")} side="left">
                <button
                  type="button"
                  aria-label={t("project.gitClearModel")}
                  className="flex size-5 shrink-0 items-center justify-center rounded text-muted-foreground transition-colors hover:bg-interactive-hover hover:text-foreground"
                  onKeyDown={event => {
                    // Let Enter activate this button without selecting the highlighted model in Command.
                    if (event.key === "Enter") event.stopPropagation();
                  }}
                  onClick={onClear}
                >
                  <X className="size-3" />
                  <span className="sr-only">{t("project.gitClearModel")}</span>
                </button>
              </AppTooltip>
            </div>
          );
        })() : null}
        <CommandList className="max-h-[min(22rem,50vh)]">
          {profiles.map(profile => {
            const models = profile.models.filter(model => {
              const description = [profile.displayName, profile.id, model.displayName, model.id].join(" ").toLowerCase();
              return words.every(word => description.includes(word));
            });
            if (!models.length) return null;
            return <CommandGroup key={profile.id} heading={profile.displayName}>
              {models.map(model => <CommandItem key={model.id} className="ps-6" value={JSON.stringify([profile.id, model.id])}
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
    </AppPopoverContent>
  );
}

export function CommitMessageGenerator({ token, scope, disabled, generating, onGenerate }: {
  token: string;
  scope: string;
  disabled: boolean;
  generating: boolean;
  onGenerate: (choice: CommitModel) => Promise<"unavailable" | void>;
}) {
  const { t } = useI18n();
  const choice = useCommitModels(state => state.selections[scope]);
  const select = useCommitModels(state => state.select);
  const [menu, setMenu] = useState<"choose" | "generate" | null>(null);
  const pencilOpensPicker = !choice || menu === "generate";
  const generate = async (model: CommitModel) => {
    if (await onGenerate(model) === "unavailable") setMenu("generate");
  };
  const picker = menu && <CommitModelMenu token={token} selected={choice} onSelect={next => {
    setMenu(null);
    select(scope, next);
    if (!choice || menu === "generate") void generate(next);
  }} onClear={() => { select(scope); setMenu(null); }} />;
  const buttonClass =
    "flex h-5 w-5.5 cursor-default items-center justify-center text-muted-foreground transition-colors hover:bg-interactive-hover hover:text-foreground focus-visible:outline-none focus-visible:ring-1 focus-visible:ring-ring disabled:pointer-events-none disabled:opacity-50 aria-expanded:bg-interactive-hover aria-expanded:text-foreground";
  return (
    <div
      role="group"
      aria-label={t("project.gitCommitMessage")}
      className={cn(
        "group/commit-gen absolute top-1.5 right-1.5 inline-flex items-center rounded-[6px] border border-transparent bg-muted/45 text-muted-foreground transition-colors hover:border-border/60 hover:bg-muted/75",
        menu && "border-border/60 bg-muted/75",
      )}
    >
      <Popover open={menu === "generate"} onOpenChange={open => {
        if (open && choice) {
          setMenu(null);
          void generate(choice);
        } else {
          setMenu(open ? "generate" : null);
        }
      }}>
        <AppTooltip
          content={[t("project.gitGenerateCommitMessage"), choice?.label || t("picker.selectModel")].join(" · ")}
          open={menu ? false : undefined}
          side="top"
        >
          <PopoverTrigger asChild>
            <button
              type="button"
              className={cn(buttonClass, "rounded-l-[5px]")}
              disabled={disabled}
              aria-label={t("project.gitGenerateCommitMessage")}
              aria-haspopup={pencilOpensPicker ? "dialog" : undefined}
              aria-expanded={pencilOpensPicker ? menu === "generate" : undefined}
            >
              {generating ? <Spinner className="size-3" /> : <Sparkles className="size-3" />}
            </button>
          </PopoverTrigger>
        </AppTooltip>
        {menu === "generate" && picker}
      </Popover>
      <Popover open={menu === "choose"} onOpenChange={open => setMenu(open ? "choose" : null)}>
        <AppTooltip content={t("picker.selectModel")} open={menu ? false : undefined} side="top">
          <PopoverTrigger asChild>
            <button
              type="button"
              className={cn(buttonClass, "rounded-r-[5px]")}
              disabled={disabled}
              aria-label={t("picker.selectModel")}
              onKeyDown={event => { if (event.key === "ArrowDown") { event.preventDefault(); setMenu("choose"); } }}
            >
              <ChevronDown className="size-2.5" />
            </button>
          </PopoverTrigger>
        </AppTooltip>
        {menu === "choose" && picker}
      </Popover>
    </div>
  );
}
