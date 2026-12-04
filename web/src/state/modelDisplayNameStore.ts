import { create } from "zustand";

const STORAGE_KEY = "pudding.modelDisplayNames";

type DisplayNameProfile = {
  id: string;
  models: ReadonlyArray<{ id: string; displayName?: string }>;
};

type ModelDisplayNameState = {
  byKey: Record<string, string>;
  rememberProfiles: (profiles: ReadonlyArray<DisplayNameProfile>) => void;
};

export function modelDisplayNameKey(provider: string, model: string): string {
  return `${provider}:${model}`;
}

export function resolveModelDisplayName(
  byKey: Record<string, string>,
  provider: string | undefined,
  model: string,
): string | undefined {
  if (!provider || !model) {
    return undefined;
  }
  return byKey[modelDisplayNameKey(provider, model)];
}

function readDisplayNames(): Record<string, string> {
  if (typeof window === "undefined") {
    return {};
  }
  try {
    const parsed = JSON.parse(window.localStorage.getItem(STORAGE_KEY) || "{}") as Record<string, unknown>;
    return Object.fromEntries(
      Object.entries(parsed).filter(([key, value]) => key && typeof value === "string" && value),
    ) as Record<string, string>;
  } catch {
    return {};
  }
}

function writeDisplayNames(displayNames: Record<string, string>) {
  if (typeof window === "undefined") {
    return;
  }
  try {
    if (Object.keys(displayNames).length > 0) {
      window.localStorage.setItem(STORAGE_KEY, JSON.stringify(displayNames));
    } else {
      window.localStorage.removeItem(STORAGE_KEY);
    }
  } catch {
    // localStorage 可能被禁用;展示名继续使用内存态。
  }
}

export const useModelDisplayNameStore = create<ModelDisplayNameState>((set) => ({
  byKey: readDisplayNames(),
  rememberProfiles: (profiles) => {
    set((state) => {
      let next: Record<string, string> | null = null;
      for (const profile of profiles) {
        if (!profile.id || profile.models.length === 0) {
          continue;
        }
        for (const model of profile.models) {
          if (!model.id) {
            continue;
          }
          const key = modelDisplayNameKey(profile.id, model.id);
          const displayName = model.displayName?.trim() || "";
          const current = next ?? state.byKey;
          if (displayName) {
            if (current[key] !== displayName) {
              next ??= { ...state.byKey };
              next[key] = displayName;
            }
          } else if (Object.hasOwn(current, key)) {
            next ??= { ...state.byKey };
            delete next[key];
          }
        }
      }
      if (!next) {
        return state;
      }
      writeDisplayNames(next);
      return { byKey: next };
    });
  },
}));
