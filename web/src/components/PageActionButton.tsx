import type { ComponentProps } from "react";

import { Button } from "@/components/ui/button";
import { cn } from "@/lib/utils";

// 页面与资源卡片操作复用官方 Button，统一 36px 高、8px 圆角。
export function PageActionButton({ className, ...props }: Omit<ComponentProps<typeof Button>, "size">) {
  return <Button className={cn("rounded-lg px-4", className)} size="lg" {...props} />;
}
