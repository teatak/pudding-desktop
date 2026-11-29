import react from "@vitejs/plugin-react";
import tailwindcss from "@tailwindcss/vite";
import { execFileSync } from "node:child_process";
import { createHash } from "node:crypto";
import fs from "node:fs";
import { createRequire } from "node:module";
import path from "node:path";
import { defineConfig, loadEnv, type Plugin } from "vite";

import packageMetadata from "../package.json";
import { REMOTE_PROTOCOL } from "./src/remote/protocol";

const nodeRequire = createRequire(import.meta.url);
const dependencyRoot = fs.realpathSync(path.resolve(__dirname, "node_modules"));

export default defineConfig(({ mode }) => {
  const remote = mode === "remote";
  const contracts = nodeRequire(path.resolve(__dirname, "../scripts/core-dependency.cjs")).selectedContractSnapshot();
  const runtimeContract = nodeRequire(path.join(contracts.directory, "runtime.json"));
  const env = loadEnv(mode, process.cwd(), "");
  const daemon = env.PUDDING_DAEMON_URL || "http://127.0.0.1:9679";

  return {
    base: remote ? "./" : undefined,
    build: remote ? {
      outDir: "dist/remote",
      emptyOutDir: true,
      rollupOptions: { input: path.resolve(__dirname, "remote.html") },
    } : undefined,
    cacheDir: path.resolve(__dirname, ".vite-cache", contracts.hash),
    define: {
      __PUDDING_APP_VERSION__: JSON.stringify(packageMetadata.version),
      "process.env.DRAGGABLE_DEBUG": "false",
    },
    plugins: [materialIconTheme(), react(), tailwindcss(), ...(remote ? [remoteEntryName(runtimeContract.protocolVersion)] : [])],
    resolve: {
      dedupe: ["zod"],
      alias: {
        "@/contracts": contracts.directory,
        "/contracts": contracts.directory,
        "@": path.resolve(__dirname, "src"),
      },
    },
    optimizeDeps: {
      // Lazy Studio editors must not discover new shared bundles on first open.
      include: ["recharts", "@tanstack/react-table", "diff", "mermaid", "@tiptap/react", "@tiptap/react/menus", "@tiptap/markdown",
        "shiki/core", "shiki/engine/javascript",
        ...["bash", "css", "diff", "go", "html", "javascript", "json", "jsx", "markdown", "python", "shellscript", "sql", "tsx", "typescript", "yaml"].map((lang) => `@shikijs/langs/${lang}`),
        "@shikijs/themes/dark-plus", "@shikijs/themes/light-plus"],
    },
    server: {
      fs: {
        allow: [__dirname, dependencyRoot, contracts.directory],
      },
      proxy: {
        "/sessions": daemon,
        "/widget-runs": daemon,
        "/widget-pages": daemon,
        "/projects": daemon,
        "/settings": daemon,
        "/assistant": daemon,
        "/providers": daemon,
        "/apps": daemon,
        "/app-assets": daemon,
        "/app-connections": daemon,
        "/browser-test-form": daemon,
      },
    },
  };
});

function materialIconTheme(): Plugin {
  const moduleID = "virtual:material-icon-theme";
  const resolvedModuleID = `\0${moduleID}`;
  let generatedModule: string | undefined;

  return {
    name: "pudding-material-icon-theme",
    resolveId(id) {
      return id === moduleID ? resolvedModuleID : undefined;
    },
    load(id) {
      if (id !== resolvedModuleID) return undefined;
      if (generatedModule) return generatedModule;

      const packagePath = nodeRequire.resolve("material-icon-theme/package.json");
      const packageRoot = path.dirname(packagePath);
      const manifestPath = path.join(packageRoot, "dist/material-icons.json");
      const source = JSON.parse(fs.readFileSync(manifestPath, "utf8")) as {
        iconDefinitions: Record<string, { iconPath: string }>;
        file: string;
        fileExtensions: Record<string, string>;
        fileNames: Record<string, string>;
        light?: {
          fileExtensions?: Record<string, string>;
          fileNames?: Record<string, string>;
        };
      };
      const manifest = {
        file: source.file,
        fileExtensions: source.fileExtensions,
        fileNames: source.fileNames,
        light: {
          fileExtensions: source.light?.fileExtensions,
          fileNames: source.light?.fileNames,
        },
      };
      const iconNames = new Set([
        source.file,
        ...Object.values(source.fileExtensions),
        ...Object.values(source.fileNames),
        ...Object.values(source.light?.fileExtensions || {}),
        ...Object.values(source.light?.fileNames || {}),
      ]);
      const icons = Object.fromEntries(Array.from(iconNames).map((name) => {
        const definition = source.iconDefinitions[name];
        const iconPath = path.resolve(path.dirname(manifestPath), definition.iconPath);
        const svg = fs.readFileSync(iconPath, "utf8");
        return [name, { markup: svg }];
      }));

      generatedModule = `export default ${JSON.stringify({ icons, manifest })};`;
      return generatedModule;
    },
  };
}

function remoteEntryName(coreApiProtocol: number): Plugin {
  return { name: "pudding-remote-entry", enforce: "post", generateBundle(_, bundle) {
    const entry = bundle["remote.html"];
    if (entry?.type === "asset") {
      this.emitFile({ type: "asset", fileName: "index.html", source: entry.source });
      delete bundle["remote.html"];
    }
  }, writeBundle(options) {
    // Desktop package verification uses this provenance; Relay never bundles it.
    const directory = path.resolve(__dirname, options.dir || "dist/remote");
    const html = fs.readFileSync(path.join(directory, "index.html"), "utf8");
    const modulePath = /src="\.\/([^" ]+\.js)"/.exec(html)?.[1];
    if (!modulePath) throw new Error("Remote module entry missing");
    const bytes = fs.readFileSync(path.join(directory, modulePath));
    fs.writeFileSync(path.join(directory, "browser-build.json"), JSON.stringify({
      formatVersion: 1,
      browserApiProtocol: REMOTE_PROTOCOL,
      coreApiProtocol,
      appVersion: packageMetadata.version,
      desktopCommit: execFileSync("git", ["rev-parse", "HEAD"], {cwd: path.resolve(__dirname, ".."), encoding: "utf8"}).trim(),
      entry: {path: modulePath, sha256: createHash("sha256").update(bytes).digest("hex")},
    }, null, 2) + "\n");
  } };
}
