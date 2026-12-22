import { useRef } from "react";
/**
 * Base modal wrapper using Radix Dialog.
 * Screen modal: a full-page surface that slides up from the bottom.
 */
import * as Dialog from "@radix-ui/react-dialog";
import { X } from "lucide-react";
import { cn } from "@/lib/utils";

export interface ModalProps {
  open: boolean;
  onClose: () => void;
  children: React.ReactNode;
  className?: string;
  onSubmit?: React.FormEventHandler<HTMLFormElement>;
}

export function Modal({ open, onClose, children, className, onSubmit }: ModalProps) {
  const returnFocus = useRef(document.activeElement);
  return (
    <Dialog.Root open={open} onOpenChange={(o) => !o && onClose()}>
      <Dialog.Portal>
        <Dialog.Overlay style={{ pointerEvents: open ? "auto" : "none" }} className="data-[state=closed]:pointer-events-none screen-modal-overlay motion-reduce:animate-none fixed inset-0 z-40 bg-slate-950/10" />
        <Dialog.Content
          onOpenAutoFocus={event => { if (event.target instanceof HTMLElement && !event.target.contains(document.activeElement)) returnFocus.current = document.activeElement; }}
          onEscapeKeyDown={event => {
            // Radix hears Escape before the combobox does: let an open list close first.
            const focused = document.activeElement;
            if (focused?.getAttribute("role") === "combobox" && focused.getAttribute("aria-expanded") === "true") event.preventDefault();
          }}
          onCloseAutoFocus={event => { event.preventDefault(); if (returnFocus.current instanceof HTMLElement) returnFocus.current.focus(); }}
          {...(!open ? { inert: "" } : {})}
          className={cn(
            "data-[state=closed]:pointer-events-none screen-modal motion-reduce:animate-none fixed inset-0 z-50",
            "bg-white shadow-[0_-24px_70px_rgba(15,23,42,0.18)]",
            "focus:outline-none",
            "flex flex-col overflow-hidden max-h-dvh",
            className,
          )}
        >
          <button
            type="button"
            onClick={onClose}
            className="absolute right-3 top-3 md:right-8 md:top-7 z-10 pointer-coarse:min-h-11 pointer-coarse:min-w-11 grid h-10 w-10 place-items-center rounded-btn border border-[hsl(var(--border))] bg-white text-gray-500 shadow-sm hover:text-gray-800 hover:bg-gray-50 transition-colors"
            aria-label="Cerrar"
          >
            <X size={16} />
          </button>
          {onSubmit ? <form onSubmit={onSubmit} className="flex min-h-0 flex-1 flex-col overflow-hidden">{children}</form> : children}
        </Dialog.Content>
      </Dialog.Portal>
    </Dialog.Root>
  );
}

export function ModalHeader({ children, className }: { children: React.ReactNode; className?: string }) {
  return (
    <div className={cn("shrink-0 border-b border-[hsl(var(--border))] bg-[hsl(var(--panel))] px-4 py-5 md:px-8 md:py-6", className)}>
      <div className="mx-auto w-full max-w-5xl pr-16">
        {children}
      </div>
    </div>
  );
}

export function ModalTitle({ children, className }: { children: React.ReactNode; className?: string }) {
  return <Dialog.Title className={cn("text-lg font-semibold", className)}>{children}</Dialog.Title>;
}

export function ModalDescription({ children, className }: { children: React.ReactNode; className?: string }) {
  return <Dialog.Description className={cn("mt-3 text-sm text-gray-500", className)}>{children}</Dialog.Description>;
}

export function ModalBody({ children, className }: { children: React.ReactNode; className?: string }) {
  return (
    <div className="min-h-0 flex-1 overflow-y-auto overflow-x-hidden px-4 py-5 md:px-8 md:py-10">
      <div data-modal-body className={cn("mx-auto w-full max-w-5xl", className)}>{children}</div>
    </div>
  );
}

export function ModalFooter({ children, className }: { children: React.ReactNode; className?: string }) {
  return (
    <div className={cn("shrink-0 border-t border-[hsl(var(--border))] bg-white px-4 pt-4 pb-[max(1rem,env(safe-area-inset-bottom))] md:px-8 md:pt-5 md:pb-[max(1.25rem,env(safe-area-inset-bottom))]", className)}>
      <div className="mx-auto flex w-full max-w-5xl flex-wrap items-center justify-end gap-3">
        {children}
      </div>
    </div>
  );
}
