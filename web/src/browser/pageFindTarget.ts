export type FindTarget = {
  id: string;
  open: () => void;
  close: () => void;
};

let activeContentPageFind: FindTarget | null = null;
let openFindTarget: FindTarget | null = null;
let activeFindRegion: "content" | "conversation" = "conversation";

export function registerContentPageFind(target: FindTarget) {
  activeContentPageFind = target;
  return () => {
    if (activeContentPageFind !== target) return;
    activeContentPageFind = null;
    closeFind(target.id);
    activeFindRegion = "conversation";
  };
}

export function openActiveContentPageFind() {
  if (activeFindRegion !== "content" || !activeContentPageFind) return false;
  openFind(activeContentPageFind);
  return true;
}

export function isActiveContentPageFind(id: string) {
  return activeFindRegion === "content" && activeContentPageFind?.id === id;
}

export function openFind(target: FindTarget) {
  if (openFindTarget?.id !== target.id) {
    const previous = openFindTarget;
    openFindTarget = null;
    previous?.close();
  }
  target.open();
  openFindTarget = target;
}

export function closeFind(targetID: string) {
  if (openFindTarget?.id !== targetID) return;
  closeOpenFind();
}

export function closeOpenFind() {
  if (!openFindTarget) return;
  const target = openFindTarget;
  openFindTarget = null;
  target.close();
}

export function activateContentPageFindRegion() {
  activeFindRegion = "content";
}

export function activateConversationFindRegion() {
  activeFindRegion = "conversation";
}
