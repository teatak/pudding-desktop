import { ChatWelcome, ChatWelcomePrompt } from "@/components/ChatWelcome";
import { useI18n } from "@/i18n";

const suggestions = ["chat", "organize", "remember"] as const;

export function AssistantWelcome({ title, onChoosePrompt }: {
  title: string;
  onChoosePrompt: (text: string) => void;
}) {
  const { t } = useI18n();
  return <div data-assistant-welcome className="mb-(--pudding-composer-overlay-height) flex min-h-0 flex-1 flex-col">
    <ChatWelcome heading="h2" title={title} description={t("assistant.welcome.description")}>
      <div className="mt-6 flex flex-wrap justify-center gap-2">
        {suggestions.map(suggestion => <ChatWelcomePrompt key={suggestion}
          data-assistant-suggestion={suggestion}
          onClick={() => onChoosePrompt(t(`assistant.welcome.${suggestion}Prompt`))}>
          {t(`assistant.welcome.${suggestion}`)}
        </ChatWelcomePrompt>)}
      </div>
    </ChatWelcome>
  </div>;
}
