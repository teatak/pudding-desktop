// Transient host layers share dismissal. Only interactive ones shield guests.
export function createFloatingLayers() {
  const layers = new Map<symbol, { close: () => void; shield: boolean }>();
  const listeners = new Set<() => void>();
  const hasShield = () => [...layers.values()].some((layer) => layer.shield);
  const syncDocument = () => {
    if (typeof document === "undefined") return;
    document.documentElement.toggleAttribute("data-floating-layer-open", hasShield());
  };
  const notify = () => {
    syncDocument();
    listeners.forEach((listener) => listener());
  };
  const dismiss = () => [...layers.values()].reverse().forEach(({ close }) => close());
  return {
    subscribe: (listener: () => void) => { listeners.add(listener); return () => { listeners.delete(listener); }; },
    getSnapshot: hasShield,
    register: (close: () => void, shield = true) => {
      const key = Symbol();
      if (!layers.size && typeof window !== "undefined") window.addEventListener("blur", dismiss);
      layers.set(key, { close, shield });
      notify();
      return () => {
        if (!layers.delete(key)) return;
        if (!layers.size && typeof window !== "undefined") window.removeEventListener("blur", dismiss);
        notify();
      };
    },
  };
}

export const floatingLayers = createFloatingLayers();
