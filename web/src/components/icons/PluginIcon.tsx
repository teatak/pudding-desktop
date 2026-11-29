import type { LucideProps } from "lucide-react";
import { cn } from "@/lib/utils";

export type PluginIconProps = LucideProps;

export function PluginIcon({ className, ...props }: PluginIconProps) {
  return (
    <svg
      xmlns="http://www.w3.org/2000/svg"
      viewBox="0 0 24 24"
      fill="none"
      stroke="currentColor"
      strokeWidth="2"
      strokeLinecap="round"
      strokeLinejoin="round"
      className={cn("lucide lucide-plugin", className)}
      aria-hidden="true"
      {...props}
    >
      <path d="M15.1 15.1C18.1 18.1 22 16 22 12a10 10 0 1 0-4 8" />
      <path d="m8.4 13.4 2.1 2.1a3.54 3-45 0 0 5-5L13.4 8.4ZM9.4 12.4l-1.5-1.5M12.4 9.4l-1.5-1.5" />
    </svg>
  );
}
