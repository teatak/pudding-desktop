import { cn } from "@/lib/utils";

// 品牌图标替代首字母 P，尺寸随所在文字的字号缩放（图标 1.2em，与原 24px 图标配 20px 文字的比例一致）。
// 图标绝对定位、左侧留出它的位置，文字仍走普通行内排版，基线与其他侧栏标题一致；文字的字号、字重与
// 颜色继承外层标题。图标左移 0.16em 抵消 SVG 自带留白，并对 P 的粗圆弧做光学补偿。
export function PuddingWordmark({ className }: { className?: string }) {
  return (
    <span
      aria-label="Pudding"
      className={cn("relative inline-block pl-[0.94em]", className)}
      role="img"
    >
      <svg
        aria-hidden="true"
        className="absolute top-1/2 -left-[0.16em] size-[1.2em] -translate-y-1/2 text-[var(--brand-accent)]"
        fill="currentColor"
        viewBox="0 0 120 120"
      >
        <path
          fillRule="evenodd"
          d="M39 14H65C91 14 107 29 107 51C107 73 91 88 65 88H44C42.5 88 41.5 89 40.5 90.5L29 105C27 108 25 110 22 110C19 110 17 107.5 17 104V38C17 24 27 14 39 14ZM47 35H67C78 35 85 41 85 51C85 61 78 67 67 67H47C42 67 39 64 39 59V43C39 38 42 35 47 35Z"
        />
      </svg>
      <span aria-hidden="true">udding</span>
    </span>
  );
}
