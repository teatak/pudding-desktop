// Compiles a minimal widget inside a packaged Pudding app with the app's own Electron,
// so TypeScript, esbuild and Tailwind must load from its bundled widget runtime.
// It drives the build worker directly: verification runs the x64 app under Rosetta,
// where a build takes longer than the app's own time limit.
// usage: ELECTRON_RUN_AS_NODE=1 <Pudding.app>/Contents/MacOS/Pudding scripts/widget-compile-probe.cjs <Pudding.app>
const path = require("node:path");
const { Worker } = require("node:worker_threads");

const resources = process.platform === "win32"
  ? path.join(path.resolve(process.argv[2]), "resources")
  : path.join(path.resolve(process.argv[2]), "Contents", "Resources");
const appRoot = path.join(resources, "app.asar");
const policy = require(path.join(appRoot, "web", "contracts", "widget.json"));

const worker = new Worker(path.join(appRoot, "electron", "widget-build.cjs"), {
  workerData: {
    files: {
      "widget.json": JSON.stringify({
        schemaVersion: policy.schemaVersion,
        sdkVersion: policy.sdkVersion,
        entry: "src/App.tsx",
        sources: {},
        operations: {},
      }),
      "src/App.tsx": 'export default function App() {\n  return <main className="p-4">Widget</main>;\n}\n',
    },
    revisionHash: "0".repeat(64),
    runtimeRoot: path.join(resources, "widget-runtime", "web"),
  },
});
const timer = setTimeout(() => finish("Widget build did not finish within 5 minutes"), 5 * 60_000);

function finish(error) {
  clearTimeout(timer);
  if (error) {
    console.error(error);
    process.exitCode = 1;
  }
  void worker.terminate();
}

worker.once("message", ({ result, error }) => {
  if (!error && result.ok) console.log(`PASS packaged ASAR Widget compiler: ${process.platform}/${process.arch}`);
  finish(error || (result.ok ? "" : JSON.stringify(result.diagnostics)));
});
worker.once("error", (error) => finish(error.message));
