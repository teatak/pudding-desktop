import { useEffect, useRef, useState } from "react";
import { AppHistoryControls } from "@/components/AppHistoryControls";
import { SidebarToggle } from "@/components/SidebarToggle";
import { isWindowsShell } from "@/state/shell";

export function WindowsTitleBar() {
  return isWindowsShell() ? <WindowsTitleBarContent /> : null;
}

function WindowsTitleBarContent() {
  const [menus, setMenus] = useState<Array<{ id: string; label: string }>>([]);
  const [activeMenu, setActiveMenu] = useState<string | null>(null);
  const menuRef = useRef<HTMLDivElement>(null);
  useEffect(() => {
    const bridge = window.puddingElectronDesktop!;
    const off = bridge.onApplicationMenuUpdated(setMenus);
    const offActive = bridge.onApplicationMenuActive?.(setActiveMenu);
    void bridge.getApplicationMenu().then(setMenus);
    let altOnly = false;
    const focusMenu = (event: KeyboardEvent) => {
      altOnly = event.key === "Alt";
      if (event.key === "F10" && !event.shiftKey) {
        event.preventDefault();
        menuRef.current?.querySelector<HTMLButtonElement>("button")?.focus();
      }
    };
    const releaseAlt = (event: KeyboardEvent) => {
      if (event.key === "Alt" && altOnly) menuRef.current?.querySelector<HTMLButtonElement>("button")?.focus();
      altOnly = false;
    };
    window.addEventListener("keydown", focusMenu);
    window.addEventListener("keyup", releaseAlt);
    return () => { off(); offActive?.(); window.removeEventListener("keydown", focusMenu); window.removeEventListener("keyup", releaseAlt); };
  }, []);

  const popup = async (id: string, button: HTMLButtonElement) => {
    const rect = button.getBoundingClientRect();
    const items = Array.from(menuRef.current?.querySelectorAll<HTMLButtonElement>("[data-application-menu]") ?? [])
      .map(el => {
        const menuId = el.dataset.applicationMenu;
        if (!menuId) return null;
        const r = el.getBoundingClientRect();
        return { id: menuId, x: Math.round(r.left), y: Math.round(r.top), width: Math.round(r.width), height: Math.round(r.height) };
      })
      .filter((entry): entry is NonNullable<typeof entry> => entry !== null);
    setActiveMenu(id);
    try {
      await window.puddingElectronDesktop!.popupApplicationMenu({ id, x: Math.round(rect.left), y: Math.round(rect.bottom), items });
    } finally { setActiveMenu(null); }
  };
  return (
    <header className="pudding-windows-titlebar drag-region shrink-0 bg-(--shell-chrome-background)" data-windows-titlebar>
      <div className="pudding-windows-titlebar-content flex h-full items-center gap-1 px-2">
        <div className="no-drag-region flex items-center gap-1">
          <SidebarToggle />
          <AppHistoryControls />
        </div>
        <div ref={menuRef} role="menubar" className="no-drag-region ml-2 flex items-center gap-0.5">
          {menus.map(({ id, label }, index) => (
            <button
              key={id}
              role="menuitem"
              aria-haspopup="menu"
              aria-expanded={activeMenu === id}
              data-application-menu={id}
              className="pudding-round-action px-2.5 py-1 text-sm text-muted-foreground hover:bg-interactive-hover hover:text-accent-foreground focus-visible:bg-interactive-hover focus-visible:outline-none aria-expanded:bg-interactive-selected"
              onClick={event => void popup(id, event.currentTarget)}
              onKeyDown={event => {
                if (event.key === "ArrowLeft" || event.key === "ArrowRight") {
                  event.preventDefault();
                  const buttons = menuRef.current!.querySelectorAll<HTMLButtonElement>("button");
                  buttons[(index + (event.key === "ArrowRight" ? 1 : menus.length - 1)) % menus.length]?.focus();
                } else if (event.key === "ArrowDown") {
                  event.preventDefault();
                  void popup(id, event.currentTarget);
                } else if (event.key === "Escape") event.currentTarget.blur();
              }}
            >{label}</button>
          ))}
        </div>
      </div>
    </header>
  );
}
