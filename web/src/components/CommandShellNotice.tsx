import { CircleAlert } from "@/components/icons";
import { useEffect, useState } from "react";

import { Button } from "@/components/ui/button";
import { useCommandShellStatus } from "@/hooks/useCommandShellStatus";
import { useI18n } from "@/i18n";
import { installDesktopPowerShell } from "@/lib/desktopBridge";
import { useCommandShellStore } from "@/state/commandShellStore";
import { isWindowsShell } from "@/state/shell";

// The composer owns this notice so collapsing or scrolling past a failed tool
// cannot hide it. Installation state always comes from the daemon.
export function CommandShellInstallNotice({ required, token }: { required: boolean; token: string }) {
  const { t } = useI18n();
  const status = useCommandShellStatus(token, required);
  const install = useCommandShellStore((state) => state.install);
  const installStarted = useCommandShellStore((state) => state.installStarted);
  const installFinished = useCommandShellStore((state) => state.installFinished);
  const [failed, setFailed] = useState(false);
  useEffect(() => {
    if (status.data?.state !== "installed") return;
    if (install) installFinished();
    setFailed(false);
  }, [install, installFinished, status.data?.state]);
  if (typeof document === "undefined" || !isWindowsShell() || status.data?.state !== "missing") return null;
  const message = failed
    ? t("commandShell.installFailed")
    : install?.method === "winget"
      ? t("commandShell.installing")
      : install?.method === "guide"
        ? t("commandShell.guideOpened")
        : t("commandShell.missing");
  const start = async () => {
    const started = await installDesktopPowerShell();
    setFailed(!started);
    if (started) installStarted(started);
  };
  return (
    <div role="status" data-command-shell-notice className="mb-2 flex items-start gap-2 rounded-lg border border-warning/30 bg-background px-3 py-2 text-xs text-warning">
      <CircleAlert className="mt-0.5 size-3.5 shrink-0" />
      <span className="min-w-0 flex-1 break-words">{message}</span>
      <Button type="button" variant="outline" size="xs" className="shrink-0" onClick={() => void start()}>
        {t("commandShell.install")}
      </Button>
    </div>
  );
}
