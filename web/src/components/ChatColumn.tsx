import type { Ref, ReactNode } from "react";

import { cn } from "@/lib/utils";

// 会话内容列:正文、输入框、上下遮罩共用的同一条居中列。
// 宽度由全局列变量定义:普通最小单侧留白 16px,宽屏封顶 832px。
// 宽产物显示时以扣除固定产物栏后的区域居中;不足时由顶栏速览访问。
// 轮次导航只使用已有留白,不改变这条列的宽度与位置。
// 内容填满这条列,所以正文文字 / 输入框 / 遮罩天然等宽对齐——列宽只在这里
// 定义一次,改一次全齐,不会再出现"改了正文忘了遮罩 / 输入框"的零散问题。
export function ChatColumn({
  className,
  children,
  innerRef,
}: {
  className?: string;
  children?: ReactNode;
  innerRef?: Ref<HTMLDivElement>;
}) {
  return (
    <div
      ref={innerRef}
      className={cn(
        "pudding-chat-column mx-auto w-[calc(100%-var(--pudding-chat-column-inline-gap))] min-w-0 max-w-[var(--pudding-chat-column-max-width)]",
        className,
      )}
    >
      {children}
    </div>
  );
}
