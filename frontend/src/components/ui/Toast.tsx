/**
 * Minimal toast system using React state + portal.
 * Usage: import { toast } from "@/components/ui/Toast" and call toast.success("...").
 */
import { useState, useCallback, useEffect, useRef } from "react";
import { CheckCircle, XCircle, Info, X } from "lucide-react";

type ToastType = "success" | "error" | "info";

interface ToastItem {
  id: number;
  type: ToastType;
  message: string;
}

let _add: (type: ToastType, message: string) => void = () => {};

export function ToastProvider({ children }: { children: React.ReactNode }) {
  const [items, setItems] = useState<ToastItem[]>([]);
  const counter = useRef(0);

  const add = useCallback((type: ToastType, message: string) => {
    const id = ++counter.current;
    setItems((prev) => [...prev, { id, type, message }].slice(-3));
  }, []);

  const remove = useCallback((id: number) => {
    setItems((prev) => prev.filter((item) => item.id !== id));
  }, []);

  _add = add;

  return (
    <>
      {children}
      <div aria-live="polite" aria-relevant="additions text" className="toast-stack fixed bottom-[calc(1rem+env(safe-area-inset-bottom))] right-[max(1rem,env(safe-area-inset-right))] z-[60] flex flex-col gap-2 max-w-sm w-[calc(100%-2rem)]">
        {items.map((item) => <Toast key={item.id} item={item} onRemove={remove} />)}
      </div>
    </>
  );
}

function Toast({ item, onRemove }: { item: ToastItem; onRemove: (id: number) => void }) {
  const [phase, setPhase] = useState<"entering" | "visible" | "leaving">("entering");

  useEffect(() => {
    // Timers also finish each phase when reduced motion or CSS disables animations.
    const timer = setTimeout(() => {
      if (phase === "entering") setPhase("visible");
      else if (phase === "visible") setPhase("leaving");
      else onRemove(item.id);
    }, phase === "visible" ? 4000 : 200);
    return () => clearTimeout(timer);
  }, [phase, item.id, onRemove]);

  const Icon = item.type === "success" ? CheckCircle : item.type === "error" ? XCircle : Info;

  return (
    <div
      data-state={phase}
      className={`flex items-start gap-3 px-4 py-3 rounded-btn shadow-lg text-sm duration-200 fill-mode-both motion-reduce:animate-none ${
        phase === "entering" ? "animate-in fade-in-0 slide-in-from-right-4" :
        phase === "leaving" ? "animate-out fade-out-0 slide-out-to-right-4" : ""
      } ${
        item.type === "success"
          ? "bg-green-50 border border-green-200 text-green-800"
          : item.type === "error"
          ? "bg-red-50 border border-red-200 text-red-800"
          : "bg-blue-50 border border-blue-200 text-blue-800"
      }`}
    >
      <Icon size={16} className="shrink-0 mt-0.5" />
      <span className="flex-1">{item.message}</span>
      <button
        onClick={() => setPhase("leaving")}
        aria-label="Cerrar notificación"
        type="button"
        className="grid place-items-center pointer-coarse:min-h-11 pointer-coarse:min-w-11 shrink-0 opacity-60 hover:opacity-100"
      >
        <X size={14} />
      </button>
    </div>
  );
}

export const toast = {
  success: (message: string) => _add("success", message),
  error: (message: string) => _add("error", message),
  info: (message: string) => _add("info", message),
};
