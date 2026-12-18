import type { AgentInput } from "@/api/client";
import { isWindowsShell } from "@/state/shell";

export type AgentPreset = Omit<AgentInput, "enabled"> & {
  brand: string;
  installURL: string;
  usageURL?: string;
  // Some CLIs require a second command inside the interactive session.
  login?: string | { command: string; prompt: string };
};

export const agyCompactEnv = "AGY_CLI_AUTO_COMPACT_OVERRIDE";

export const agyPreset = {
  displayName: "Antigravity", brand: "antigravity", command: "agy", args: ["acp"], env: { [agyCompactEnv]: "80%" },
  installURL: "https://antigravity.google/docs/getting-started/?tab=cli", login: "agy login",
} satisfies AgentPreset;

// Templates only. Nothing is installed, saved or started by opening this list.
export const agentPresets: AgentPreset[] = [
  agyPreset,
  { displayName: "Claude Code", brand: "claude", command: "claude-agent-acp", args: [], installURL: "https://github.com/agentclientprotocol/claude-agent-acp#standalone-executables", login: "claude-agent-acp --cli auth login" },
  { displayName: "GitHub Copilot CLI", brand: "copilot", command: "copilot", args: ["--acp", "--stdio"], installURL: "https://docs.github.com/en/copilot/how-tos/copilot-cli/set-up-copilot-cli/install-copilot-cli", login: "copilot login" },
  { displayName: "Grok Build", brand: "grok-build", command: "grok", args: ["agent", "stdio"], installURL: "https://docs.grok.com/build/overview", login: "grok login", usageURL: "https://grok.com/dashboard/usage" },
  { displayName: "Kimi Code", brand: "kimi", command: "kimi", args: ["acp"], installURL: "https://moonshotai.github.io/kimi-code/en/guides/getting-started.html", login: "kimi login" },
  { displayName: "OpenCode", brand: "opencode", command: "opencode", args: ["acp"], installURL: "https://opencode.ai/docs/", login: "opencode auth login" },
  { displayName: "Qwen Code", brand: "qwen", command: "qwen", args: ["--acp"], installURL: "https://qwenlm.github.io/qwen-code-docs/en/users/quickstart/", login: { command: "qwen", prompt: "/auth" } },
  { displayName: "Qoder", brand: "qoder", command: "qodercli", args: ["--acp"], installURL: "https://docs.qoder.com/cli/installation", login: "qodercli login" },
  { displayName: "Qoder CN", brand: "qoder-cn", command: "qoderclicn", args: ["--acp"], installURL: "https://docs.qoder.cn/cli/installation", login: "qoderclicn login" },
];

// Keep saved Cursor profiles recognizable without offering Cursor for new installs.
const legacyCursor: AgentPreset = { displayName: "Cursor CLI", brand: "cursor", command: "cursor-agent", args: ["acp"], installURL: "https://cursor.com/docs/cli/overview", usageURL: "https://cursor.com/dashboard/usage" };

export function agentPreset(command: string) {
  const filename = command.trim().split(/[\\/]/).pop()!;
  // Match the Windows launcher, while preserving the exact command for execution.
  const program = isWindowsShell()
    ? filename.toLowerCase().replace(/\.(exe|cmd|bat)$/, "")
    : filename.replace(/\.exe$/i, "");
  if (program === legacyCursor.command) return legacyCursor;
  return agentPresets.find(item => item.command === (program === "qoder" ? "qodercli" : program));
}
