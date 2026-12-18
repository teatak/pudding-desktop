import { useState } from "react";
import { Plus, Trash } from "@/components/icons";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { useI18n } from "@/i18n";
import { agyCompactEnv, type AgentPreset } from "@/lib/agentPresets";
import { SETTINGS_CARD_CLASS, SettingsToggleRow } from "./shared";

export type EnvRow = { key: string; value: string; custom?: boolean };

const thresholds = ["", "70%", "80%", "90%"];

// Off leaves the process environment alone. In particular, QODER_MCP_LAZY=0
// does not disable lazy loading. Keep unrecognized saved values editable.
const toggles: Record<string, { key: string; value: string; label: string }> = {
  claude: { key: "DISABLE_AUTOUPDATER", value: "1", label: "agents.noUpdates" },
  copilot: { key: "COPILOT_AUTO_UPDATE", value: "false", label: "agents.noUpdates" },
  kimi: { key: "KIMI_CLI_NO_AUTO_UPDATE", value: "1", label: "agents.noUpdates" },
  opencode: { key: "OPENCODE_DISABLE_AUTOUPDATE", value: "true", label: "agents.noUpdates" },
  qwen: { key: "QWEN_USAGE_STATISTICS_ENABLED", value: "false", label: "agents.noUsageStats" },
  qoder: { key: "QODER_MCP_LAZY", value: "1", label: "agents.lazyMCP" },
};

export function AgentEnvironment({ preset, rows, disabled, onChange }: {
  preset?: AgentPreset;
  rows: EnvRow[];
  disabled: boolean;
  onChange: (rows: EnvRow[]) => void;
}) {
  const { t } = useI18n();
  const agy = preset?.command === "agy";
  const toggle = preset && toggles[preset.brand === "qoder-cn" ? "qoder" : preset.brand];
  const key = agy ? agyCompactEnv : toggle?.key;
  const bound = rows.find(row => !row.custom && row.key === key && (agy || row.value === toggle?.value));
  const custom = rows.filter(row => row !== bound);
  const [editingThreshold, setEditingThreshold] = useState(false);
  const threshold = bound?.value ?? "";
  const customThreshold = editingThreshold || !thresholds.includes(threshold);
  function setOverride(key: string, value: string) {
    onChange(value ? [{ key, value }, ...custom] : custom);
  }
  function edit(row: EnvRow, patch: Partial<EnvRow>) {
    onChange(rows.map(item => item === row ? { ...item, ...patch, custom: true } : item));
  }
  return (
    <div className="grid min-w-0 gap-2">
      {agy && (
        <div className={SETTINGS_CARD_CLASS}>
          <div className="grid gap-2 p-3">
            <span id="agy-threshold-label" className="text-sm font-medium">{t("agents.agyAutoThreshold")}</span>
            <div role="group" aria-labelledby="agy-threshold-label" className="flex flex-wrap items-center gap-1.5">
              {[...thresholds, "custom"].map(value => {
                const selected = customThreshold ? value === "custom" : value === threshold;
                return (
                  <Button key={value} type="button" size="sm" variant={selected ? "default" : "outline"}
                    aria-pressed={selected} data-agent-threshold={value} disabled={disabled}
                    onClick={() => {
                      setEditingThreshold(value === "custom");
                      if (value !== "custom") setOverride(agyCompactEnv, value);
                    }}>
                    {value === "custom" ? t("provider.custom") : value || t("agents.inherit")}
                  </Button>
                );
              })}
              {customThreshold && <Input id={agyCompactEnv} data-agent-field="threshold" aria-labelledby="agy-threshold-label"
                className="h-7 w-28 min-w-24 flex-1 font-mono text-xs" autoFocus={editingThreshold}
                disabled={disabled} spellCheck={false} placeholder="800K" value={threshold}
                onChange={event => {
                  setEditingThreshold(true);
                  setOverride(agyCompactEnv, event.target.value);
                }} />}
            </div>
            <p className="text-xs leading-4 text-muted-foreground">{t("agents.agyAutoThresholdDesc", { examples: "800K / 800000" })}</p>
          </div>
        </div>
      )}
      {toggle && !custom.some(row => row.key === toggle.key) && (
        <div className={SETTINGS_CARD_CLASS} title={toggle.key + "=" + toggle.value}>
          <SettingsToggleRow id={toggle.key} disabled={disabled} checked={!!bound} label={t(toggle.label)}
            description={t("agents.toggleHint")} onChange={on => setOverride(toggle.key, on ? toggle.value : "")} />
        </div>
      )}
      <div className={SETTINGS_CARD_CLASS}>
        <div className="grid min-w-0 gap-2 p-3">
          <div className="flex items-center justify-between gap-2">
            <span className="text-sm font-medium">{t("agents.env")}</span>
            <Button type="button" size="xs" variant="outline" disabled={disabled} data-agent-action="add-env"
              onClick={() => onChange([...rows, { key: "", value: "", custom: true }])}>
              <Plus />{t("agents.addEnv")}
            </Button>
          </div>
          {custom.map((row, index) => (
            <div key={index} className="grid min-w-0 grid-cols-[minmax(0,2fr)_minmax(0,3fr)_auto] items-center gap-2">
              <Input data-agent-field="env-key" className="min-w-0 font-mono text-xs" spellCheck={false} autoCapitalize="off"
                autoFocus={row.custom && !row.key && !row.value} disabled={disabled} placeholder={t("agents.envKey")} aria-label={t("agents.envKey")}
                value={row.key} onChange={event => edit(row, { key: event.target.value })} />
              <Input data-agent-field="env-value" className="min-w-0 font-mono text-xs" spellCheck={false} autoCapitalize="off"
                disabled={disabled} placeholder={t("agents.envValue")} aria-label={t("agents.envValue")}
                value={row.value} onChange={event => edit(row, { value: event.target.value })} />
              <Button type="button" size="icon-sm" variant="ghost" disabled={disabled} data-agent-action="remove-env"
                aria-label={t("common.delete") + " " + row.key} onClick={() => onChange(rows.filter(item => item !== row))}>
                <Trash />
              </Button>
            </div>
          ))}
          <p className="text-xs leading-4 text-muted-foreground">{t("agents.envHint")}</p>
        </div>
      </div>
    </div>
  );
}
