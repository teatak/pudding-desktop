const path = require("node:path");
const fs = require("node:fs");
const crypto = require("node:crypto");
const {
  Worker,
  isMainThread,
  parentPort,
  workerData,
} = require("node:worker_threads");
const policy = require("./core-contracts.cjs").loadCoreContract("widget.json");
let supportsVersion;
try {
  ({ supportsVersion } = require(require("./core-contracts.cjs").contractsDirectory + "/compatibility.mjs"));
} catch {
  const fsCompat = require("node:fs");
  const codeCompat = fsCompat.readFileSync(require("./core-contracts.cjs").contractsDirectory + "/compatibility.mjs", "utf8");
  const vmCompat = require("node:vm");
  const cjsCodeCompat = codeCompat.replace(/export\s*\{\s*([^}]+)\s*\};?/, "module.exports = { $1 };");
  const mCompat = { exports: {} };
  vmCompat.runInNewContext(cjsCodeCompat, { module: mCompat, exports: mCompat.exports });
  supportsVersion = mCompat.exports.supportsVersion;
}
const { sdkSource, sdkTypes } = require("./widget-sdk.cjs");
const packaged = __dirname.includes(".asar");
const webRoot = isMainThread
  ? packaged
    ? path.join(process.resourcesPath, "widget-runtime", "web")
    : path.resolve(__dirname, "../web")
  : workerData.runtimeRoot;
const { uiFiles } = require("./widget-ui.cjs");
const fixedUI = uiFiles(webRoot);
const dependencies = path.join(webRoot, "node_modules");
const allowedImports = new Set([
  "react",
  "react/jsx-runtime",
  "react-dom",
  "react-dom/client",
  "@tanstack/react-query",
  "react-hook-form",
  "zod",
  "recharts",
  "lucide-react",
  "dompurify",
]);
const uiImports = new Set([
  "class-variance-authority",
  "radix-ui",
  "clsx",
  "tailwind-merge",
  "cn",
]);
const dependencyHash = crypto
  .createHash("sha256")
  .update(
    fs.readFileSync(
      path.join(
        webRoot,
        packaged ? "dependency-lock.json" : "package-lock.json",
      ),
    ),
  )
  .update(policy.sdkVersion)
  .update(sdkSource)
  .update(sdkTypes)
  .update(JSON.stringify(fixedUI))
  .digest("hex");

function validateFiles(files) {
  if (
    !files ||
    typeof files !== "object" ||
    Array.isArray(files) ||
    Object.keys(files).length > policy.maxFiles
  )
    throw new Error("Invalid source package");
  let total = 0;
  for (const [name, value] of Object.entries(files)) {
    if (
      typeof value !== "string" ||
      !/^(widget\.json|(?:src|assets|fixtures)\/[a-zA-Z0-9_./ -]+\.(tsx?|css|json|svg))$/.test(
        name,
      ) ||
      path.posix.normalize(name) !== name ||
      name.split("/").includes("..")
    )
      throw new Error(`Invalid source file: ${name}`);
    const size = Buffer.byteLength(value);
    total += size;
    if (size > policy.maxFileBytes || total > policy.maxPackageBytes)
      throw new Error("Source package exceeds size limit");
  }
  const manifest = JSON.parse(files["widget.json"]);
  if (
    manifest.schemaVersion !== policy.schemaVersion
  )
    throw new Error("Unsupported widget schema version");
  if (!supportsVersion(manifest.sdkVersion, policy.sdkVersion)) throw new Error(`widget_sdk_incompatible: requires Widget SDK ${manifest.sdkVersion}; host supports ${policy.sdkVersion}`);
  if (
    !manifest.entry?.startsWith("src/") ||
    !manifest.entry.endsWith(".tsx") ||
    !files[manifest.entry]
  )
    throw new Error("Missing TSX entry");
  return manifest;
}

function compileWidget(request) {
  validateFiles(request?.files);
  if (!/^[a-f0-9]{64}$/.test(request.revisionHash || ""))
    return Promise.reject(new Error("Invalid revision hash"));
  // Oxide's process-wide native threads can outlive a Windows build worker.
  // Keep this runtime's addon loaded in the parent so teardown cannot unmap it.
  if (process.platform === "win32") {
    require(path.join(dependencies, "@tailwindcss/oxide"));
  }
  return new Promise((resolve, reject) => {
    const worker = new Worker(__filename, {
      workerData: { ...request, runtimeRoot: webRoot, contractsDirectory: require("./core-contracts.cjs").contractsDirectory },
      resourceLimits: { maxOldGenerationSizeMb: 512 },
    });
    let settled = false;
    const finish = (error, result) => {
      if (settled) return;
      settled = true;
      clearTimeout(timer);
      void worker.terminate();
      error ? reject(error) : resolve(result);
    };
    const timer = setTimeout(
      () => finish(new Error("Widget build timed out")),
      policy.buildTimeoutMS,
    );
    worker.once("message", (value) =>
      value.error ? finish(new Error(value.error)) : finish(null, value.result),
    );
    worker.once("error", finish);
    worker.once("exit", () => {
      if (!settled) finish(new Error("Widget build worker exited"));
    });
  });
}

function typecheck(files, entry) {
  const ts = require(path.join(dependencies, "typescript"));
  const virtualRoot = ts.normalizePath(path.join(webRoot, "__widget__"));
  const options = {
    noEmit: true,
    strict: true,
    skipLibCheck: true,
    target: ts.ScriptTarget.ES2022,
    module: ts.ModuleKind.ESNext,
    moduleResolution: ts.ModuleResolutionKind.Bundler,
    jsx: ts.JsxEmit.ReactJSX,
    esModuleInterop: true,
    paths: { "@pudding/ui": [path.join(virtualRoot, "__ui/index.ts")] },
    types: ["react"],
    typeRoots: [path.join(dependencies, "@types")],
    allowArbitraryExtensions: true,
  };
  const host = ts.createCompilerHost(options);
  // TypeScript normalizes separators before calling the host, including on Windows.
  const key = (file) => host.getCanonicalFileName(ts.normalizePath(file));
  const virtualFiles = new Map(
    Object.entries({ ...files, ...fixedUI }).map(([name, text]) => [
      key(path.join(virtualRoot, name)),
      text,
    ]),
  );
  virtualFiles.set(key(path.join(virtualRoot, "sdk.d.ts")), sdkTypes + '\ndeclare module "*.css";\n');
  const dependencyRoot = key(dependencies);
  const allowedPath = (file) =>
    key(path.resolve(file)) === dependencyRoot ||
    key(path.resolve(file)).startsWith(dependencyRoot + "/");
  const originalRead = host.readFile,
    originalExists = host.fileExists;
  host.readFile = (file) =>
    virtualFiles.get(key(file)) ??
    (allowedPath(file) ? originalRead(file) : undefined);
  host.fileExists = (file) =>
    virtualFiles.has(key(file)) || (allowedPath(file) && originalExists(file));
  host.directoryExists = (dir) =>
    key(dir) === key(virtualRoot) ||
    key(dir).startsWith(key(virtualRoot) + "/") ||
    (allowedPath(dir) && ts.sys.directoryExists(dir));
  host.getCurrentDirectory = () => virtualRoot;
  const program = ts.createProgram(
    [path.join(virtualRoot, entry), path.join(virtualRoot, "sdk.d.ts")],
    options,
    host,
  );
  return ts
    .getPreEmitDiagnostics(program)
    .slice(0, policy.maxDiagnostics)
    .map((d) => ({
      ...(d.file
        ? {
            file: path.relative(virtualRoot, d.file.fileName),
            line: d.file.getLineAndCharacterOfPosition(d.start || 0).line + 1,
          }
        : {}),
      message: ts.flattenDiagnosticMessageText(d.messageText, "\n"),
    }));
}

async function build(request) {
  const files = request.files,
    manifest = validateFiles(files);
  const esbuild = require(path.join(dependencies, "esbuild"));
  const result = {
    revisionHash: request.revisionHash,
    sdkVersion: policy.sdkVersion,
    compilerVersion: esbuild.version,
    dependencyHash,
    ok: false,
    diagnostics: [],
  };
  result.diagnostics = typecheck(files, manifest.entry);
  if (result.diagnostics.length) return result;
  const entry = `import React from 'react'; import {createRoot} from 'react-dom/client'; import {flushSync} from 'react-dom';
import {QueryClient,QueryClientProvider} from '@tanstack/react-query';
import App from './${manifest.entry}'; import {reportRuntimeError,useWidgetLocale} from '@pudding/widget';
function RuntimeFailure(){const locale=useWidgetLocale();return React.createElement('p',{role:'status',style:{padding:16,font:'14px system-ui',overflowWrap:'anywhere'}},{'zh-CN':'小组件运行出错','zh-TW':'小工具執行錯誤',en:'Widget runtime error',ja:'ウィジェットの実行中にエラーが発生しました',ko:'위젯 실행 중 오류가 발생했습니다',es:'Error al ejecutar el widget',de:'Fehler beim Ausführen des Widgets',fr:'Erreur d’exécution du widget'}[locale]||'Widget runtime error')}
class Boundary extends React.Component { state={failed:false}; componentDidCatch(e){reportRuntimeError(e)}; static getDerivedStateFromError(){return {failed:true}}; render(){return this.state.failed ? React.createElement(RuntimeFailure):this.props.children} }
// Commit the initial tree before the preload announces readiness. Background
// guests may throttle animation frames even with backgroundThrottling disabled.
flushSync(()=>createRoot(document.getElementById('root')).render(React.createElement(Boundary,null,React.createElement(QueryClientProvider,{client:new QueryClient({defaultOptions:{queries:{retry:false}}})},React.createElement(App)))));`;
  const sourceFiles = {
    ...files,
    ...fixedUI,
    "__entry.tsx": entry,
    "__sdk.ts": sdkSource,
  };
  const localFile = (raw) =>
    [
      raw,
      raw + ".ts",
      raw + ".tsx",
      raw + "/index.ts",
      raw + "/index.tsx",
    ].find((name) => Object.hasOwn(sourceFiles, name));
  try {
    const output = await esbuild.build({
      entryPoints: ["__entry.tsx"],
      bundle: true,
      write: false,
      format: "iife",
      platform: "browser",
      target: "chrome120",
      jsx: "automatic",
      outdir: "out",
      logLevel: "silent",
      define: { "process.env.NODE_ENV": '"production"' },
      plugins: [
        {
          name: "widget-allowlist",
          setup(build) {
            build.onResolve({ filter: /.*/ }, (args) => {
              if (args.namespace !== "widget" && args.kind !== "entry-point")
                return;
              if (args.path === "@pudding/ui")
                return { path: "__ui/index.ts", namespace: "widget" };
              if (args.importer.startsWith("__ui/") && uiImports.has(args.path))
                return {
                  path: require.resolve(args.path, { paths: [webRoot] }),
                };
              if (args.path === "@pudding/widget")
                return { path: "__sdk.ts", namespace: "widget" };
              if (allowedImports.has(args.path))
                return {
                  path: require.resolve(args.path, { paths: [webRoot] }),
                };
              if (args.kind !== "entry-point" && !args.path.startsWith("."))
                return {
                  errors: [{ text: "Import not allowed: " + args.path }],
                };
              const name = path.posix.normalize(
                path.posix.join(
                  path.posix.dirname(args.importer || "."),
                  args.path,
                ),
              );
              const found = localFile(name);
              if (!found)
                return {
                  errors: [{ text: "Source import not found: " + args.path }],
                };
              return { path: found, namespace: "widget" };
            });
            build.onLoad({ filter: /.*/, namespace: "widget" }, (args) => ({
              contents: sourceFiles[args.path],
              loader: {
                ".ts": "ts",
                ".tsx": "tsx",
                ".css": "css",
                ".json": "json",
                ".svg": "dataurl",
              }[path.extname(args.path)],
            }));
          },
        },
      ],
    });
    const js = output.outputFiles.find((f) => f.path.endsWith(".js"))?.text;
    const { compile } = require(
      require.resolve("@tailwindcss/node", { paths: [webRoot] }),
    );
    const { Scanner } = require(path.join(dependencies, "@tailwindcss/oxide"));
    const candidates = new Scanner({ sources: [] }).scanFiles(
      Object.entries({ ...files, ...fixedUI }).map(([name, content]) => ({
        content,
        extension: path.extname(name).slice(1),
      })),
    );
    const tailwind = await compile(
      '@import "tailwindcss" source(none); @theme { --color-background:#fff; --color-foreground:#202020; --color-card:#fff; --color-card-foreground:#202020; --color-primary:#2563eb; --color-primary-foreground:#fff; --color-muted:#f4f4f5; --color-muted-foreground:#71717a; --color-secondary:#f4f4f5; --color-secondary-foreground:#202020; --color-destructive:#dc2626; --color-border:#e4e4e7; --color-input:#e4e4e7; --color-ring:#2563eb; --radius-md:0.375rem; }',
      { base: webRoot, onDependency() {} },
    );
    const css =
      tailwind.build(candidates) +
      (output.outputFiles.find((f) => f.path.endsWith(".css"))?.text || "");
    if (!js) throw new Error("Compiler produced no JavaScript");
    const nonce = crypto.randomBytes(18).toString("base64");
    const csp = `default-src 'none'; script-src 'nonce-${nonce}'; style-src 'unsafe-inline'; img-src data: https:; font-src data:; connect-src 'none'; form-action 'none'; base-uri 'none'; frame-src 'none';`;
    result.html = `<!doctype html><html><head><meta charset="utf-8"><meta http-equiv="Content-Security-Policy" content="${csp}"><style>body{margin:0;padding:0;font:14px system-ui;color:#202020;background:#fff}*{box-sizing:border-box}${css.replaceAll("</style", "<\\/style")}</style></head><body><div id="root"></div><script nonce="${nonce}">${js.replace(/<\/script/gi, "<\\/script")}</script></body></html>`;
    result.ok = true;
  } catch (error) {
    result.diagnostics = (error.errors || [{ text: error.message }])
      .slice(0, policy.maxDiagnostics)
      .map((e) => ({
        message: e.text,
        ...(e.location ? { file: e.location.file, line: e.location.line } : {}),
      }));
  }
  return result;
}

if (!isMainThread)
  build(workerData).then(
    (result) => parentPort.postMessage({ result }),
    (error) => parentPort.postMessage({ error: error.message }),
  );
// Switching widgets can request another build before the previous worker exits.
// Keep one worker active and let every caller receive its own build result.
function createWidgetBuildQueue(compile = compileWidget) {
  let tail = Promise.resolve();
  return (request) => {
    const result = tail.then(() => compile(request));
    tail = result.then(() => undefined, () => undefined);
    return result;
  };
}
module.exports = { compileWidget, createWidgetBuildQueue, validateFiles, dependencyHash };
