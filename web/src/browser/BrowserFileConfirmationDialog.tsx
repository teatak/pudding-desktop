import { useEffect, useRef, useState } from "react";
import {
  AlertDialog, AlertDialogAction, AlertDialogCancel, AlertDialogContent,
  AlertDialogDescription, AlertDialogFooter, AlertDialogHeader, AlertDialogTitle,
} from "@/components/ConfirmationDialog";
import { useI18n } from "@/i18n";
import { electronBrowserBridge, type BrowserFileConfirmation } from "./electronBridge";

export function BrowserFileConfirmationDialog() {
  const { t } = useI18n();
  const [prompt, setPrompt] = useState<BrowserFileConfirmation | null>(null);
  const cancelRef = useRef<HTMLButtonElement>(null);

  useEffect(() => electronBrowserBridge()?.onFileConfirmation(setPrompt), []);
  if (!prompt) return null;

  const respond = (approved: boolean) => {
    void electronBrowserBridge()?.respondToFileConfirmation({ id: prompt.id, approved });
  };
  return (
    <AlertDialog key={prompt.id} open onOpenChange={(open) => !open && respond(false)}>
      <AlertDialogContent
        data-browser-file-confirmation={prompt.id}
        onOpenAutoFocus={(event) => { event.preventDefault(); cancelRef.current?.focus(); }}
      >
        <AlertDialogHeader>
          <AlertDialogTitle>{t("project.browserLocalFileConfirmTitle")}</AlertDialogTitle>
          <AlertDialogDescription>{t("project.browserLocalFileConfirmDescription")}</AlertDialogDescription>
        </AlertDialogHeader>
        <div className="max-h-40 overflow-auto rounded-lg border bg-muted/40 p-3 font-mono text-sm break-all" data-file-path>
          {prompt.filename}
        </div>
        <AlertDialogFooter>
          <AlertDialogCancel ref={cancelRef}>{t("common.cancel")}</AlertDialogCancel>
          <AlertDialogAction onClick={(event) => { event.preventDefault(); respond(true); }}>
            {t("project.browserLocalFileOpen")}
          </AlertDialogAction>
        </AlertDialogFooter>
      </AlertDialogContent>
    </AlertDialog>
  );
}
