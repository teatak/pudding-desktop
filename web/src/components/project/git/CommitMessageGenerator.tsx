import { useState } from "react";
import { create } from "zustand";
import { persist } from "zustand/middleware";

import { AppPopoverContent } from "@/components/AppPopover";
import { ModelCatalogMenu, useCatalogChoiceLabels, type CatalogModelChoice } from "@/components/ModelCatalogMenu";
import { AppTooltip } from "@/components/AppTooltip";
import { ChevronDown, Sparkles } from "@/components/icons";
import { Spinner } from "@/components/Spinner";
import { Popover, PopoverTrigger } from "@/components/ui/popover";
import { codexAccountLabel, useCodexAccount } from "@/hooks/useCodexAccount";
import { useI18n } from "@/i18n";
import { cn } from "@/lib/utils";

export type CommitModel = CatalogModelChoice;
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
  return (
    <AppPopoverContent align="end" aria-label={t("picker.selectModel")} className="w-72 max-w-[90vw] gap-0 p-0">
      <ModelCatalogMenu autoFocusSearch token={token} selected={selected} onSelect={onSelect} onClear={onClear}
        clearLabel={t("project.gitClearModel")} />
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
  const accounts = useCodexAccount(token, Boolean(choice?.codexAccountID)).data?.accounts;
  const account = accounts?.find(item => item.id === choice?.codexAccountID);
  const choiceLabel = [useCatalogChoiceLabels(choice)?.full, account && accounts && codexAccountLabel(account, accounts)].filter(Boolean).join(" · ");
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
        "pudding-round-group group/commit-gen absolute top-1.5 right-1.5 inline-flex items-center border border-transparent bg-muted/45 text-muted-foreground transition-colors hover:border-border/60 hover:bg-muted/75",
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
          content={[t("project.gitGenerateCommitMessage"), choiceLabel || t("picker.selectModel")].join(" · ")}
          open={menu ? false : undefined}
          side="top"
        >
          <PopoverTrigger asChild>
            <button
              type="button"
              className={cn(buttonClass, "rounded-l-full")}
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
              className={cn(buttonClass, "rounded-r-full")}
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
