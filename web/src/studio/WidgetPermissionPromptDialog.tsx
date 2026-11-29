import { useEffect, useRef, useState } from "react";
import { useMutation } from "@tanstack/react-query";
import {
  AlertDialog, AlertDialogAction, AlertDialogCancel, AlertDialogDescription,
  AlertDialogFooter, AlertDialogHeader, AlertDialogTitle,
} from "@/components/ConfirmationDialog";
import { SectionAlertDialogContent } from "@/components/SectionDialog";
import { desktopBridge, type WidgetPermissionPrompt } from "@/lib/desktopBridge";
import { useI18n } from "@/i18n";

export function WidgetPermissionPromptDialog() {
  const [prompt, setPrompt] = useState<WidgetPermissionPrompt | null>(null);
  useEffect(() => desktopBridge()?.widgetPermissions?.onPrompt?.(setPrompt), []);
  return prompt ? <PermissionPrompt key={prompt.id} prompt={prompt} /> : null;
}

function PermissionPrompt({ prompt }: { prompt: WidgetPermissionPrompt }) {
  const { t } = useI18n();
  const deny = useRef<HTMLButtonElement>(null);
  const reply = useMutation({ mutationFn: (decision: "granted" | "denied") =>
    desktopBridge()!.widgetPermissions!.respondToPrompt({ id: prompt.id, decision }) });
  return <AlertDialog open onOpenChange={open => { if (!open && !reply.isPending) reply.mutate("denied"); }}>
    <SectionAlertDialogContent data-widget-permission-prompt={prompt.id} className="sm:max-w-md"
      onOpenAutoFocus={event => { event.preventDefault(); deny.current?.focus(); }}>
      <AlertDialogHeader>
        <AlertDialogTitle className="break-words">{t(prompt.permission === "notifications.show" ? "studio.permissions.notificationsRequest" : "studio.permissions.request", { name: prompt.title })}</AlertDialogTitle>
        <AlertDialogDescription>{t(prompt.permission === "notifications.show" ? "studio.permissions.notificationsRequestHint" : "studio.permissions.requestHint")}</AlertDialogDescription>
      </AlertDialogHeader>
      {reply.error ? <p role="alert" className="text-sm text-destructive">{t("studio.permissions.failed")}</p> : null}
      <AlertDialogFooter>
        <AlertDialogCancel ref={deny} data-widget-permission-deny disabled={reply.isPending}
          onClick={event => { event.preventDefault(); reply.mutate("denied"); }}>{t("studio.permissions.deny")}</AlertDialogCancel>
        <AlertDialogAction data-widget-permission-allow disabled={reply.isPending}
          onClick={event => { event.preventDefault(); reply.mutate("granted"); }}>{t("studio.permissions.allow")}</AlertDialogAction>
      </AlertDialogFooter>
    </SectionAlertDialogContent>
  </AlertDialog>;
}
