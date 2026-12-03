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

export function formatComputerToolResult(output: unknown, locale: Locale) {
  if (!isRecord(output)) return "";
  const data = output.observation ?? output.result;
  const lines: string[] = [];

  if (isRecord(data)) {
    lines.push(line(data.name, data.appID));
    for (const app of records(data.apps)) {
      lines.push(line(app.name, app.appID));
    }
    for (const window of records(data.windows)) {
      lines.push(line(indexLabel(window.windowID), window.title));
    }
    for (const element of records(data.elements)) {
      const actions = Array.isArray(element.actions) ? element.actions.filter(action => typeof action === "string").join(", ") : "";
      lines.push(line(indexLabel(element.index) ?? element.elementID, element.role,
        element.label, element.description, element.secure ? undefined : element.value, actions));
    }
    if (data.truncated === true) lines.push(translate("transcript.codeTruncated", locale));
    for (const action of records(data.actions)) {
      const point = typeof action.x === "number" && typeof action.y === "number" ? `(${action.x}, ${action.y})` : "";
      lines.push(line(action.type, action.elementID, action.key, point, action.delivery));
    }
    if (data.closed === true) lines.push(translate("computer.preview.completed", locale));
    lines.push(errorLine(data.windowError));
    if (!output.error) lines.push(errorLine(data.failure));
  }
  lines.push(errorLine(output.observationError), errorLine(output.screenshotError), line(output.code, errorLine(output.error)));
  return lines.filter(Boolean).join("\n");
}
