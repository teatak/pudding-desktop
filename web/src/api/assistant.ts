import { assistant, assistantSnapshot as wireSnapshot, openAssistantRequest, saveAssistantRequest } from "@/contracts/api";
import { request } from "./client";
import { z } from "zod";
import { usesCookieAuthentication } from "@/state/apiTransport";

import { assistantAppearance, DEFAULT_ASSISTANT_APPEARANCE, type AssistantAppearance } from "@/lib/assistantAppearance";
export type { AssistantAppearance } from "@/lib/assistantAppearance";
const appearanceFavorite = z.object({ id: z.string(), appearance: assistantAppearance });
export type AssistantAppearanceFavorite = z.infer<typeof appearanceFavorite>;
const desktopAssistant = assistant.extend({ appearance: assistantAppearance, appearanceHistory: z.array(assistantAppearance).max(6), appearanceFavorites: z.array(appearanceFavorite) });
const assistantSnapshot = wireSnapshot.extend({ assistant: desktopAssistant.nullable() });
const chatProfile = desktopAssistant.pick({ name: true, appearance: true, sessionID: true });
const remoteAssistantSnapshot = z.object({ assistant: chatProfile.nullable() });
const desktopSave = saveAssistantRequest.extend({ appearance: assistantAppearance });
export type Assistant = z.infer<typeof desktopAssistant>;
export type AssistantSnapshot = z.infer<typeof assistantSnapshot>;
export type ChatAssistantSnapshot = AssistantSnapshot | z.infer<typeof remoteAssistantSnapshot>;
export type SaveAssistantInput = z.infer<typeof desktopSave>;

export function hasAssistantSettings(snapshot: ChatAssistantSnapshot): snapshot is AssistantSnapshot {
  return "memories" in snapshot;
}

export function getAssistant(token: string) {
  return request(token, "/assistant", assistantSnapshot);
}

export function getChatAssistant(token: string): Promise<ChatAssistantSnapshot> {
  return usesCookieAuthentication() ? request(token, "/assistant", remoteAssistantSnapshot) : getAssistant(token);
}

export async function deleteAssistant(token: string): Promise<void> {
  await request(token, "/assistant", z.null(), { method: "DELETE" });
}

export function openAssistant(token: string, input: { locale: string; provider?: string; model?: string }) {
  const locale = input.locale === "zh-CN" || input.locale === "zh-TW" ? input.locale : "en";
  return request<ChatAssistantSnapshot>(token, "/assistant/open", usesCookieAuthentication() ? remoteAssistantSnapshot : assistantSnapshot, {
    method: "POST", body: JSON.stringify(openAssistantRequest.parse({ ...input, locale, appearance: DEFAULT_ASSISTANT_APPEARANCE })),
  });
}

export function saveAssistant(token: string, input: SaveAssistantInput) {
  return request(token, "/assistant", assistantSnapshot, {
    method: "PUT", body: JSON.stringify(desktopSave.parse(input)),
  });
}

export function favoriteAssistantAppearance(token: string, appearance: AssistantAppearance) {
  return request(token, "/assistant/appearance-favorites", assistantSnapshot, {
    method: "POST", body: JSON.stringify({ appearance: assistantAppearance.parse(appearance) }),
  });
}

export function unfavoriteAssistantAppearance(token: string, id: string) {
  return request(token, `/assistant/appearance-favorites/${encodeURIComponent(id)}`, assistantSnapshot, { method: "DELETE" });
}
