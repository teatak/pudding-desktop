import policy from "../../contracts/widget.json" with { type: "json" };
export const widgetTemplateIDs = ["report", "dashboard", "tasks", "timeline", "game"] as const;
export type WidgetTemplateID = (typeof widgetTemplateIDs)[number];

export function isWidgetTemplateID(value: unknown): value is WidgetTemplateID {
  return widgetTemplateIDs.includes(value as WidgetTemplateID);
}

export function newWidgetDraftTarget(template?: WidgetTemplateID) {
  return template ? `new:${template}` : "new";
}

export function isNewWidgetDraftTarget(target: string) {
  return target === "new" || isWidgetTemplateID(target.slice(4)) && target.startsWith("new:");
}

const manifest = JSON.stringify({
  schemaVersion: 1,
  sdkVersion: policy.sdkVersion,
  entry: "src/App.tsx",
  sources: {},
  operations: {},
}, null, 2);

const sources: Record<WidgetTemplateID, string> = {
  game: `import { Card, CardContent, CardHeader, CardTitle } from '@pudding/ui';

export default function App() {
  return <main className="min-h-screen bg-background px-5 py-8 text-foreground sm:px-10">
    <div className="mx-auto max-w-5xl space-y-6">
      <header className="space-y-2">
        <p className="text-sm text-muted-foreground">Mini game</p>
        <h1 className="text-3xl font-semibold">Untitled game</h1>
        <p className="text-muted-foreground">Describe the rules, players, and how the game ends.</p>
      </header>
      <Card>
        <CardHeader><CardTitle>Play area</CardTitle></CardHeader>
        <CardContent>
          <div className="rounded-lg border border-dashed p-8 text-center">
            <p className="font-medium">Your game starts here</p>
            <p className="mt-2 text-sm text-muted-foreground">Create the board, controls, and feedback for your game.</p>
          </div>
        </CardContent>
      </Card>
    </div>
  </main>;
}
`,
  tasks: `import { Card, CardContent, CardHeader, CardTitle } from '@pudding/ui';

type Task = { id: string; title: string; status: 'To do' | 'In progress' | 'Done'; dueDate?: string };
const tasks: Task[] = [];

export default function App() {
  return <main className="min-h-screen bg-background px-5 py-8 text-foreground sm:px-10">
    <div className="mx-auto max-w-5xl space-y-6">
      <header className="space-y-2">
        <p className="text-sm text-muted-foreground">Task list</p>
        <h1 className="text-3xl font-semibold">Untitled task list</h1>
        <p className="text-muted-foreground">Define the tasks, progress, and due dates you want to track.</p>
      </header>
      <Card>
        <CardHeader><CardTitle>Tasks</CardTitle></CardHeader>
        <CardContent>
          {tasks.length ? <ul className="divide-y divide-border">{tasks.map(task => <li key={task.id} className="flex flex-wrap items-center justify-between gap-3 py-4">
            <div className="min-w-0"><p className="font-medium">{task.title}</p>{task.dueDate && <p className="mt-1 text-sm text-muted-foreground">Due {task.dueDate}</p>}</div>
            <span className="rounded-full bg-muted px-3 py-1 text-xs">{task.status}</span>
          </li>)}</ul> : <div className="rounded-lg border border-dashed p-8 text-center">
            <p className="font-medium">No tasks yet</p>
            <p className="mt-2 text-sm text-muted-foreground">Supply tasks or connect a task source to see them here.</p>
          </div>}
        </CardContent>
      </Card>
    </div>
  </main>;
}
`,
  timeline: `import { Card, CardContent, CardHeader, CardTitle } from '@pudding/ui';

type TimelineEvent = { id: string; date: string; title: string; description?: string };
const events: TimelineEvent[] = [];

export default function App() {
  return <main className="min-h-screen bg-background px-5 py-8 text-foreground sm:px-10">
    <div className="mx-auto max-w-5xl space-y-6">
      <header className="space-y-2">
        <p className="text-sm text-muted-foreground">Timeline</p>
        <h1 className="text-3xl font-semibold">Untitled timeline</h1>
        <p className="text-muted-foreground">Organize events, milestones, or a project plan in chronological order.</p>
      </header>
      <Card>
        <CardHeader><CardTitle>Events and milestones</CardTitle></CardHeader>
        <CardContent>
          {events.length ? <ol className="ml-2 border-l border-border">{events.map(event => <li key={event.id} className="relative pb-6 pl-6 last:pb-0">
            <span aria-hidden="true" className="absolute -left-1.5 top-1.5 size-3 rounded-full bg-primary" />
            <p className="text-xs text-muted-foreground">{event.date}</p>
            <h2 className="mt-1 font-semibold">{event.title}</h2>
            {event.description && <p className="mt-2 text-sm text-muted-foreground">{event.description}</p>}
          </li>)}</ol> : <div className="rounded-lg border border-dashed p-8 text-center">
            <p className="font-medium">No events yet</p>
            <p className="mt-2 text-sm text-muted-foreground">Supply dates and milestones or connect an event source.</p>
          </div>}
        </CardContent>
      </Card>
    </div>
  </main>;
}
`,
  report: `import { Card, CardContent, CardHeader, CardTitle } from '@pudding/ui';

export default function App() {
  return <main className="min-h-screen bg-background px-5 py-8 text-foreground sm:px-10">
    <div className="mx-auto max-w-5xl space-y-6">
      <header className="space-y-2">
        <p className="text-sm text-muted-foreground">Report</p>
        <h1 className="text-3xl font-semibold">Untitled report</h1>
        <p className="text-muted-foreground">Describe the period, data source, and purpose.</p>
      </header>
      <div className="grid gap-4 md:grid-cols-2">
        <Card><CardHeader><CardTitle>Summary</CardTitle></CardHeader><CardContent><p className="text-muted-foreground">Write the key findings here.</p></CardContent></Card>
        <Card><CardHeader><CardTitle>Sources</CardTitle></CardHeader><CardContent><p className="text-muted-foreground">Connect a plugin or supply data. No values are assumed.</p></CardContent></Card>
      </div>
      <Card><CardHeader><CardTitle>Details</CardTitle></CardHeader><CardContent><p className="text-muted-foreground">Add a table, chart, or narrative based on verified data.</p></CardContent></Card>
    </div>
  </main>;
}
`,
  dashboard: `import { Card, CardContent, CardHeader, CardTitle } from '@pudding/ui';

export default function App() {
  return <main className="min-h-screen bg-background px-5 py-8 text-foreground sm:px-10">
    <div className="mx-auto max-w-6xl space-y-6">
      <header className="space-y-2">
        <p className="text-sm text-muted-foreground">Dashboard</p>
        <h1 className="text-3xl font-semibold">Untitled dashboard</h1>
        <p className="text-muted-foreground">Connect the plugins and define the information you want to track.</p>
      </header>
      <div className="grid gap-4 sm:grid-cols-2 lg:grid-cols-3">
        {['First metric', 'Second metric', 'Third metric'].map((label) => <Card key={label}>
          <CardHeader><CardTitle>{label}</CardTitle></CardHeader>
          <CardContent><p className="text-sm text-muted-foreground">No data connected</p></CardContent>
        </Card>)}
      </div>
      <div className="grid gap-4 lg:grid-cols-2">
        <Card><CardHeader><CardTitle>Trend</CardTitle></CardHeader><CardContent><p className="text-muted-foreground">Add a chart after connecting a verified data source.</p></CardContent></Card>
        <Card><CardHeader><CardTitle>Recent activity</CardTitle></CardHeader><CardContent><p className="text-muted-foreground">Add a list or actions supported by the connected plugin.</p></CardContent></Card>
      </div>
    </div>
  </main>;
}
`,
};

export function widgetTemplateFiles(template: WidgetTemplateID) {
  return { "widget.json": manifest, "src/App.tsx": sources[template] };
}
