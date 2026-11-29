import type { ComponentProps } from "react";

import { Input } from "@/components/ui/input";
import { SelectTrigger } from "@/components/ui/select";
import { Textarea } from "@/components/ui/textarea";
import { cn } from "@/lib/utils";

const controlClassName = "rounded-lg bg-background text-sm shadow-none";

export function SectionInput({ className, ...props }: ComponentProps<typeof Input>) {
  return <Input className={cn(controlClassName, "h-9 px-3", className)} {...props} />;
}

export function SectionTextarea({ className, ...props }: ComponentProps<typeof Textarea>) {
  return <Textarea className={cn(controlClassName, "min-h-24 px-3 py-2 leading-6", className)} {...props} />;
}

export function SectionSelectTrigger({ className, ...props }: ComponentProps<typeof SelectTrigger>) {
  return <SelectTrigger className={cn(controlClassName, "w-full px-3 data-[size=default]:h-9", className)} {...props} />;
}
