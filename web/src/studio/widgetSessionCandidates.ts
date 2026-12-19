import { getAssistant } from "@/api/assistant";
import { getSession, listProviders, listSessions } from "@/api/client";
import { brandIconDataURL } from "@/components/BrandIcons";
import { assistantIconDataURL } from "@/components/assistant/assistantIcon";
import { formatModelLabel } from "@/lib/model";
import { providerBrandForModel } from "@/provider/presets";
import { resolveModelDisplayName, useModelDisplayNameStore } from "@/state/modelDisplayNameStore";
import { widgetCandidateSessions } from "./widgetSessions";

export async function listWidgetSessionCandidates(token: string) {
  const [result, snapshot, catalog] = await Promise.all([
    listSessions(token), getAssistant(token), listProviders(token),
  ]);
  // The assistant is deliberately absent from ordinary recent conversations.
  // Read its existing session explicitly; listing candidates never creates it.
  const id = snapshot.assistant?.sessionID;
  const assistant = id ? result.sessions.find(session => session.id === id) ?? await getSession(token, id) : undefined;
  // /providers only lists API profiles. Reuse the picker’s Agent catalogs without starting any CLIs.
  const { byKey } = useModelDisplayNameStore.getState();
  return widgetCandidateSessions(result.sessions, assistant, snapshot.assistant?.name).map(session => {
    const profile = catalog.providers.find(provider => provider.id === session.provider);
    const entry = profile?.models.find(model => model.id === session.model);
    const displayName = resolveModelDisplayName(byKey, session.provider, session.model, entry);
    return {
      id: session.id, name: session.title || session.id,
      model: {
        id: session.model,
        name: formatModelLabel(session.model, displayName),
        icon: session.id === id && snapshot.assistant
          ? assistantIconDataURL(snapshot.assistant.appearance)
          : brandIconDataURL(providerBrandForModel(session.model) || session.model),
      },
    };
  });
}
