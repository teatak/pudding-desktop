import { AlertDialog, AlertDialogCancel, AlertDialogContent, AlertDialogDescription, AlertDialogFooter, AlertDialogHeader, AlertDialogTitle } from "@/components/ConfirmationDialog";
import { Button } from "@/components/ui/button";
import { useI18n } from "@/i18n";

export function BrowserSiteDataClearDialog({origin, pending, failed, onClose, onConfirm}: {
  origin: string | null; pending: boolean; failed: boolean; onClose: () => void; onConfirm: () => void;
}) {
  const {t} = useI18n();
  return <AlertDialog open={origin !== null} onOpenChange={open => {if (!open && !pending) onClose();}}>
    <AlertDialogContent>
      <AlertDialogHeader>
        <AlertDialogTitle>{t("browser.siteDataConfirmTitle")}</AlertDialogTitle>
        <AlertDialogDescription className="break-words">{t("browser.siteDataConfirm", {origin: origin || "", hostname: origin ? new URL(origin).hostname : ""})}</AlertDialogDescription>
      </AlertDialogHeader>
      {failed && <p role="alert" className="text-sm text-destructive">{t("browser.siteDataClearFailed")}</p>}
      <AlertDialogFooter>
        <AlertDialogCancel disabled={pending}>{t("browser.siteDataCancel")}</AlertDialogCancel>
        <Button variant="destructive" data-site-data-action="confirm" disabled={pending} onClick={onConfirm}>{pending ? t("browser.siteDataClearing") : t("browser.siteDataClear")}</Button>
      </AlertDialogFooter>
    </AlertDialogContent>
  </AlertDialog>;
}
