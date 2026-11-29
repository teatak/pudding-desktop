import { z } from "zod";

// Local file exports go to a user-selected destination, not the daemon. Keep a
// separate bounded allowance for audio/images; ordinary RPC limits stay intact.
export const maxWidgetExportBytes = 8 * 1024 * 1024;
const maxBase64Length = Math.ceil(maxWidgetExportBytes / 3) * 4;
const payload = z.discriminatedUnion("encoding", [
  z.object({ filename: z.string().min(1).max(200), content: z.string().max(500000), encoding: z.literal("utf8") }).strict(),
  z.object({ filename: z.string().min(1).max(200), content: z.string().max(maxBase64Length), encoding: z.literal("base64") }).strict(),
]);

export function widgetExportPayload(input: Record<string, unknown>) {
  const file = payload.parse({ ...input, encoding: input.encoding === undefined ? "utf8" : input.encoding });
  if (file.encoding === "utf8") return { filename: file.filename, bytes: new TextEncoder().encode(file.content) };
  if (file.content.length % 4 || !/^[A-Za-z0-9+/]*={0,2}$/.test(file.content)) throw new Error("Invalid base64 export");
  const binary = atob(file.content);
  if (binary.length > maxWidgetExportBytes || btoa(binary) !== file.content) throw new Error("Invalid or oversized binary export");
  return { filename: file.filename, bytes: Uint8Array.from(binary, char => char.charCodeAt(0)) };
}
