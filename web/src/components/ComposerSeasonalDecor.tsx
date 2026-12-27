import { useEffect, useState } from "react";

import { ComposerChristmasDecor } from "@/components/ComposerChristmasDecor";
import { ComposerNewYearDecor } from "@/components/ComposerNewYearDecor";
import { X } from "@/components/icons";
import { useI18n } from "@/i18n";
import { composerSeason } from "@/lib/assistantSeasonal";
import { useSeasonalDecorStore } from "@/state/seasonalDecorStore";

export function ComposerSeasonalDecor() {
  const { t } = useI18n();
  const enabled = useSeasonalDecorStore((state) => state.enabled);
  const setEnabled = useSeasonalDecorStore((state) => state.setEnabled);
  const [season, setSeason] = useState(composerSeason);

  useEffect(() => {
    let timer = 0;
    function scheduleNextDay() {
      window.clearTimeout(timer);
      const now = new Date();
      const midnight = new Date(now.getFullYear(), now.getMonth(), now.getDate() + 1);
      timer = window.setTimeout(refresh, midnight.getTime() - now.getTime());
    }
    function refresh() {
      setSeason(composerSeason());
      scheduleNextDay();
    }
    scheduleNextDay();
    window.addEventListener("focus", refresh);
    document.addEventListener("visibilitychange", refresh);
    return () => {
      window.clearTimeout(timer);
      window.removeEventListener("focus", refresh);
      document.removeEventListener("visibilitychange", refresh);
    };
  }, []);

  if (!enabled || !season) return null;
  return (
    <div className="contents" data-composer-season={season.holiday}>
      {season.holiday === "newYear" ? <ComposerNewYearDecor year={season.year} /> : <ComposerChristmasDecor />}
      <div className="pudding-composer-decor-dismiss">
        <button
          type="button"
          className="inline-flex items-center gap-1 rounded-full border border-border/70 bg-background/92 px-2 py-0.5 text-[11px] leading-4 text-muted-foreground shadow-xs backdrop-blur-xs transition-colors hover:border-border hover:bg-background hover:text-foreground focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-ring"
          onClick={() => setEnabled(false)}
        >
          <span>{t("composer.hideSeasonalDecor")}</span>
          <X className="size-3" aria-hidden="true" />
        </button>
      </div>
    </div>
  );
}
