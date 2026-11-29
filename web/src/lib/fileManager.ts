type Translate = (key: string, values?: Record<string, string | number>) => string;

export function fileManagerLabels(t: Translate) {
  const shell = typeof document === "undefined" ? "" : document.documentElement.dataset.shell;
  const platform = shell === "electron-windows" ? "windows" : shell === "electron-mac" ? "mac" : "other";
  const fileManager = t(`fileManager.${platform}`);
  return {
    reveal: t("project.revealPath", { fileManager }),
    revealFailed: t("project.revealFailed", { fileManager }),
  };
}
