type MermaidAPI = { initialize: (config: Record<string, unknown>) => void; render: (id: string, source: string) => Promise<{ svg: string }> };
let mermaidPromise: Promise<MermaidAPI> | undefined;
let renderQueue = Promise.resolve();
let diagramID = 0;

export function renderDiagram(source: string, target: HTMLElement) {
  if (!mermaidPromise) mermaidPromise = import("mermaid").then((module) => module.default).catch((error) => { mermaidPromise = undefined; throw error; });
  const promise = renderQueue.then(async () => {
    const api = await mermaidPromise!;
    api.initialize({ startOnLoad: false, securityLevel: "strict", theme: document.documentElement.classList.contains("dark") ? "dark" : "default" });
    const result = await api.render(`pudding-diagram-${++diagramID}`, source);
    target.innerHTML = result.svg;
  });
  renderQueue = promise.catch(() => undefined);
  return promise;
}
