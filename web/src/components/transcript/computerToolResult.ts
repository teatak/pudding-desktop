import { translate, type Locale } from "@/i18n";

function isRecord(value: unknown): value is Record<string, unknown> {
  return value !== null && typeof value === "object" && !Array.isArray(value);
}

function records(value: unknown): Record<string, unknown>[] {
  return Array.isArray(value) ? value.filter(isRecord) : [];
}

function line(...fields: unknown[]) {
  const parts = fields.filter((field): field is string => typeof field === "string" && field.length > 0);
  return [...new Set(parts)].join(" · ");
}

function indexLabel(index: unknown) {
  return typeof index === "number" ? `#${index}` : undefined;
}

function errorLine(error: unknown) {
  return isRecord(error) ? line(error.code, error.message) : line(error);
}

export function formatBrowserToolResult(output: unknown) {
  if (!isRecord(output)) return "";
  if (typeof output.text === "string") return output.text;
  if (isRecord(output.action) && (output.action.action === "scroll" || output.action.action === "wait") && isRecord(output.action.result)) {
    return typeof output.action.result.text === "string" ? output.action.result.text : "";
  }
  if (!isRecord(output.observation)) return "";
  const observation = output.observation;
  const table = observation.table;
  if (isRecord(table) && Array.isArray(table.rows)) {
    const rows = [table.headers, ...table.rows].filter(Array.isArray).filter(row => row.length);
    return [line(table.name), ...rows.map(row => row.join("\t"))].filter(Boolean).join("\n");
  }
  const nodes = records(observation.controlTree);
  const body = typeof observation.text === "string" ? observation.text : "";
  if (!nodes.length) return body;
  const elements = new Map(records(observation.elements).map(element => [element.index, element]));
  const tree = nodes.map(({ depth, role, name, elementIndex }) => {
    const element = elements.get(elementIndex);
    const text = line(indexLabel(elementIndex), role || element?.role || element?.tag,
      name || element?.accessibleName || element?.ariaLabel || element?.text, element?.value, element?.ref);
    return "  ".repeat(typeof depth === "number" ? Math.min(nodes.length, Math.max(0, depth)) : 0) + text.replace(/\s+/g, " ");
  }).join("\n");
  return (observation.query || observation.linkFilter || observation.mainOnly) && body ? tree + "\n\n" + body : tree;
}

function elementTree(value: unknown): string[] {
  if (!Array.isArray(value)) return [];
  // Keep the original slots: a prioritized editor can precede its parent.
  const elements = value.map((element: unknown) => isRecord(element) ? element : undefined);
  const children: number[][] = elements.map(() => []);
  const roots: number[] = [];
  elements.forEach((element, index) => {
    if (!element) return;
    const parent = element.parentIndex;
    if (typeof parent === "number" && elements[parent] && parent !== index) {
      children[parent].push(index);
    } else {
      roots.push(index);
    }
  });

  const lines: string[] = [];
  const visited = new Set<number>();
  function append(index: number, branch: string, indent: string) {
    const element = elements[index];
    if (!element || visited.has(index)) return;
    visited.add(index);
    const actions = Array.isArray(element.actions) ? element.actions.filter(action => typeof action === "string").join(", ") : "";
    const text = line(indexLabel(element.index) ?? element.elementID, element.role,
      element.label, element.description, element.secure ? undefined : element.value, actions);
    if (text) lines.push(branch + text.replaceAll("\n", "\n" + indent));
    children[index].forEach((child, position, siblings) => {
      const last = position === siblings.length - 1;
      append(child, indent + (last ? "└─ " : "├─ "), indent + (last ? "   " : "│  "));
    });
  }
  for (const root of roots) append(root, "", "");
  elements.forEach((_, index) => { if (!visited.has(index)) append(index, "", ""); });
  return lines;
}

function pointerDetails(progress: unknown, locale: Locale) {
  if (!isRecord(progress)) return "";
  const { appActiveBefore, appActiveAfter, eventsPosted, eventsPlanned } = progress;
  const state = (active: boolean) => translate(active ? "computer.action.foreground" : "computer.action.background", locale);
  return line(
    typeof eventsPosted === "number" && typeof eventsPlanned === "number"
      ? translate("computer.action.events", locale).replace("{posted}", String(eventsPosted)).replace("{planned}", String(eventsPlanned)) : "",
    progress.cleanupReleasePosted === true ? translate("computer.action.released", locale) : "",
    typeof appActiveBefore === "boolean" && typeof appActiveAfter === "boolean"
      ? `${state(appActiveBefore)} → ${state(appActiveAfter)}` : "",
    progress.windowState,
  );
}

export function formatComputerToolResult(output: unknown, locale: Locale) {
  if (!isRecord(output)) return "";
  const lines: string[] = [];

  for (const data of [output.result, output.observation]) {
    if (!isRecord(data)) continue;
    lines.push(line(data.name, data.appID));
    for (const app of records(data.apps)) {
      lines.push(line(app.name, app.appID));
    }
    for (const window of records(data.windows)) {
      lines.push(line(indexLabel(window.windowID), window.title));
    }
    lines.push(...elementTree(data.elements));
    if (data.truncated === true) lines.push(translate("transcript.codeTruncated", locale));
    for (const action of records(data.actions)) {
      const point = typeof action.x === "number" && typeof action.y === "number" ? `(${action.x}, ${action.y})` : "";
      lines.push(line(action.type, action.elementID, action.key, point, action.delivery,
        action.effectVerified === true ? translate("computer.action.verified", locale) : "",
        pointerDetails(action.pointerProgress, locale)));
    }
    if (data.closed === true) lines.push(translate("computer.preview.completed", locale));
    lines.push(errorLine(data.windowError));
    if (isRecord(data.failure)) {
      lines.push(line(data.failure.outcome, pointerDetails(data.failure.pointerProgress, locale)));
      if (!output.error) lines.push(errorLine(data.failure));
    }
  }
  if (typeof output.samplesMatched === "boolean") {
    lines.push(translate(output.samplesMatched ? "computer.action.matched" : "computer.action.changing", locale));
  }
  lines.push(errorLine(output.observationError), errorLine(output.screenshotError), errorLine(output.stabilityError), line(output.code, errorLine(output.error)));
  return lines.filter(Boolean).join("\n");
}
