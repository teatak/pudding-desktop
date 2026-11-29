import { useSyncExternalStore } from "react";

function subscribe(changed: () => void) {
  window.addEventListener("focus", changed);
  window.addEventListener("blur", changed);
  document.addEventListener("visibilitychange", changed);
  return () => {
    window.removeEventListener("focus", changed);
    window.removeEventListener("blur", changed);
    document.removeEventListener("visibilitychange", changed);
  };
}

// A mounted conversation is not being read while another window owns focus.
export function useWindowActive() {
  return useSyncExternalStore(subscribe, () => !document.hidden && document.hasFocus(), () => false);
}
