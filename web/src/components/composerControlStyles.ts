export const composerShellClassName =
  "pudding-composer-shell relative rounded-[var(--pudding-composer-radius)] border border-border/80 bg-card transition-[border-color,box-shadow] focus-within:border-border dark:border-white/[0.11] dark:bg-muted dark:focus-within:border-white/[0.18]";

export const composerSendButtonClassName =
  "rounded-full !bg-foreground !text-background hover:!bg-foreground/85 disabled:!bg-control-disabled disabled:!text-background disabled:opacity-100 disabled:shadow-none";

export const composerMenuShadowClassName = "shadow-[var(--menu-shadow)]";

export const composerSuggestionPanelClassName =
  `pudding-composer-suggestion left-4 mb-1 rounded-xl border bg-card text-card-foreground ${composerMenuShadowClassName}`;

export const composerAttachmentRemoveStateClassName =
  "transition-colors hover:bg-destructive hover:text-destructive-foreground active:bg-destructive/85";

export const composerAttachmentChipClassName =
  "relative inline-flex h-10 max-w-full items-center gap-1.5 rounded-full border border-border/70 bg-card px-2.5 text-sm whitespace-nowrap shadow-sm dark:bg-interactive-hover";

export const composerAttachmentRevealClassName =
  "transition-colors hover:bg-item-hover focus-within:bg-item-hover dark:hover:bg-interactive-pressed dark:focus-within:bg-interactive-pressed";

export const composerAttachmentChipRemoveClassName =
  `relative grid size-4 shrink-0 place-items-center rounded-full bg-foreground text-background shadow-sm after:absolute after:-inset-1 focus-visible:ring-2 focus-visible:ring-ring/50 focus-visible:outline-none ${composerAttachmentRemoveStateClassName}`;

export const composerImageAttachmentRemoveClassName =
  "absolute top-0.5 right-0.5 z-10 grid size-4 place-items-center rounded-full bg-foreground text-background shadow-md ring-1 ring-background/70 after:absolute after:-inset-1 focus-visible:ring-2 focus-visible:ring-ring/50 focus-visible:outline-none";
