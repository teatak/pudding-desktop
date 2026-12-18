import type { AgentInput } from "@/api/client";

export type AgentPreset = Omit<AgentInput, "enabled"> & {
  brand: string;
  installURL: string;
  usageURL?: string;
  login?: string;
};

export const agyCompactEnv = "AGY_CLI_AUTO_COMPACT_OVERRIDE";

// Templates only. Nothing is installed, saved or started by opening this list.
export const agentPresets: AgentPreset[] = [
  { displayName: "Antigravity", brand: "antigravity", command: "agy", args: ["acp"], env: { [agyCompactEnv]: "80%" }, installURL: "https://antigravity.google/download/", login: "agy" },
  { displayName: "Claude Code", brand: "claude", command: "claude-agent-acp", args: [], installURL: "https://github.com/agentclientprotocol/claude-agent-acp" },
  { displayName: "GitHub Copilot CLI", brand: "copilot", command: "copilot", args: ["--acp", "--stdio"], installURL: "https://docs.github.com/en/copilot/reference/copilot-cli-reference/acp-server" },
  { displayName: "Grok Build", brand: "grok-build", command: "grok", args: ["agent", "stdio"], installURL: "https://docs.grok.com/build/overview", login: "grok login", usageURL: "https://grok.com/dashboard/usage" },
  { displayName: "Kimi Code", brand: "kimi", command: "kimi", args: ["acp"], installURL: "https://moonshotai.github.io/kimi-code/en/reference/kimi-acp.html" },
  { displayName: "OpenCode", brand: "opencode", command: "opencode", args: ["acp"], installURL: "https://opencode.ai/docs/cli/acp/" },
  { displayName: "Qwen Code", brand: "qwen", command: "qwen", args: ["--acp"], installURL: "https://qwenlm.github.io/qwen-code-docs/en/users/integration-zed/" },
  { displayName: "Qoder", brand: "qoder", command: "qodercli", args: ["--acp"], installURL: "https://docs.qoder.com/cli/installation", login: "qodercli login" },
  { displayName: "Qoder CN", brand: "qoder-cn", command: "qoderclicn", args: ["--acp"], installURL: "https://docs.qoder.cn/cli/installation", login: "qoderclicn login" },
];

// Keep saved Cursor profiles recognizable without offering Cursor for new installs.
const legacyCursor: AgentPreset = { displayName: "Cursor CLI", brand: "cursor", command: "cursor-agent", args: ["acp"], installURL: "https://cursor.com/docs/cli/overview", usageURL: "https://cursor.com/dashboard/usage" };

export function agentPreset(command: string) {
  const program = command.trim().split(/[\\/]/).pop()?.replace(/\.exe$/i, "");
  if (program === legacyCursor.command) return legacyCursor;
  return agentPresets.find(item => item.command === (program === "qoder" ? "qodercli" : program));
}
