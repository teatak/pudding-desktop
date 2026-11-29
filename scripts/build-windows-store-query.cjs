const { execFileSync } = require("node:child_process");
const fs = require("node:fs");
const path = require("node:path");

const root = path.resolve(__dirname, "..");

function compilerConfiguration(systemRoot, output, runtime) {
  const framework = path.win32.join(systemRoot, "Microsoft.NET", "Framework64", "v4.0.30319");
  const metadata = path.win32.join(systemRoot, "System32", "WinMetadata");
  return {
    compiler: path.win32.join(framework, "csc.exe"),
    args: ["/nologo", "/utf8output", "/target:exe", "/platform:anycpu", "/optimize+", "/out:" + output,
      "/r:System.Windows.Forms.dll", "/r:System.Web.Extensions.dll", "/r:" + runtime,
      ...["Windows.Foundation", "Windows.Services", "Windows.ApplicationModel"].map(name => "/r:" + path.win32.join(metadata, name + ".winmd")),
      path.join(root, "native", "windows", "StoreUpdateQuery.cs")],
  };
}

function buildStoreQuery(outputDirectory) {
  if (process.platform !== "win32") throw new Error("Store query helper must be built on Windows");
  fs.mkdirSync(outputDirectory, { recursive: true });
  const output = path.join(outputDirectory, "StoreUpdateQuery.exe");
  const runtimeRoot = path.join(process.env.SystemRoot, "Microsoft.NET", "assembly", "GAC_MSIL", "System.Runtime");
  const references = fs.readdirSync(runtimeRoot).map(name => path.join(runtimeRoot, name, "System.Runtime.dll"))
    .filter(file => fs.statSync(file, { throwIfNoEntry: false })?.isFile());
  if (references.length !== 1) throw new Error("Expected one installed .NET Framework System.Runtime reference");
  const config = compilerConfiguration(process.env.SystemRoot, output, references[0]);
  execFileSync(config.compiler, config.args, { stdio: "inherit" });
  // AnyCPU IL runs on the built-in .NET Framework, not an x86 native helper.
  return output;
}

function buildStoreRestart(outputDirectory, arch = process.arch, env = process.env) {
  if (process.platform !== "win32" || !["arm64", "x64"].includes(arch)) throw new Error("Store restart bridge requires Windows ARM64 or x64");
  fs.mkdirSync(outputDirectory, { recursive: true });
  const output = path.join(outputDirectory, "StoreRestart.node");
  execFileSync(env.CC || "gcc", ["-shared", "-O2", "-Wall", "-Wextra", "-Wl,--no-insert-timestamp",
    "-o", output, path.join(root, "native", "windows", "StoreRestart.c")], { stdio: "inherit", env });
  // A wrong CC must fail packaging before a mismatched DLL reaches the app.
  const bytes = fs.readFileSync(output);
  const machine = bytes.readUInt16LE(bytes.readUInt32LE(60) + 4);
  if (machine !== (arch === "arm64" ? 0xaa64 : 0x8664)) throw new Error("Store restart bridge architecture mismatch");
  return output;
}

module.exports = { buildStoreQuery, buildStoreRestart, compilerConfiguration };
if (require.main === module) buildStoreQuery(process.argv[2]);
