import { useSortable } from "@dnd-kit/sortable";
import { CSS } from "@dnd-kit/utilities";
import { RailItem, RailItemAction } from "@/components/session-rail/RailPanelLayout";
import { StudioItemIcon } from "@/components/studio/StudioItemIcon";
import { GripVertical, X } from "lucide-react";
import { useI18n } from "@/i18n";
import type { StudioItem } from "@/contracts/studio";
import { studioItemDisplayName } from "./itemDisplayName";

export function StudioOpenedItem({ item, active, onOpen, onClose }: {
  item: StudioItem; active: boolean; onOpen: () => void; onClose: () => void;
}) {
  const { locale, t } = useI18n();
  const { setNodeRef, attributes, listeners, transform, transition } = useSortable({ id: item.id });
  const name = studioItemDisplayName(item, locale);
  return <div ref={setNodeRef} style={{ transform: CSS.Translate.toString(transform), transition }}>
    <RailItem active={active} className="gap-1.5" label={name} data-studio-list-item={item.id} aria-current={active}
      icon={<StudioItemIcon size="xs" kind={item.kind} icon={item.icon} iconColor={item.iconColor} />}
      onClick={onOpen} actions={[
        <RailItemAction key="move" {...attributes} {...listeners} tooltip={t("studio.reorder")}><GripVertical className="size-3.5" /></RailItemAction>,
        <RailItemAction key="close" tooltip={`${t("studio.closeTab")} ${name}`} onClick={onClose}><X className="size-3.5" /></RailItemAction>,
      ]} />
  </div>;
}
