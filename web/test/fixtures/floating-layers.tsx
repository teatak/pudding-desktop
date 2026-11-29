import React, { useState } from "react";
import { createRoot } from "react-dom/client";
import { FloatingLayerScope } from "@/components/ui/floating-layer";
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select";
import { DropdownMenu, DropdownMenuContent, DropdownMenuItem, DropdownMenuTrigger, DropdownMenuSub, DropdownMenuSubContent, DropdownMenuSubTrigger } from "@/components/ui/dropdown-menu";
import { Popover, PopoverContent, PopoverTrigger } from "@/components/ui/popover";
import { HoverCard, HoverCardContent, HoverCardTrigger } from "@/components/ui/hover-card";
import { Tooltip, TooltipContent, TooltipProvider, TooltipTrigger } from "@/components/ui/tooltip";
import { ContextMenu, ContextMenuTrigger, ContextMenuContent, ContextMenuItem } from "@/components/ui/context-menu";
import { Dialog, DialogContent, DialogTitle } from "@/components/ui/dialog";
import { AlertDialog, AlertDialogContent, AlertDialogTitle, AlertDialogCancel } from "@/components/ui/alert-dialog";
import { Sheet, SheetContent, SheetTitle } from "@/components/ui/sheet";

// Extra shared primitives are exercised over the same real guest as Composer.
export function mountFloatingLayersFixture() {
  const host = document.createElement("div");
  document.body.append(host);
  const root = createRoot(host);
  const controls = { active: (_next: boolean) => {}, unmount: () => { root.unmount(); host.remove(); } };
  function Fixture() {
    const [active, setActive] = useState(true);
    controls.active = setActive;
    return <FloatingLayerScope active={active}><div className="fixed top-24 right-8 z-30 flex gap-2 bg-popover p-2" data-floating-fixture>
      <Select defaultValue="one">
        <SelectTrigger data-fixture-select><SelectValue /></SelectTrigger>
        <SelectContent><SelectItem value="one">One</SelectItem><SelectItem value="two">Two</SelectItem></SelectContent>
      </Select>
      <DropdownMenu>
        <DropdownMenuTrigger data-fixture-dropdown>Modal menu</DropdownMenuTrigger>
        <DropdownMenuContent><DropdownMenuItem>Menu action</DropdownMenuItem></DropdownMenuContent>
      </DropdownMenu>
    </div></FloatingLayerScope>;
  }
  root.render(<Fixture />);
  return controls;
}

// Retained panes hide their anchor in the same render that closes a portal.
// Exercise the exit frames as well as the final unmounted state.
export function mountFloatingAnchorFixture(kind: "dropdown" | "submenu" | "popover" | "hover-card" | "tooltip" | "select" | "context" | "dialog" | "alert-dialog" | "sheet", declineClose = false) {
  const host = document.createElement("div");
  document.body.append(host);
  const root = createRoot(host);
  const controls = { close: () => {}, open: () => {}, active: (_next: boolean) => {}, owner: (_next: string) => {}, unmount: () => { root.unmount(); host.remove(); } };
  function Fixture() {
    const [open, setOpen] = useState(kind !== "context");
    const [hidden, setHidden] = useState(false);
    const [active, setActive] = useState(true);
    const [owner, setOwner] = useState("first");
    controls.active = setActive;
    controls.owner = setOwner;
    controls.open = () => {
      if (kind === "context") {
        const trigger = host.querySelector<HTMLElement>("[data-anchor-fixture-trigger]")!;
        const rect = trigger.getBoundingClientRect();
        trigger.dispatchEvent(new MouseEvent("contextmenu", { bubbles: true, clientX: rect.x + 20, clientY: rect.y + 10 }));
      } else setOpen(true);
    };
    controls.close = () => { setHidden(true); setOpen(false); };
    const anchor = <button data-anchor-fixture-trigger hidden={hidden}>Floating anchor</button>;
    const content = { "data-anchor-fixture-content": kind };
    const props = { open, onOpenChange: (next: boolean) => { if (next || !declineClose) setOpen(next); } };
    return <FloatingLayerScope active={active} scopeKey={owner}><div data-scope-fixture data-owner={owner} data-active={active} style={{ position: "fixed", left: 420, top: 280, zIndex: 40 }}>
      <input data-scope-fixture-input defaultValue="Retained draft" />
      {kind === "dropdown" && <DropdownMenu {...props} modal={false}>
        <DropdownMenuTrigger asChild>{anchor}</DropdownMenuTrigger>
        <DropdownMenuContent {...content}><DropdownMenuItem>Action</DropdownMenuItem></DropdownMenuContent>
      </DropdownMenu>}
      {kind === "submenu" && <DropdownMenu {...props} modal={false}>
        <DropdownMenuTrigger asChild>{anchor}</DropdownMenuTrigger>
        <DropdownMenuContent><DropdownMenuSub open={open}>
          <DropdownMenuSubTrigger>Nested actions</DropdownMenuSubTrigger>
          <DropdownMenuSubContent {...content}><DropdownMenuItem>Nested action</DropdownMenuItem></DropdownMenuSubContent>
        </DropdownMenuSub></DropdownMenuContent>
      </DropdownMenu>}
      {kind === "popover" && <Popover {...props}>
        <PopoverTrigger asChild>{anchor}</PopoverTrigger>
        <PopoverContent {...content}>Popover content</PopoverContent>
      </Popover>}
      {kind === "hover-card" && <HoverCard {...props}>
        <HoverCardTrigger asChild>{anchor}</HoverCardTrigger>
        <HoverCardContent {...content}>Hover card content</HoverCardContent>
      </HoverCard>}
      {kind === "tooltip" && <TooltipProvider><Tooltip {...props}>
        <TooltipTrigger asChild>{anchor}</TooltipTrigger>
        <TooltipContent {...content}>Tooltip content</TooltipContent>
      </Tooltip></TooltipProvider>}
      {kind === "select" && <Select {...props} defaultValue="one">
        <SelectTrigger hidden={hidden}><SelectValue /></SelectTrigger>
        <SelectContent {...content} position="popper"><SelectItem value="one">One</SelectItem><SelectItem value="two">Two</SelectItem></SelectContent>
      </Select>}
      {kind === "context" && <ContextMenu {...props} modal={false}>
        <ContextMenuTrigger asChild>{anchor}</ContextMenuTrigger>
        <ContextMenuContent {...content}><ContextMenuItem>Context action</ContextMenuItem></ContextMenuContent>
      </ContextMenu>}
      {kind === "dialog" && <Dialog {...props}><DialogContent {...content} aria-describedby={undefined}><DialogTitle>Dialog fixture</DialogTitle></DialogContent></Dialog>}
      {kind === "alert-dialog" && <AlertDialog {...props}><AlertDialogContent {...content} aria-describedby={undefined}><AlertDialogTitle>Confirmation fixture</AlertDialogTitle><AlertDialogCancel>Cancel</AlertDialogCancel></AlertDialogContent></AlertDialog>}
      {kind === "sheet" && <Sheet {...props}><SheetContent {...content} aria-describedby={undefined}><SheetTitle>Sheet fixture</SheetTitle></SheetContent></Sheet>}
    </div></FloatingLayerScope>;
  }
  root.render(<Fixture />);
  return controls;
}
