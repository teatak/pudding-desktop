import { useEffect } from "react";
import { useNavigate } from "@tanstack/react-router";
import { useQueryClient } from "@tanstack/react-query";
import { listStudioMounts } from "@/api/client";
import { queryKeys } from "@/api/queryKeys";
import { desktopBridge } from "@/lib/desktopBridge";
import { toast } from "@/lib/notifications";
import { useI18n } from "@/i18n";
import { openStudioReveal } from "@/state/studioRevealStore";

export function WidgetNotificationEvents({ token }: { token: string }) {
  const navigate = useNavigate({ from: "/" });
  const client = useQueryClient();
  const { t } = useI18n();
  useEffect(() => desktopBridge()?.widgetNotifications?.onClicked(({ itemID, sessionID }) => {
    const open = async () => {
      if (sessionID === "library") {
        await navigate({ to: "/", search: { view: "studio", item: itemID } });
        return;
      }
      const mounts = await client.fetchQuery({ queryKey: queryKeys.studioMounts(sessionID), queryFn: () => listStudioMounts(token, sessionID), staleTime: 0 });
      const mount = mounts.items.find(item => item.itemID === itemID && item.visible);
      if (!mount) throw new Error(t("studio.openFailed"));
      await navigate({ to: "/", search: previous =>
        ("session" in previous && previous.session === sessionID) || ("split" in previous && previous.split === sessionID) ? previous : { session: sessionID } });
      openStudioReveal(sessionID, mount.id);
    };
    void open().catch(() => toast.error(t("studio.openFailed")));
  }), [token, client, navigate, t]);
  return null;
}
