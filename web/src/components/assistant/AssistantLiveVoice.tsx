import { useEffect, useRef, useState } from "react";
import { ChevronDown, Play, Square } from "lucide-react";
import { previewVoice, type CallOptions, type VoiceGroup } from "@/api/assistantLive";
import { APIError } from "@/api/client";
import { liveErrorKey } from "@/state/assistantLiveStore";
import { openSettings } from "@/state/settingsDialogStore";
import { AppPopoverContent } from "@/components/AppPopover";
import { Spinner } from "@/components/Spinner";
import { Button } from "@/components/ui/button";
import { Command, CommandEmpty, CommandGroup, CommandInput, CommandItem, CommandList } from "@/components/ui/command";
import { Popover, PopoverTrigger } from "@/components/ui/popover";
import { useI18n } from "@/i18n";

type Props = {
  token: string;
  profileID: string;
  model: CallOptions["model"];
  groups: VoiceGroup[];
  voice: string;
  onChange: (value: string) => void;
};

export function AssistantLiveVoice({ token, profileID, model, groups, voice, onChange }: Props) {
  const { t, locale } = useI18n();
  const [open, setOpen] = useState(false);
  const [preview, setPreview] = useState<"idle" | "loading" | "playing" | { error?: string }>("idle");
  const current = useRef<AbortController | null>(null);
  const samples = useRef(new Map<string, AudioBuffer>());
  const active = preview === "loading" || preview === "playing";

  useEffect(() => {
    setPreview("idle");
    return () => current.current?.abort();
  }, [model, profileID, voice, locale]);

  async function listen() {
    if (current.current) {
      current.current.abort();
      setPreview("idle");
      return;
    }
    const controller = new AbortController();
    current.current = controller;
    const { signal } = controller;
    setPreview("loading");
    let audio: AudioContext | undefined;
    signal.addEventListener("abort", () => {
      current.current = null;
      void audio?.close();
    }, { once: true });
    try {
      audio = new AudioContext();
      await audio.resume();
      if (signal.aborted) return;
      const key = JSON.stringify([profileID, model, voice, locale]);
      let buffer = samples.current.get(key);
      if (!buffer) {
        const { pcm } = await previewVoice(token, { profileID, model, voice, language: locale }, signal);
        if (signal.aborted) return;
        const frames = new Int16Array(Uint8Array.from(atob(pcm), ch => ch.charCodeAt(0)).buffer);
        buffer = audio.createBuffer(1, frames.length, 24000);
        const channel = buffer.getChannelData(0);
        for (let i = 0; i < frames.length; i++) channel[i] = frames[i] / 32768;
        samples.current.set(key, buffer);
      }
      const source = audio.createBufferSource();
      source.buffer = buffer;
      source.connect(audio.destination);
      source.onended = () => {
        if (signal.aborted) return;
        controller.abort();
        setPreview("idle");
      };
      source.start();
      setPreview("playing");
    } catch (error) {
      if (signal.aborted) return;
      controller.abort();
      setPreview({ error: error instanceof APIError ? error.code : undefined });
    }
  }

  const option = (name: string, group?: string) => <CommandItem key={name} value={name || "default"}
    keywords={group ? [group] : [t("live.voiceDefault")]} data-checked={voice === name} onSelect={() => { onChange(name); setOpen(false); }}>
    {name || t("live.voiceDefault")}
  </CommandItem>;
  return <div className="space-y-1">
    <div className="flex items-center justify-between gap-3 text-sm">
      <span>{t("live.voice")}</span>
      <div className="flex items-center gap-1">
        <Popover open={open} onOpenChange={setOpen}>
          <PopoverTrigger asChild>
            <Button variant="outline" aria-label={t("live.voice")} className="gap-2 font-normal">
              {voice || t("live.voiceDefault")}<ChevronDown className="size-4 opacity-60" />
            </Button>
          </PopoverTrigger>
          <AppPopoverContent align="end" className="w-64 p-0">
            <Command>
              <CommandInput placeholder={t("live.searchVoice")} />
              <CommandList className="max-h-[min(18rem,38vh)]">
                <CommandEmpty>{t("live.noVoice")}</CommandEmpty>
                {option("")}
                {groups.map(group => {
                  const heading = t(`live.group.${group.id}`);
                  return <CommandGroup key={group.id} heading={heading}>{group.names.map(name => option(name, heading))}</CommandGroup>;
                })}
              </CommandList>
            </Command>
          </AppPopoverContent>
        </Popover>
        <Button type="button" variant="ghost" size="sm" disabled={!profileID} onClick={() => void listen()}
          aria-label={t(active ? "live.stop" : "live.preview")}>
          {preview === "loading" ? <Spinner /> : active ? <Square className="size-3 fill-current"/> : <Play className="size-3 fill-current" />}
          {t(active ? "live.stop" : "live.preview")}
        </Button>
      </div>
    </div>
    {typeof preview === "object" && <p role="alert" className="text-xs text-destructive">
      {t(liveErrorKey(preview.error, "live.previewFailed"))}
      {preview.error === "live_credentials" && <Button variant="link" size="sm" onClick={() => openSettings("model")}>{t("live.configure")}</Button>}
    </p>}
  </div>;
}
