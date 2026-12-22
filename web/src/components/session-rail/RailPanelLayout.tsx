import { forwardRef, useLayoutEffect, useRef, useState, type ComponentProps, type ReactNode } from "react";

import { AppTooltip, TruncatedTooltip } from "@/components/AppTooltip";
import { useRailGroupStore } from "@/state/railGroupStore";
import { ChevronRight, Search } from "@/components/icons";
import { Collapsible, CollapsibleContent, CollapsibleTrigger } from "@/components/ui/collapsible";
import { RailIconAction } from "@/components/session-rail/RailIconAction";
import { ShellActionButton } from "@/components/ShellActionButton";
import { InputGroup, InputGroupAddon, InputGroupInput } from "@/components/ui/input-group";
import {
  SidebarContent,
  SidebarGroup,
  SidebarGroupContent,
  SidebarGroupLabel,
  SidebarHeader,
  SidebarMenu,
  SidebarMenuButton,
  SidebarMenuItem,
} from "@/components/ui/sidebar";
import { Tooltip, TooltipContent, TooltipTrigger } from "@/components/ui/tooltip";
import { cn } from "@/lib/utils";

// 各入口侧栏的统一结构，以会话侧栏为准：头部是标题行和回到本页首页的菜单项（打开对话框的操作不放这里）；
// 列表里的菜单项、分组标题、列表项同为 30px 行高，行与行之间 2px，分组标题上方留出 8px (pt-2) 间距增加分组分隔感。

export type RailFilter = {
  label: string;
  // null 表示过滤框收起。
  value: string | null;
  onChange: (value: string | null) => void;
};

// 标题行右侧是搜索按钮：会话侧栏传 action（打开搜索对话框）；其余侧栏传 filter，
// 点搜索按钮在菜单项下方展开过滤框，再点一次或按 Esc 收起并清空。
export function RailPanelHeader({
  action,
  children,
  filter,
  leading,
  title,
}: {
  action?: ReactNode;
  // 回到本页首页的菜单项；没有首页的页面（设置）不传。
  children?: ReactNode;
  filter?: RailFilter;
  leading?: ReactNode;
  title?: ReactNode;
}) {
  const filterToggleRef = useRef<HTMLButtonElement>(null);
  const showTitleRow = Boolean(title || leading || filter || action);
  return (
    <SidebarHeader className="px-2 pt-2 pb-0">
      {showTitleRow ? (
        <div
          data-rail-title
          className="flex h-8 items-center justify-between gap-2 pl-2"
        >
          <div className="flex min-w-0 items-center gap-1">
            {leading}
            {/* 品牌字标的图标向左伸出文字框，不能裁切；文字标题才截断。 */}
            <h2 className={cn("min-w-0 text-lg font-semibold tracking-normal", typeof title === "string" && "truncate")}>
              {title}
            </h2>
          </div>
          {filter ? (
            <AppTooltip content={filter.label}>
              <ShellActionButton
                ref={filterToggleRef}
                aria-label={filter.label}
                aria-pressed={filter.value !== null}
                className="size-8 shrink-0"
                data-rail-filter-toggle
                size="icon"
                onClick={() => filter.onChange(filter.value === null ? "" : null)}
              >
                <Search />
              </ShellActionButton>
            </AppTooltip>
          ) : action}
        </div>
      ) : null}
      {children ? <SidebarMenu className="gap-0.5">{children}</SidebarMenu> : null}
      {filter && filter.value !== null ? (
        <InputGroup className="h-8" data-rail-filter>
          <InputGroupAddon>
            <Search />
          </InputGroupAddon>
          <InputGroupInput
            autoFocus
            aria-label={filter.label}
            placeholder={filter.label}
            value={filter.value}
            onChange={(event) => filter.onChange(event.target.value)}
            onKeyDown={(event) => {
              if (event.key === "Escape") {
                event.preventDefault();
                // 过滤框随即卸载，焦点交回搜索按钮，不落到页面上。
                filterToggleRef.current?.focus();
                filter.onChange(null);
              }
            }}
          />
        </InputGroup>
      ) : null}
    </SidebarHeader>
  );
}

// 头部菜单项：新对话、开始创作等，在首页时为选中态。
export function RailPanelMenuButton({
  className,
  icon,
  label,
  badge,
  action,
  actionHighlightsRow = true,
  ...props
}: ComponentProps<typeof SidebarMenuButton> & { icon: ReactNode; label: string; badge?: ReactNode; action?: ReactNode; actionHighlightsRow?: boolean }) {
  const labelRef = useRef<HTMLSpanElement>(null);
  return (
    <SidebarMenuItem>
      <TruncatedTooltip content={label} textRef={labelRef}>
        <SidebarMenuButton
          data-slot="sidebar-menu-button"
          className={cn(
            "relative h-[30px] px-2 py-1",
            action && "pr-8",
            action &&
              actionHighlightsRow &&
              "group-hover/menu-item:bg-sidebar-accent group-hover/menu-item:text-sidebar-accent-foreground group-focus-within/menu-item:bg-sidebar-accent group-focus-within/menu-item:text-sidebar-accent-foreground group-has-[[data-state=open]]/menu-item:bg-sidebar-accent group-has-[[data-state=open]]/menu-item:text-sidebar-accent-foreground",
            className,
          )}
          {...props}
        >
          {icon}
          <span ref={labelRef} className="min-w-0 flex-1 truncate">{label}</span>
          {badge ? (
            <span
              className={cn(
                "pointer-events-none absolute right-2 top-1/2 flex -translate-y-1/2 items-center justify-center transition-opacity",
                action &&
                  "group-hover/menu-item:opacity-0 group-focus-within/menu-item:opacity-0 group-has-[[data-state=open]]/menu-item:opacity-0",
              )}
            >
              {badge}
            </span>
          ) : null}
        </SidebarMenuButton>
      </TruncatedTooltip>
      {action && <div className="absolute top-1/2 right-1 flex -translate-y-1/2 items-center">{action}</div>}
    </SidebarMenuItem>
  );
}

// 列表区紧接头部，分组之间与行间距相同。
export function RailPanelContent({ children, className, ...props }: ComponentProps<typeof SidebarContent>) {
  const contentRef = useRef<HTMLDivElement>(null);
  const [fade, setFade] = useState("");

  useLayoutEffect(() => {
    const content = contentRef.current;
    const container = content?.parentElement;
    if (!content || !container) return;

    const update = () => {
      const top = container.scrollTop > 1;
      const bottom = container.scrollTop + container.clientHeight < container.scrollHeight - 1;
      setFade(top && bottom ? "both" : top ? "top" : bottom ? "bottom" : "");
    };
    update();
    container.addEventListener("scroll", update, { passive: true });
    const observer = new ResizeObserver(update);
    observer.observe(container);
    observer.observe(content);
    return () => {
      container.removeEventListener("scroll", update);
      observer.disconnect();
    };
  }, []);

  return (
    <SidebarContent
      className={cn("touch-pan-y pt-0.5 pb-2 overscroll-contain", fade && `pudding-session-rail-content-fade-${fade}`, className)}
      {...props}
    >
      <div ref={contentRef} className="flex shrink-0 flex-col gap-0.5">
        {children}
      </div>
    </SidebarContent>
  );
}

export function RailGroup({ children, label, collapseKey, forceOpen = false }: {
  children: ReactNode; label?: ReactNode; collapseKey?: string; forceOpen?: boolean;
}) {
  const collapsed = useRailGroupStore(state => collapseKey ? Boolean(state.collapsed[collapseKey]) : false);
  const content = <SidebarGroupContent className={label ? "pt-0.5" : undefined}>
    <SidebarMenu className="gap-0.5">{children}</SidebarMenu>
  </SidebarGroupContent>;
  if (collapseKey && label) return (
    <Collapsible asChild open={forceOpen || !collapsed} onOpenChange={expanded => {
      if (!forceOpen) useRailGroupStore.getState().setExpanded(collapseKey, expanded);
    }}>
      <SidebarGroup data-rail-group={collapseKey} className="px-2 pt-2 pb-0">
        <CollapsibleTrigger asChild>
          <SidebarGroupLabel asChild className="h-[30px]">
            <button type="button" className="group w-full gap-1.5 rounded-md hover:bg-sidebar-accent focus-visible:ring-2 focus-visible:ring-ring">
              <span className="min-w-0 flex-1 truncate text-left">{label}</span>
              <ChevronRight className="size-3 shrink-0 transition-transform group-data-[state=open]:rotate-90" />
            </button>
          </SidebarGroupLabel>
        </CollapsibleTrigger>
        <CollapsibleContent>{content}</CollapsibleContent>
      </SidebarGroup>
    </Collapsible>
  );
  return (
    <SidebarGroup className={cn("px-2 pb-0", label ? "pt-2" : "pt-0")}>
      {label ? <SidebarGroupLabel className="h-[30px]">{label}</SidebarGroupLabel> : null}
      {content}
    </SidebarGroup>
  );
}

// 过滤框收起或为空时不过滤；否则任一文本包含关键字即保留，忽略大小写。
export function railFilterMatches(filter: string | null, locale: string, ...texts: Array<string | undefined>) {
  const query = filter?.trim().toLocaleLowerCase(locale);
  return !query || texts.some((text) => text?.toLocaleLowerCase(locale).includes(query));
}

const railItemActionWidth = 24;

// 列表项：图标、名称、名称后的标记与项尾状态。有快捷操作时与会话项一致：悬停、键盘聚焦或菜单打开时，
// 操作按钮盖住项尾状态；状态位至少留出操作按钮的宽度，名称的截断位置不随悬停变化。
export function RailItem({
  actions = [],
  active,
  badge,
  className,
  icon,
  label,
  labelClassName,
  meta,
  tooltip,
  ...props
}: Omit<ComponentProps<"button">, "children"> & {
  actions?: ReactNode[];
  active: boolean;
  badge?: ReactNode;
  icon: ReactNode;
  label: string;
  labelClassName?: string;
  meta?: ReactNode;
  tooltip?: ReactNode;
}) {
  const hasActions = actions.length > 0;
  const labelRef = useRef<HTMLSpanElement>(null);
  const button = (
    <SidebarMenuButton
      data-slot="sidebar-menu-button"
      asChild
      className={cn(
        "h-[30px] px-2 py-1 focus-visible:bg-sidebar-accent focus-visible:text-sidebar-accent-foreground focus-visible:ring-inset",
        hasActions &&
          "group-hover/menu-item:bg-sidebar-accent group-hover/menu-item:text-sidebar-accent-foreground group-has-[[aria-expanded=true]]/menu-item:bg-sidebar-accent",
        className,
      )}
      isActive={active}
    >
      <button type="button" {...props}>
        {icon}
        <span className="flex min-w-0 flex-1 items-center gap-1.5">
          <span ref={labelRef} className={cn("min-w-0 truncate", labelClassName)}>{label}</span>
          {badge}
        </span>
        {meta || hasActions ? (
          <span
            className={cn(
              "flex shrink-0 items-center justify-end",
              hasActions &&
                "transition-opacity group-hover/menu-item:opacity-0 group-has-[:focus-visible]/menu-item:opacity-0 group-has-[[aria-expanded=true]]/menu-item:opacity-0",
            )}
            // 按钮宽 24px、贴项右缘 4px，状态位右缘在 8px 内边距处。
            style={hasActions ? { minWidth: actions.length * railItemActionWidth - 4 } : undefined}
          >
            {meta}
          </span>
        ) : null}
      </button>
    </SidebarMenuButton>
  );
  return (
    <SidebarMenuItem>
      {tooltip ? <AppTooltip side="right" content={tooltip}>{button}</AppTooltip>
        : <TruncatedTooltip content={label} textRef={labelRef}>{button}</TruncatedTooltip>}
      {hasActions ? <div className="absolute inset-y-0 right-1 flex items-center">{actions}</div> : null}
    </SidebarMenuItem>
  );
}

// 列表项的快捷操作按钮，平时隐藏；打开菜单的按钮在菜单展开期间保持显示。直接执行的操作传 tooltip，
// 作为菜单触发器（asChild）时不传，由菜单自己承担说明。
export const RailItemAction = forwardRef<HTMLButtonElement, ComponentProps<"button"> & { tooltip?: string }>(
  function RailItemAction({ className, tooltip, ...props }, ref) {
    const button = (
      <RailIconAction
        ref={ref}
        aria-label={tooltip}
        className={cn(
          "text-muted-foreground group-hover/menu-item:opacity-100 group-has-[:focus-visible]/menu-item:opacity-100 aria-expanded:opacity-100",
          className,
        )}
        {...props}
      />
    );
    if (!tooltip) {
      return button;
    }
    return (
      <Tooltip>
        <TooltipTrigger asChild>{button}</TooltipTrigger>
        <TooltipContent side="right" sideOffset={4}>
          {tooltip}
        </TooltipContent>
      </Tooltip>
    );
  },
);
