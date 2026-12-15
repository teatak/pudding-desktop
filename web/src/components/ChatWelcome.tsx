import type { ComponentProps, ReactNode } from "react";
import { ChatColumn } from "@/components/ChatColumn";
import { Button } from "@/components/ui/button";
import { Skeleton } from "@/components/ui/skeleton";

export function ChatWelcome({ heading: Heading, title, loading, description, children }: {
  heading: "h1" | "h2";
  title: string;
  loading?: boolean;
  description?: ReactNode;
  children?: ReactNode;
}) {
  return (
    <div className="mb-10 min-h-0 flex-1 overflow-y-auto">
      <ChatColumn className="flex min-h-full flex-col justify-center py-6">
        <div className="text-center" aria-busy={loading}>
          {loading ? <Skeleton className="mx-auto h-8 w-72 max-w-full" /> : (
            <Heading className="break-words text-2xl font-medium tracking-tight">{title}</Heading>
          )}
          {description && <p className="mt-3 text-sm text-muted-foreground">{description}</p>}
        </div>
        {children}
      </ChatColumn>
    </div>
  );
}

export function ChatWelcomePrompt(props: ComponentProps<"button">) {
  return <Button type="button" variant="outline" size="sm"
    className="h-auto min-h-7 max-w-full rounded-full font-normal whitespace-normal text-muted-foreground shadow-none"
    {...props} />;
}
