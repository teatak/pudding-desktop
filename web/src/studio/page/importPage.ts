import policy from "@/contracts/studio.json";

type Translate = (key: string, values?: Record<string, string | number>) => string;
export const pageImportAccept = ".md,.markdown,.txt";

// Pages keep their source verbatim, regardless of the source file extension.
// The size and fatal UTF-8 checks apply equally to Markdown and plain text.
export async function readPageImport(file: File, t: Translate) {
  if (!/\.(md|markdown|txt)$/i.test(file.name)) throw new Error(t("page.importType"));
  const tooLarge = () => new Error(t("page.importTooLarge", { size: policy.maxDocumentBytes / 1024 / 1024 }));
  if (file.size > policy.maxDocumentBytes) throw tooLarge();
  const data = await file.arrayBuffer();
  if (data.byteLength > policy.maxDocumentBytes) throw tooLarge();
  let body: string;
  try { body = new TextDecoder("utf-8", { fatal: true, ignoreBOM: true }).decode(data); }
  catch { throw new Error(t("page.importEncoding")); }
  const name = file.name.replace(/\.(md|markdown|txt)$/i, "").trim().slice(0, 60) || t("page.untitled");
  return { name, body };
}
