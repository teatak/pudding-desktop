// Only these existing official shadcn components are exposed to generated code.
const components = [
  "button",
  "card",
  "input",
  "textarea",
  "badge",
  "table",
  "separator",
  "label",
];
const fs = require("node:fs"),
  path = require("node:path");
function uiFiles(webRoot) {
  const files = {};
  for (const name of components)
    files[`__ui/${name}.tsx`] = fs
      .readFileSync(
        path.join(webRoot, "src/components/ui", name + ".tsx"),
        "utf8",
      )
      .replaceAll("@/lib/utils", "./utils");
  files["__ui/utils.ts"] = fs.readFileSync(
    path.join(webRoot, "src/lib/utils.ts"),
    "utf8",
  );
  files["__ui/index.ts"] = components
    .map((name) => `export * from './${name}';`)
    .join("\n");
  files["__ui/widget.tsx"] = fs
    .readFileSync(path.join(__dirname, "WidgetComponents.tsx"), "utf8")
    .replaceAll("@/components/ui/", "./");
  files["__ui/index.ts"] += "\nexport * from './widget';";
  return files;
}
module.exports = { components, uiFiles };
