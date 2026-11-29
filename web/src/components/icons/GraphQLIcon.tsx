import type { LucideProps } from "lucide-react";
import { cn } from "@/lib/utils";

export function GraphQLIcon({ className, strokeWidth = 1.75, ...props }: LucideProps) {
  return (
    <svg
      xmlns="http://www.w3.org/2000/svg"
      viewBox="0 0 24 24"
      fill="none"
      stroke="currentColor"
      strokeWidth={strokeWidth}
      strokeLinecap="round"
      strokeLinejoin="round"
      className={cn("lucide lucide-graphql", className)}
      aria-hidden="true"
      {...props}
    >
      <polygon points="12,4.5 18.5,8.3 18.5,15.8 12,19.5 5.5,15.8 5.5,8.3" />
      <circle cx="12" cy="4.5" r="1.3" fill="currentColor" stroke="none" />
      <circle cx="18.5" cy="8.3" r="1.3" fill="currentColor" stroke="none" />
      <circle cx="18.5" cy="15.8" r="1.3" fill="currentColor" stroke="none" />
      <circle cx="12" cy="19.5" r="1.3" fill="currentColor" stroke="none" />
      <circle cx="5.5" cy="15.8" r="1.3" fill="currentColor" stroke="none" />
      <circle cx="5.5" cy="8.3" r="1.3" fill="currentColor" stroke="none" />
    </svg>
  );
}
