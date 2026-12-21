import { useId, useRef, type ReactNode } from "react";
import * as Dialog from "@radix-ui/react-dialog";
import { Button } from "./Button";

export interface ConfirmDialogProps {
  open: boolean;
  onClose: () => void;
  onConfirm: () => void;
  title: string;
  description: string;
  confirmLabel?: string;
  cancelLabel?: string;
  hideCancel?: boolean;
  destructive?: boolean;
  loading?: boolean;
  children?: ReactNode;
}

export function ConfirmDialog({ open, onClose, onConfirm, title, description, confirmLabel = "Confirmar", cancelLabel = "Cancelar", hideCancel = false, destructive = false, loading = false, children }: ConfirmDialogProps) {
  const returnFocus = useRef(document.activeElement);
  const cancelId = useId();
  const confirmId = useId();
  return <Dialog.Root open={open} onOpenChange={value => { if (!value && !loading) onClose(); }}>
    <Dialog.Portal>
      <Dialog.Overlay style={{ pointerEvents: open ? "auto" : "none" }} className="data-[state=closed]:pointer-events-none fixed inset-0 z-50 bg-black/40 duration-[180ms] data-[state=open]:animate-in data-[state=open]:fade-in-0 data-[state=closed]:animate-out data-[state=closed]:fade-out-0 motion-reduce:animate-none" />
      <Dialog.Content
          {...(!open ? { inert: "" } : {})}
          onCloseAutoFocus={event => { event.preventDefault(); if (returnFocus.current instanceof HTMLElement) returnFocus.current.focus(); }} onOpenAutoFocus={event => { if (event.target instanceof HTMLElement && !event.target.contains(document.activeElement)) returnFocus.current = document.activeElement; event.preventDefault(); document.getElementById(hideCancel ? confirmId : cancelId)?.focus(); }} className="data-[state=closed]:pointer-events-none duration-[180ms] data-[state=open]:zoom-in-95 data-[state=closed]:zoom-out-95 fixed left-1/2 top-1/2 z-50 max-h-[calc(100dvh-2rem)] w-[calc(100%-2rem)] max-w-md -translate-x-1/2 -translate-y-1/2 overflow-y-auto rounded-card bg-white p-6 shadow-xl data-[state=open]:animate-in data-[state=open]:fade-in-0 data-[state=closed]:animate-out data-[state=closed]:fade-out-0 motion-reduce:animate-none">
        <Dialog.Title className="text-lg font-semibold">{title}</Dialog.Title>
        <Dialog.Description className="mt-3 text-sm text-gray-600">{description}</Dialog.Description>
        {children}
        <div className="mt-6 flex flex-wrap justify-end gap-3">
          {!hideCancel && <Button id={cancelId} variant="outline" disabled={loading} onClick={onClose}>{cancelLabel}</Button>}
          <Button id={confirmId} variant={destructive ? "destructive" : "primary"} loading={loading} onClick={onConfirm}>{confirmLabel}</Button>
        </div>
      </Dialog.Content>
    </Dialog.Portal>
  </Dialog.Root>;
}
