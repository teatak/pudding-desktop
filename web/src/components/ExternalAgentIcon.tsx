import { useState } from "react";

import { BrandIcon } from "@/components/BrandIcons";
import { cn } from "@/lib/utils";

export function ExternalAgentIcon({ pngBase64, className }: { pngBase64?: string; className?: string }) {
  const [failedIcon, setFailedIcon] = useState<string>();
  if (!pngBase64 || pngBase64 === failedIcon) {
    return <BrandIcon name="mcp" size="xs" className={cn("size-[18px] shrink-0", className)} />;
  }
  return <img src={`data:image/png;base64,${pngBase64}`} alt="" className={cn("size-[18px] shrink-0 rounded object-contain", className)}
    onError={() => setFailedIcon(pngBase64)} />;
}
