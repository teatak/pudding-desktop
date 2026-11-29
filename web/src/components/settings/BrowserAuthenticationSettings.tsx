import {useState} from "react";
import {useMutation,useQueryClient} from "@tanstack/react-query";
import {resetBrowserAuthentication} from "@/api/browserAuthentication";
import {queryKeys} from "@/api/queryKeys";
import {desktopBridge} from "@/lib/desktopBridge";
import {AlertDialog,AlertDialogCancel,AlertDialogContent,AlertDialogDescription,AlertDialogFooter,AlertDialogHeader,AlertDialogTitle} from "@/components/ConfirmationDialog";
import {Button} from "@/components/ui/button";
import {useI18n} from "@/i18n";

export function BrowserAuthenticationSettings() {
  const {t}=useI18n(),client=useQueryClient();
  const [open,setOpen]=useState(false);
  const reset=useMutation({mutationFn:resetBrowserAuthentication,onSuccess:()=>{
    setOpen(false);
    void client.invalidateQueries({queryKey:queryKeys.browserSiteData()});
    void client.invalidateQueries({queryKey:queryKeys.browserPermissions()});
  }});
  if(!desktopBridge()?.browserAuthentication) return <p className="text-sm text-muted-foreground">{t("browser.siteDataDesktopOnly")}</p>;
  return <div className="grid gap-3">
    <p className="text-sm text-muted-foreground">{t("browser.authResetScope")}</p>
    <div><Button variant="outline" data-browser-auth-action="reset" disabled={reset.isPending} onClick={()=>{reset.reset();setOpen(true);}}>{t("browser.authResetAction")}</Button></div>
    {reset.isSuccess && <p role="status" className="text-sm">{t("browser.authResetDone")}</p>}
    <AlertDialog open={open} onOpenChange={value=>{if(!reset.isPending)setOpen(value);}}>
      <AlertDialogContent>
        <AlertDialogHeader>
          <AlertDialogTitle>{t("browser.authResetConfirmTitle")}</AlertDialogTitle>
          <AlertDialogDescription>{t("browser.authResetConfirm")}</AlertDialogDescription>
        </AlertDialogHeader>
        {reset.isError && <p role="alert" className="text-sm text-destructive">{t("browser.authResetFailed")}</p>}
        <AlertDialogFooter>
          <AlertDialogCancel disabled={reset.isPending}>{t("browser.siteDataCancel")}</AlertDialogCancel>
          <Button variant="destructive" data-browser-auth-action="confirm" disabled={reset.isPending} onClick={()=>reset.mutate()}>{t(reset.isPending?"browser.authResetPending":"browser.authResetAction")}</Button>
        </AlertDialogFooter>
      </AlertDialogContent>
    </AlertDialog>
  </div>;
}
