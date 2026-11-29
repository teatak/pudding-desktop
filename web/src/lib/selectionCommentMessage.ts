import { z } from "zod";

const contextSchema = z
  .object({
    itemID: z.string().min(1).optional(),
    path: z.string().min(1).optional(),
    name: z.string().optional(),
    revision: z.string().min(1),
    startLine: z.number().int().positive(),
    startColumn: z.number().int().positive(),
    endLine: z.number().int().positive(),
    endColumn: z.number().int().positive(),
    selectedText: z.string(),
  })
  .refine((context) => !!(context.itemID || context.path));

const startMarker = "\n\n<selection-comment>\n";
const endMarker = "\n</selection-comment>\n";

// Read historical canonical requests for display. New requests use the same
// Studio reference message as the conversation composer.
export function readSelectionCommentMessage(text: string) {
  const start = text.lastIndexOf(startMarker);
  if (start <= 0) return undefined;
  const end = text.indexOf(endMarker, start + startMarker.length);
  if (end < 0) return undefined;
  try {
    const parsed = contextSchema.safeParse(
      JSON.parse(text.slice(start + startMarker.length, end)),
    );
    if (!parsed.success) return undefined;
    return {
      instruction: text.slice(0, start),
      context: parsed.data,
    };
  } catch {
    return undefined;
  }
}
