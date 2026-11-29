import type { ModelOutputSpec } from "@/contracts/api";

function pointer(path: string): string[] {
  if (typeof path !== "string" || Array.from(path).length > 4096 || (path !== "" && !path.startsWith("/")) || /~(?![01])/u.test(path)) throw new Error("Invalid modelOutput JSON pointer");
  return path === "" ? [] : path.slice(1).split("/").map(key => key.replace(/~1/g, "/").replace(/~0/g, "~"));
}

function get(root: unknown, path: string): { exists: boolean; value?: unknown } {
  let value = root;
  for (const key of pointer(path)) {
    if (!value || typeof value !== "object") throw new Error(`modelOutput path ${JSON.stringify(path)} traverses a non-container`);
    if (Array.isArray(value) && !/^(0|[1-9]\d*)$/.test(key)) throw new Error(`Invalid array index in modelOutput path ${JSON.stringify(path)}`);
    if (!Object.hasOwn(value, key)) return { exists: false };
    value = (value as Record<string, unknown>)[key];
  }
  return { exists: true, value };
}

export function prefixModelOutput(spec: ModelOutputSpec, prefix: string): ModelOutputSpec {
  return { ...spec, textFields: spec.textFields.map(field => ({ ...field, ...(field.each === undefined ? { path: prefix + field.path } : { each: prefix + field.each }) })) };
}

export function bindModelOutput(canonical: unknown, spec: ModelOutputSpec) {
  if (spec.version !== 1 || !Array.isArray(spec.textFields) || spec.textFields.length > 64) throw new Error("Invalid modelOutput declaration");
  let root: unknown = JSON.parse(JSON.stringify(canonical));
  const blocks: Array<{ id: string; path: string; title?: string; text: string }> = [];
  const seen = new Set<string>();
  for (const field of spec.textFields) {
    pointer(field.path);
    if (field.title !== undefined && (typeof field.title !== "string" || Array.from(field.title).length > 256 || /[\u0000-\u001f\u007f-\u009f]/u.test(field.title))) throw new Error("Invalid modelOutput title");
    if (field.overflow !== undefined && field.overflow !== "excerpt" && field.overflow !== "whole") throw new Error("Invalid modelOutput overflow policy");
    if (field.optional !== undefined && typeof field.optional !== "boolean") throw new Error("Invalid modelOutput optional flag");
    let paths = [field.path];
    if (field.each !== undefined) {
      const array = get(canonical, field.each);
      if (!array.exists && field.optional) continue;
      if (!Array.isArray(array.value)) throw new Error(`modelOutput each ${JSON.stringify(field.each)} must be an array`);
      paths = array.value.map((_, i) => field.each + "/" + i + field.path);
    }
    for (const path of paths) {
      const found = get(canonical, path);
      if (!found.exists && field.optional) continue;
      if (!found.exists || typeof found.value !== "string") throw new Error(`modelOutput field ${JSON.stringify(path)} must be a string`);
      if (seen.has(path)) throw new Error(`Duplicate modelOutput field ${JSON.stringify(path)}`);
      seen.add(path);
      blocks.push({ id: "t" + (blocks.length + 1), path, title: field.title, text: found.value });
    }
  }
  for (const block of blocks) {
    const ref = { $text_ref: block.id };
    if (block.path === "") { root = ref; continue; }
    const keys = pointer(block.path);
    const parent = get(root, block.path.slice(0, block.path.lastIndexOf("/"))).value;
    // defineProperty avoids treating a valid JSON key such as __proto__ as code.
    Object.defineProperty(parent, keys[keys.length - 1], { value: ref, enumerable: true, configurable: true, writable: true });
  }
  return { projection: root, blocks };
}

export function renderModelOutput(canonical: unknown, spec: ModelOutputSpec): string {
  const { projection, blocks } = bindModelOutput(canonical, spec);
  let text = JSON.stringify(projection);
  if (blocks.length) text += "\n\n$text_ref refers only to the following text blocks in this result.";
  for (const block of blocks) {
    // Match Core's JSON quoting, including HTML and Unicode line separators.
    const path = JSON.stringify(block.path).replace(/[<>&\u2028\u2029]/gu, char => "\\u" + char.charCodeAt(0).toString(16).padStart(4, "0"));
    text += `\n\n--- text ${block.id} | ${path}${block.title ? " | " + block.title : ""} ---\n${block.text}\n--- end text ${block.id} ---`;
  }
  return text;
}

export function widgetResultPresentation(result: unknown, aggregateNotices = false): { canonical: unknown; spec?: ModelOutputSpec } {
  if (!result || typeof result !== "object" || Array.isArray(result)) return { canonical: result };
  const { modelOutput, ...canonical } = result as Record<string, unknown>;
  if (aggregateNotices) {
    const fields: ModelOutputSpec["textFields"] = [];
    const notices = (items: Record<string, unknown>[], path: string) => items.map((notice, index) => {
      const { modelOutput: spec, ...data } = notice;
      if (spec) {
        const declaration = spec as ModelOutputSpec;
        if (declaration.version !== 1 || !Array.isArray(declaration.textFields)) throw new Error("Invalid notification modelOutput declaration");
        fields.push(...prefixModelOutput(declaration, `${path}/${index}`).textFields);
      }
      return data;
    });
    if (Array.isArray(canonical.notifications)) canonical.notifications = notices(canonical.notifications, "/notifications");
    if (Array.isArray(canonical.targets)) canonical.targets = canonical.targets.map((target: Record<string, unknown>, index) =>
      Array.isArray(target.notifications)
        ? { ...target, notifications: notices(target.notifications, `/targets/${index}/notifications`) }
        : target);
    if (fields.length) return { canonical, spec: { version: 1, textFields: fields } };
  }
  return { canonical, ...(modelOutput ? { spec: modelOutput as ModelOutputSpec } : {}) };
}

export function modelOutputMCPResult(canonical: unknown, spec: ModelOutputSpec | undefined, enabled: boolean) {
  let text = JSON.stringify(canonical);
  if (spec && enabled) {
    try { text = renderModelOutput(canonical, spec); }
    catch (error) { text += `\n[Presentation unavailable: ${JSON.stringify(error instanceof Error ? error.message : String(error))}]`; }
  }
  return {
    content: [{ type: "text" as const, text }],
    // These tools do not advertise outputSchema. Keep the machine-readable
    // original in metadata, so hosts cannot feed the same body twice to models.
    ...(spec ? { _meta: { pudding: { canonical, modelOutput: spec } } } : {}),
  };
}
