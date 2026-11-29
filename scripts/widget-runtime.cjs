#!/usr/bin/env node
// Package exactly the fixed compiler/runtime dependency closure, never generated dependencies.
const fs = require("node:fs"),
  path = require("node:path"),
  { spawnSync } = require("node:child_process");
const { components } = require("../electron/widget-ui.cjs");
const root = path.resolve(__dirname, ".."),
  web = path.join(root, "web");
const roots = [
  "esbuild",
  "typescript",
  "react",
  "react-dom",
  "@types/react",
  "@types/react-dom",
  "@tanstack/react-query",
  "react-hook-form",
  "zod",
  "recharts",
  "lucide-react",
  "dompurify",
  "@tailwindcss/node",
  "@tailwindcss/oxide",
  "tailwindcss",
  "class-variance-authority",
  "radix-ui",
  "clsx",
  "tailwind-merge",
  "cn",
];
function installCommand(arch, platform = process.platform) {
  if (!["arm64", "x64"].includes(arch))
    throw new Error("Unsupported widget runtime architecture");
  const args = ["ci", "--ignore-scripts", "--no-audit", "--no-fund", "--omit=dev",
    `--os=${platform}`, `--cpu=${arch}`];
  // npm.cmd is a batch file. Only these fixed arguments enter cmd.exe; no shell:true.
  return platform === "win32"
    ? { command: "cmd.exe", args: ["/d", "/s", "/c", `npm.cmd ${args.join(" ")}`] }
    : { command: "npm", args };
}
function runtimeLock(source) {
  const selected = new Map();
  function resolve(name, from = "") {
    let parent = from;
    while (parent) {
      const candidate = parent + "/node_modules/" + name;
      if (source.packages[candidate]) return candidate;
      const next = parent.lastIndexOf("/node_modules/");
      if (next < 0) break;
      parent = parent.slice(0, next);
    }
    const candidate = "node_modules/" + name;
    if (!source.packages[candidate])
      throw new Error(`Missing locked runtime dependency ${name}`);
    return candidate;
  }
  function visit(key) {
    if (selected.has(key)) return;
    const pkg = source.packages[key];
    selected.set(key, { ...pkg, dev: false, devOptional: false });
    for (const name of Object.keys({
      ...pkg.dependencies,
      ...pkg.optionalDependencies,
      ...pkg.peerDependencies,
    })) {
      if (
        pkg.peerDependenciesMeta?.[name]?.optional &&
        !source.packages["node_modules/" + name]
      )
        continue;
      visit(resolve(name, key));
    }
  }
  for (const name of roots) visit(resolve(name));
  const dependencies = Object.fromEntries(
    roots.map((name) => [name, source.packages[resolve(name)].version]),
  );
  const metadata = {
    name: "pudding-widget-runtime",
    version: "1.0.0",
    private: true,
    dependencies,
  };
  return {
    name: metadata.name,
    version: metadata.version,
    lockfileVersion: 3,
    requires: true,
    packages: { "": metadata, ...Object.fromEntries(selected) },
  };
}
function prepare(arch, { installed = false } = {}) {
  const install = installCommand(arch);
  const lock = runtimeLock(JSON.parse(fs.readFileSync(path.join(web, "package-lock.json"), "utf8")));
  const metadata = lock.packages[""];
  const destination = path.join(root, "dist", "widget-runtime", arch, "web");
  fs.mkdirSync(destination, { recursive: true });
  fs.writeFileSync(
    path.join(destination, "package.json"),
    JSON.stringify(metadata, null, 2) + "\n",
  );
  fs.writeFileSync(
    path.join(destination, "package-lock.json"),
    JSON.stringify(lock, null, 2) + "\n",
  );
  if (installed) {
    if (arch !== process.arch)
      throw new Error(
        "Installed dependency staging requires the host architecture",
      );
    for (const [key, pkg] of Object.entries(lock.packages)) {
      if (!key) continue;
      if (
        (pkg.os && !pkg.os.includes(process.platform)) ||
        (pkg.cpu && !pkg.cpu.includes(arch))
      )
        continue;
      const from = path.join(web, key);
      if (!fs.existsSync(from))
        throw new Error("Missing installed dependency: " + key);
      fs.cpSync(from, path.join(destination, key), {
        recursive: true,
        filter: (p) =>
          !path.relative(from, p).split(path.sep).includes("node_modules"),
      });
    }
  } else {
    const result = spawnSync(
      install.command,
      install.args,
      { cwd: destination, stdio: "inherit" },
    );
    if (result.status !== 0)
      throw new Error("Widget runtime dependency staging failed", { cause: result.error });
  }
  for (const relative of [
    "lib/utils.ts",
    ...components.map((name) => `components/ui/${name}.tsx`),
  ]) {
    const dest = path.join(destination, "src", relative);
    fs.mkdirSync(path.dirname(dest), { recursive: true });
    fs.copyFileSync(path.join(web, "src", relative), dest);
  }
  // Keep the same dependency identity in development and packaged builds.
  fs.copyFileSync(
    path.join(web, "package-lock.json"),
    path.join(destination, "dependency-lock.json"),
  );
  return destination;
}
if (require.main === module) {
  const arch = process.argv[2] || process.arch;
  console.log(
    prepare(arch, { installed: process.argv.includes("--installed") }),
  );
}
module.exports = { prepare, installCommand, runtimeLock };
