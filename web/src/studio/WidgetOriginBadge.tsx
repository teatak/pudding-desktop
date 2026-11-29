import { StatusBadge } from "@/components/StatusBadge";
import type { StudioItem } from "@/contracts/studio";
import { useI18n } from "@/i18n";

// Provenance is independent of the editable name, including existing same-name copies.
export function WidgetOriginBadge({
  item,
}: {
  item: Pick<StudioItem, "origin">;
}) {
  const { t } = useI18n();
  if (!item.origin?.copy) return null;
  return (
    <StatusBadge data-widget-origin="copy">
      {t("studio.hub.copyLabel")}
    </StatusBadge>
  );
}
