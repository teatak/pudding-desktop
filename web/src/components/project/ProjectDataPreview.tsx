import { AppTooltip } from "@/components/AppTooltip";
import { useMemo } from "react";

import { useI18n } from "@/i18n";

const MAX_TABLE_ROWS = 500;
const MAX_TABLE_COLUMNS = 100;

export function ProjectDataPreview({
  path,
  value,
}: {
  path: string;
  value: string;
}) {
  return <TablePreview delimiter={/\.tsv$/i.test(path) ? "\t" : ","} value={value} />;
}

function TablePreview({ delimiter, value }: { delimiter: string; value: string }) {
  const { t } = useI18n();
  const table = useMemo(() => parseDelimitedText(value, delimiter), [delimiter, value]);
  if (table.rows.length === 0) {
    return <PreviewMessage>{t("project.browserPreviewEmpty")}</PreviewMessage>;
  }
  const [header, ...body] = table.rows;
  return (
    <div className="h-full min-h-0 overflow-auto p-4">
      <table className="min-w-full border-separate border-spacing-0 overflow-hidden rounded-lg border border-border/70 text-left text-xs">
        <thead className="sticky top-0 z-[1] bg-muted/90 backdrop-blur">
          <tr>
            {header.map((cell, index) => (
              <th className="max-w-96 border-r border-b border-border/70 px-3 py-2 font-medium last:border-r-0" key={index}>
                <AppTooltip content={cell || String(index + 1)}><span className="block truncate">{cell || String(index + 1)}</span></AppTooltip>
              </th>
            ))}
          </tr>
        </thead>
        <tbody>
          {body.map((row, rowIndex) => (
            <tr className="odd:bg-muted/20 hover:bg-muted/40" key={rowIndex}>
              {header.map((_, columnIndex) => (
                <td className="max-w-96 border-r border-b border-border/50 px-3 py-2 align-top last:border-r-0" key={columnIndex}>
                  <span className="block whitespace-pre-wrap break-words">{row[columnIndex] || ""}</span>
                </td>
              ))}
            </tr>
          ))}
        </tbody>
      </table>
      {table.truncated ? <p className="py-3 text-xs text-muted-foreground">{t("project.browserPreviewTruncated")}</p> : null}
    </div>
  );
}

function PreviewMessage({ children }: { children: string }) {
  return <div className="flex h-full min-h-64 items-center justify-center p-6 text-center text-sm text-muted-foreground">{children}</div>;
}

function parseDelimitedText(value: string, delimiter: string) {
  const rows: string[][] = [];
  let row: string[] = [];
  let cell = "";
  let quoted = false;
  let truncated = false;
  const pushCell = () => {
    if (row.length < MAX_TABLE_COLUMNS) row.push(cell);
    else truncated = true;
    cell = "";
  };
  const pushRow = () => {
    pushCell();
    if (rows.length < MAX_TABLE_ROWS + 1) rows.push(row);
    else truncated = true;
    row = [];
  };
  for (let index = 0; index < value.length; index += 1) {
    const character = value[index];
    if (character === "\"") {
      if (quoted && value[index + 1] === "\"") {
        cell += "\"";
        index += 1;
      } else {
        quoted = !quoted;
      }
      continue;
    }
    if (!quoted && character === delimiter) {
      pushCell();
      continue;
    }
    if (!quoted && (character === "\n" || character === "\r")) {
      if (character === "\r" && value[index + 1] === "\n") index += 1;
      pushRow();
      continue;
    }
    cell += character;
  }
  if (cell || row.length > 0) pushRow();
  return { rows, truncated };
}
