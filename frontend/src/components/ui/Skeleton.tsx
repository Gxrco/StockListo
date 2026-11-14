import { cn } from "@/lib/utils";
export function Skeleton({ className }: {
    className?: string;
}) {
    return <div aria-hidden="true" className={cn("h-4 rounded bg-gray-100 animate-pulse motion-reduce:animate-none", className)}/>;
}
