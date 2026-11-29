import type { ComponentType } from "react";
import {
  Bird,
  BookOpen,
  Bot,
  Boxes,
  CandyCane,
  CircleStar,
  Crown,
  Fan,
  Gem,
  Gift,
  GraduationCap,
  HeartHandshake,
  PawPrint,
  Plane,
  Rocket,
  Sparkles,
  Target,
} from "@/components/icons";

export type SessionAvatarTheme = {
  bgClass: string;
  textClass: string;
  ringClass: string;
};

// 子会话头像图标池（共 17 种）
const AVATAR_ICONS: ComponentType<{ className?: string }>[] = [
  Sparkles,
  CandyCane,
  Bot,
  GraduationCap,
  Rocket,
  BookOpen,
  Target,
  Crown,
  Gift,
  HeartHandshake,
  Boxes,
  Gem,
  Plane,
  CircleStar,
  PawPrint,
  Bird,
  Fan,
];

// 高雅平衡、适配暗色与亮色模式的主题色板
const AVATAR_THEMES: SessionAvatarTheme[] = [
  {
    bgClass: "bg-blue-500/10 dark:bg-blue-400/15",
    textClass: "text-blue-600 dark:text-blue-400",
    ringClass: "ring-blue-500/20",
  },
  {
    bgClass: "bg-violet-500/10 dark:bg-violet-400/15",
    textClass: "text-violet-600 dark:text-violet-400",
    ringClass: "ring-violet-500/20",
  },
  {
    bgClass: "bg-emerald-500/10 dark:bg-emerald-400/15",
    textClass: "text-emerald-600 dark:text-emerald-400",
    ringClass: "ring-emerald-500/20",
  },
  {
    bgClass: "bg-amber-500/10 dark:bg-amber-400/15",
    textClass: "text-amber-600 dark:text-amber-400",
    ringClass: "ring-amber-500/20",
  },
  {
    bgClass: "bg-rose-500/10 dark:bg-rose-400/15",
    textClass: "text-rose-600 dark:text-rose-400",
    ringClass: "ring-rose-500/20",
  },
  {
    bgClass: "bg-cyan-500/10 dark:bg-cyan-400/15",
    textClass: "text-cyan-600 dark:text-cyan-400",
    ringClass: "ring-cyan-500/20",
  },
  {
    bgClass: "bg-indigo-500/10 dark:bg-indigo-400/15",
    textClass: "text-indigo-600 dark:text-indigo-400",
    ringClass: "ring-indigo-500/20",
  },
  {
    bgClass: "bg-teal-500/10 dark:bg-teal-400/15",
    textClass: "text-teal-600 dark:text-teal-400",
    ringClass: "ring-teal-500/20",
  },
  {
    bgClass: "bg-fuchsia-500/10 dark:bg-fuchsia-400/15",
    textClass: "text-fuchsia-600 dark:text-fuchsia-400",
    ringClass: "ring-fuchsia-500/20",
  },
  {
    bgClass: "bg-orange-500/10 dark:bg-orange-400/15",
    textClass: "text-orange-600 dark:text-orange-400",
    ringClass: "ring-orange-500/20",
  },
  {
    bgClass: "bg-sky-500/10 dark:bg-sky-400/15",
    textClass: "text-sky-600 dark:text-sky-400",
    ringClass: "ring-sky-500/20",
  },
  {
    bgClass: "bg-lime-500/10 dark:bg-lime-400/15",
    textClass: "text-lime-600 dark:text-lime-400",
    ringClass: "ring-lime-500/20",
  },
];

// FNV-1a 32位快速稳定哈希
function stringHash(input: string): number {
  let hash = 2166136261;
  for (let i = 0; i < input.length; i += 1) {
    hash ^= input.charCodeAt(i);
    hash = Math.imul(hash, 16777619);
  }
  return hash >>> 0;
}

export function getSessionAvatarMeta(sessionID: string) {
  const hash = stringHash(sessionID || "default");
  const iconIndex = hash % AVATAR_ICONS.length;
  // 错开取模，避免图标和颜色出现高度相关性
  const themeIndex = ((hash >> 4) ^ hash) % AVATAR_THEMES.length;

  return {
    Icon: AVATAR_ICONS[iconIndex] ?? Sparkles,
    theme: AVATAR_THEMES[themeIndex] ?? AVATAR_THEMES[0]!,
  };
}
