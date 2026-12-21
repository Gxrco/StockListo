import { Plus, ArrowUpFromLine } from "lucide-react";
import { useNavigate } from "react-router-dom";
import { useAuthStore } from "@/stores/authStore";
import { greeting } from "@/lib/formatters";

interface Props {
  title: string;
}

export function TopHeroCard({ title }: Props) {
  const navigate = useNavigate();
  const name = useAuthStore(state => state.user?.nombre);
  const canWrite = useAuthStore(state => state.user?.rol === "ADMIN" || state.user?.rol === "OPERATOR");

  return (
    <div className="brand-panel-pattern relative overflow-hidden text-white rounded-card px-6 py-5 flex flex-wrap items-center justify-between gap-4">
      <div className="absolute inset-0 opacity-25">
        <div className="absolute -right-10 -top-8 h-28 w-28 rounded-[1.7rem] border border-white/25" />
        <div className="absolute right-16 top-9 h-16 w-28 rounded-[1.3rem] border border-white/20" />
        <div className="absolute right-48 bottom-[-1.5rem] h-20 w-32 rounded-[1.5rem] border border-white/15" />
      </div>
      <div className="relative min-w-0">
        <h1 className="text-2xl font-medium">{title}</h1>
        {name && <p className="mt-1 break-words text-sm text-white/90">{greeting()}, {name}</p>}
      </div>
      {canWrite && <div className="relative flex gap-2 shrink-0">
        <button
          onClick={() => navigate("/ingreso")}
          className="active:scale-[0.98] pointer-coarse:min-h-11 flex items-center gap-2 bg-[hsl(var(--accent))] hover:bg-[hsl(var(--accent)/0.9)] text-[hsl(var(--accent-foreground))] text-sm font-medium px-4 py-2 rounded-btn transition-colors"
        >
          <Plus size={16} />
          Ingreso
        </button>
        <button
          onClick={() => navigate("/despacho")}
          className="active:scale-[0.98] pointer-coarse:min-h-11 flex items-center gap-2 bg-white/14 hover:bg-white/22 text-white text-sm font-medium px-4 py-2 rounded-btn transition-colors border border-white/20"
        >
          <ArrowUpFromLine size={16} />
          Despacho
        </button>
      </div>}
    </div>
  );
}
