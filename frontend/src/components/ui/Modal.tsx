/**
 * Base modal wrapper using Radix Dialog.
 * Screen modal: a full-page surface that slides up from the bottom.
 */
import * as Dialog from "@radix-ui/react-dialog";
import { X } from "lucide-react";
import { cn } from "@/lib/utils";

interface ModalProps {
  open: boolean;
  onClose: () => void;
  children: React.ReactNode;
  className?: string;
}

export function Modal({ open, onClose, children, className }: ModalProps) {
  return (
    <Dialog.Root open={open} onOpenChange={(o) => !o && onClose()}>
      <Dialog.Portal>
        <Dialog.Overlay className="screen-modal-overlay fixed inset-0 z-40 bg-slate-950/10" />
        <Dialog.Content
          className={cn(
            "screen-modal fixed inset-0 z-50",
            "bg-white shadow-[0_-24px_70px_rgba(15,23,42,0.18)]",
            "focus:outline-none",
            "flex flex-col overflow-hidden max-h-dvh",
            className,
          )}
        >
          <button
            onClick={onClose}
            className="absolute right-3 top-3 md:right-8 md:top-7 z-10 grid h-10 w-10 place-items-center rounded-btn border border-[hsl(var(--border))] bg-white text-gray-500 shadow-sm hover:text-gray-800 hover:bg-gray-50 transition-colors"
            aria-label="Cerrar"
          >
            <X size={16} />
          </button>
          {children}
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

export function ModalBody({ children, className }: { children: React.ReactNode; className?: string }) {
  return (
    <div className="min-h-0 flex-1 overflow-y-auto px-4 py-5 md:px-8 md:py-10">
      <div className={cn("mx-auto w-full max-w-5xl", className)}>{children}</div>
    </div>
  );
}

export function ModalFooter({ children, className }: { children: React.ReactNode; className?: string }) {
  return (
    <div className={cn("shrink-0 border-t border-[hsl(var(--border))] bg-white px-4 py-4 md:px-8 md:py-5", className)}>
      <div className="mx-auto flex w-full max-w-5xl flex-wrap items-center justify-end gap-3">
        {children}
      </div>
    </div>
  );
}
