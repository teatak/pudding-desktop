import { ChatColumn } from "@/components/ChatColumn";
import { Button } from "@/components/ui/button";
import { useI18n } from "@/i18n";

const suggestions = ["chat", "organize", "remember"] as const;

export function AssistantWelcome({ name, onChoosePrompt }: {
  name: string;
  onChoosePrompt: (text: string) => void;
}) {
  const { t } = useI18n();
  return <div data-assistant-welcome className="relative min-h-0 flex-1">
    <div className="absolute inset-x-0 top-0 bottom-(--pudding-composer-overlay-height) overflow-y-auto">
      <ChatColumn className="flex min-h-full flex-col justify-center py-6">
        <section className="pb-10 text-center">
          <h2 className="break-words text-2xl font-medium tracking-tight">{t("assistant.welcome.title").replace("{name}", name)}</h2>
          <p className="mt-3 text-sm text-muted-foreground">{t("assistant.welcome.description")}</p>
          <div className="mt-6 flex flex-wrap justify-center gap-2">
            {suggestions.map(suggestion => <Button key={suggestion} type="button" variant="outline" size="sm"
              data-assistant-suggestion={suggestion} className="rounded-full font-normal text-muted-foreground shadow-none"
              onClick={() => onChoosePrompt(t(`assistant.welcome.${suggestion}Prompt`))}>
              {t(`assistant.welcome.${suggestion}`)}
            </Button>)}
          </div>
        </section>
      </ChatColumn>
    </div>
  </div>;
}
