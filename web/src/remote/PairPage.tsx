import { useState } from "react";
import { useMutation } from "@tanstack/react-query";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Spinner } from "@/components/Spinner";
import { useI18n } from "@/i18n";
import { requestPairing } from "./client";

export function PairPage({ desktopID, initialCode, onConnected }: { desktopID: string; initialCode: string; onConnected: () => void }) {
  const { t } = useI18n();
  const [code, setCode] = useState(initialCode);
  const pairing = useMutation({
    mutationFn: () => requestPairing(desktopID, code.trim(), t("remote.defaultDeviceName")),
    onSuccess: () => { setCode(""); onConnected(); },
  });
  return <form className="m-auto grid w-full max-w-sm gap-4 p-5" onSubmit={event => { event.preventDefault(); pairing.mutate(); }}>
    <h1 className="text-xl font-semibold">{t("remote.pairTitle")}</h1>
    <p className="text-sm text-muted-foreground">{t("remote.pairHint")}</p>
    <p className="text-sm">{t("remote.scope")}</p>
    <label className="grid gap-1 text-sm">{t("remote.code")}<Input autoComplete="off" value={code} onChange={event => setCode(event.target.value)} required /></label>
    <Button disabled={pairing.isPending} type="submit">{pairing.isPending ? <Spinner /> : null}{t("remote.connect")}</Button>
    {pairing.error ? <p role="alert" className="text-sm text-destructive">{pairing.error.message}</p> : null}
  </form>;
}
