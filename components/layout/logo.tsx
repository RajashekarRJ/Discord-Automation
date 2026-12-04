import Image from "next/image";
import { cn } from "@/lib/utils";

export function Logo({ size = 40, subtitle = true, wordmark = true, className }: { size?: number; subtitle?: boolean; wordmark?: boolean; className?: string }) {
  return (
    <div className={cn("flex min-w-0 items-center gap-2.5", className)}>
      <Image src="/orbitsentry-logo.png?v=transparent-red" alt={wordmark ? "" : "OrbitSentry"} width={size} height={size} priority className="shrink-0 object-contain" />
      {wordmark && <div className="min-w-0 leading-tight">
        <div className="truncate text-[16px] font-semibold tracking-[-0.01em] text-fg">OrbitSentry</div>
        {subtitle && <div className="truncate text-2xs text-subtle">Multi-Account Community Assistant</div>}
      </div>}
    </div>
  );
}
