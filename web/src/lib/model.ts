import type { ProviderModel } from "@/api/client";
import { providerModelDisplayName } from "@/provider/presets";

function vendorKey(value: string) {
  return value.toLowerCase().replace(/[\s._-]/g, "");
}

export function cleanModelDisplayName(raw: string, id?: string): string {
  let text = raw.trim();
  // 名称和别名共用一个字段。去掉「Z Ai / 」或「Qwen: 」前先核对厂商，保留「工作 / 快速」等别名。
  const prefix = text.match(/^(?:([a-z0-9_.-]+):\s+|(.+?) \/ )(.+)$/i);
  if (prefix) {
    const vendor = vendorKey(prefix[1] || prefix[2]);
    if (id && !id.split("/").some(part => vendorKey(part).startsWith(vendor))) return text;
    text = prefix[3].trim();
  }
  return text.replace(/\s*\((?:free|batch)\)$/i, "").trim() || text;
}

// 目录里的名称来自服务商配置或 Agent 返回值，只有缺失时才从 ID 生成。
export function formatModelLabel(id: string, displayName?: string): string {
  return cleanModelDisplayName(displayName?.trim() || providerModelDisplayName(id), id);
}

export function filterModelCandidates(candidates: ProviderModel[], filter: string) {
  const query = filter.trim().toLowerCase();
  if (!query) return candidates;
  return candidates.filter(({ id, displayName }) =>
    id.toLowerCase().includes(query) || displayName?.toLowerCase().includes(query)
      || formatModelLabel(id, displayName).toLowerCase().includes(query),
  );
}
