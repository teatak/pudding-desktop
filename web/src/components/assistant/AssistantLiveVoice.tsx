import { useEffect, useRef, useState } from "react";
import { ChevronDown, Play, Square } from "lucide-react";
import { liveProvider, previewVoice, voicePreviewKey, type CallOptions, type VoiceGroup } from "@/api/assistantLive";
import { APIError } from "@/api/client";
import { liveErrorKey } from "@/state/assistantLiveStore";
import { openSettings } from "@/state/settingsDialogStore";
import { AppPopoverContent } from "@/components/AppPopover";
import { AppSelectContent, AppSelectItem } from "@/components/AppSelectContent";
import { Spinner } from "@/components/Spinner";
import { Button } from "@/components/ui/button";
import { Command, CommandEmpty, CommandGroup, CommandInput, CommandItem, CommandList } from "@/components/ui/command";
import { Popover, PopoverTrigger } from "@/components/ui/popover";
import { Select, SelectTrigger, SelectValue } from "@/components/ui/select";
import { useI18n } from "@/i18n";
import { voiceDisplayName, voiceGender } from "@/lib/liveVoices";
import { cn } from "@/lib/utils";

type Props = {
  token: string;
  profileID: string;
  model: CallOptions["model"];
  groups: VoiceGroup[];
  voice: string;
  followAppearance?: boolean;
  unsupported?: boolean;
  onChange: (value: string) => void;
};

function VoiceMenu({ model, groups, voice, followAppearance, onChange }: Omit<Props, "profileID" | "token">) {
  const { t, locale } = useI18n();
  const languages = liveProvider(model) === "openai" ? new Intl.DisplayNames([locale], { type: "language" }) : null;
  const category = t(languages ? "language.label" : "live.useCase");
  const groupName = (id: string) => languages ? languages.of(id) ?? id : t(`live.group.${id}`);
  const [gender, setGender] = useState("all");
  const [filter, setFilter] = useState("all");
  return <Command>
    <CommandInput placeholder={t("live.searchVoice")} />
    <div className="mt-2 flex gap-2 px-1" onKeyDown={event => event.stopPropagation()}>
      <Select value={gender} onValueChange={setGender}>
        <SelectTrigger size="sm" aria-label={t("live.gender")} className="min-w-0 shrink-0 text-xs"><SelectValue /></SelectTrigger>
        <AppSelectContent>
          <AppSelectItem value="all">{t("live.gender")}</AppSelectItem>
          <AppSelectItem value="male">{t("live.male")}</AppSelectItem>
          <AppSelectItem value="female">{t("live.female")}</AppSelectItem>
        </AppSelectContent>
      </Select>
      <Select value={filter} onValueChange={setFilter}>
        <SelectTrigger size="sm" aria-label={category} className="min-w-0 flex-1 text-xs"><SelectValue /></SelectTrigger>
        <AppSelectContent>
          <AppSelectItem value="all">{category}</AppSelectItem>
          {groups.map(group => <AppSelectItem value={group.id} key={group.id}>{groupName(group.id)}</AppSelectItem>)}
        </AppSelectContent>
      </Select>
    </div>
    <CommandList className="mt-1.5 max-h-[min(18rem,38vh)]">
      <CommandEmpty>{t("live.noVoice")}</CommandEmpty>
      {followAppearance !== undefined && gender === "all" && filter === "all" &&
        <CommandItem value="default" keywords={[t("live.voiceDefault")]} data-checked={followAppearance} onSelect={() => onChange("")}>
          {t("live.voiceDefault")}
          {followAppearance && <span className="truncate text-xs text-muted-foreground">{voiceDisplayName(voice)}</span>}
        </CommandItem>}
      {groups.map(group => {
        if (filter !== "all" && group.id !== filter) return null;
        const names = group.names.filter(name => gender === "all" || gender === voiceGender[name]);
        if (!names.length) return null;
        const heading = groupName(group.id);
        return <CommandGroup key={group.id} heading={heading}>
          {names.map(name => <CommandItem key={name} value={name} className="pl-5" keywords={[heading]}
            data-checked={!followAppearance && voice === name} onSelect={() => onChange(name)}>
            {voiceDisplayName(name)}
            {voiceGender[name] && <span className="text-xs text-muted-foreground">{t(`live.${voiceGender[name]}`)}</span>}
          </CommandItem>)}
        </CommandGroup>;
      })}
    </CommandList>
  </Command>;
}

export function AssistantLiveVoice({ token, profileID, model, groups, voice, followAppearance, unsupported, onChange }: Props) {
  const { t, locale } = useI18n();
  const editor = followAppearance === undefined;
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
      const options = { profileID, model, voice, language: locale };
      const key = voicePreviewKey(options);
      let buffer = samples.current.get(key);
      if (!buffer) {
        const frames = await previewVoice(token, options, signal);
        if (signal.aborted) return;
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

  return <div className="space-y-1">
    <div className={cn("flex text-sm", editor ? "flex-col gap-1.5" : "items-center justify-between gap-3")}>
      <span className={editor ? "text-xs font-medium text-muted-foreground" : undefined}>{t("live.voice")}</span>
      <div className="flex min-w-0 items-center gap-1">
        <Button type="button" variant="ghost" size={editor ? "icon-sm" : "default"} disabled={!profileID || unsupported} onClick={() => void listen()}
          className={editor ? "pudding-round-action" : "bg-clip-border font-normal"}
          title={editor ? t(active ? "live.stop" : "live.preview") : undefined}
          aria-label={t(active ? "live.stop" : "live.preview")}>
          {preview === "loading" ? <Spinner /> : active ? <Square className="size-3 fill-current"/> : <Play className="size-3 fill-current" />}
          {!editor && <span>{t(active ? "live.stop" : "live.preview")}</span>}
        </Button>
        <Popover modal open={open} onOpenChange={setOpen}>
          <PopoverTrigger asChild>
            <Button type="button" variant="outline" aria-label={t("live.voice")} className={cn("min-w-0 gap-2 font-normal", editor ? "flex-1 justify-between px-2" : "shrink")}>
              <span className="truncate">{followAppearance ? t("live.voiceDefault") : voiceDisplayName(voice)}</span><ChevronDown className="size-4 opacity-60" />
            </Button>
          </PopoverTrigger>
          <AppPopoverContent align="end" className="w-72 max-w-[calc(100vw-1rem)] p-0">
            <VoiceMenu model={model} groups={groups} voice={voice} followAppearance={followAppearance}
              onChange={value => { onChange(value); setOpen(false); }} />
          </AppPopoverContent>
        </Popover>
      </div>
    </div>
    {unsupported && <p role="alert" className="text-xs text-destructive">{t("live.voiceUnsupported", { voice: voiceDisplayName(voice) })}</p>}
    {typeof preview === "object" && <p role="alert" className="text-xs text-destructive">
      {t(liveErrorKey(preview.error, "live.previewFailed"))}
      {preview.error === "live_credentials" && <Button variant="link" size="sm" onClick={() => openSettings("model")}>{t("live.configure")}</Button>}
    </p>}
  </div>;
}
