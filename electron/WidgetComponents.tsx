import type { ReactNode } from "react";
import { useState } from "react";
import {
  BarChart,
  Bar,
  LineChart,
  Line,
  XAxis,
  YAxis,
  Tooltip,
  Legend,
  ResponsiveContainer,
} from "recharts";
import { pudding } from "@pudding/widget";
import { Button } from "@/components/ui/button";
import {
  Table,
  TableBody,
  TableCell,
  TableHead,
  TableHeader,
  TableRow,
} from "@/components/ui/table";

export function Document({
  title,
  children,
}: {
  title?: string;
  children: ReactNode;
}) {
  return (
    <article className="mx-auto max-w-4xl space-y-4 p-6 leading-relaxed">
      {title ? <h1 className="text-2xl font-semibold">{title}</h1> : null}
      {children}
    </article>
  );
}
const cellText = (value: unknown) =>
  value == null
    ? ""
    : typeof value === "object"
      ? JSON.stringify(value)
      : String(value);
export function DataTable({
  title,
  columns,
  rows,
  exportName,
}: {
  title?: string;
  columns: { key: string; label: string }[];
  rows: Record<string, unknown>[];
  exportName?: string;
}) {
  const [error, setError] = useState("");
  const exportCSV = async () => {
    const quote = (value: unknown) =>
      '"' + cellText(value).replaceAll('"', '""') + '"';
    try {
      setError("");
      await pudding.exportFile({
        filename: exportName!,
        content: [
          columns.map((c) => c.label),
          ...rows.map((row) => columns.map((c) => row[c.key])),
        ]
          .map((row) => row.map(quote).join(","))
          .join("\r\n"),
      });
    } catch (e) {
      setError(String(e));
    }
  };
  return (
    <section className="space-y-3 p-4">
      <div className="flex items-center justify-between">
        {title ? <h2 className="font-semibold">{title}</h2> : null}
        {exportName ? (
          <Button variant="outline" onClick={() => void exportCSV()}>
            CSV ↓
          </Button>
        ) : null}
      </div>
      {error ? <p role="alert">{error}</p> : null}
      <Table>
        <TableHeader>
          <TableRow>
            {columns.map((c) => (
              <TableHead key={c.key}>{c.label}</TableHead>
            ))}
          </TableRow>
        </TableHeader>
        <TableBody>
          {rows.map((row, i) => (
            <TableRow key={i}>
              {columns.map((c) => (
                <TableCell key={c.key}>{cellText(row[c.key])}</TableCell>
              ))}
            </TableRow>
          ))}
        </TableBody>
      </Table>
    </section>
  );
}
export function ChartView({
  title,
  rows,
  xKey,
  series,
  type = "bar",
}: {
  title?: string;
  rows: Record<string, unknown>[];
  xKey: string;
  series: { key: string; label?: string; color?: string }[];
  type?: "bar" | "line";
}) {
  const Chart = type === "line" ? LineChart : BarChart;
  const colors = ["#6366f1", "#14b8a6", "#f59e0b", "#ec4899"];
  return (
    <section className="space-y-3 p-4">
      {title ? <h2 className="font-semibold">{title}</h2> : null}
      <ResponsiveContainer width="100%" height={320}>
        <Chart data={rows}>
          <XAxis dataKey={xKey} />
          <YAxis />
          <Tooltip />
          <Legend />
          {series.map((s, i) =>
            type === "line" ? (
              <Line
                key={s.key}
                dataKey={s.key}
                name={s.label || s.key}
                stroke={s.color || colors[i % colors.length]}
              />
            ) : (
              <Bar
                key={s.key}
                dataKey={s.key}
                name={s.label || s.key}
                fill={s.color || colors[i % colors.length]}
              />
            ),
          )}
        </Chart>
      </ResponsiveContainer>
    </section>
  );
}
