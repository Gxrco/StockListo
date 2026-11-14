import type { ReactNode } from "react";
export function EmptyState({ title = "Sin datos", description, action }: {
    title?: string;
    description?: string;
    action?: ReactNode;
}) {
    return <div className="px-5 py-12 text-center"><p className="text-sm text-gray-500">{title}</p>{description && <p className="mt-2 text-xs text-gray-400">{description}</p>}{action && <div className="mt-3 text-sm text-[hsl(var(--primary))]">{action}</div>}</div>;
}
