import { useRef } from "react";
import * as Dialog from "@radix-ui/react-dialog";
import { X } from "lucide-react";
import { ModalTitle, ModalDescription, ModalFooter } from "./Modal";
import { Button } from "./Button";

export interface SidePanelProps {
  open: boolean;
  onClose: () => void;
  title: string;
  description: string;
  children: React.ReactNode;
  footer?: React.ReactNode;
  onSubmit?: React.FormEventHandler<HTMLFormElement>;
}

export function SidePanel({ open, onClose, title, description, children, footer, onSubmit }: SidePanelProps) {
  const returnFocus = useRef(document.activeElement);
  const content = <>
    <header className="shrink-0 border-b border-[hsl(var(--border))] bg-[hsl(var(--panel))] p-5 pr-16">
      <ModalTitle>{title}</ModalTitle>
      <ModalDescription>{description}</ModalDescription>
    </header>
    <div className="min-h-0 flex-1 overflow-y-auto p-5">{children}</div>
    {footer && <ModalFooter className="px-5 md:px-5">{footer}</ModalFooter>}
  </>;
  return <Dialog.Root open={open} onOpenChange={value => { if (!value) onClose(); }}>
    <Dialog.Portal>
      <Dialog.Overlay style={{ pointerEvents: open ? "auto" : "none" }} className="data-[state=closed]:pointer-events-none fixed inset-0 z-40 bg-black/30 duration-200 data-[state=open]:animate-in data-[state=open]:fade-in-0 data-[state=closed]:animate-out data-[state=closed]:fade-out-0 motion-reduce:animate-none" />
      <Dialog.Content
          onOpenAutoFocus={event => { if (event.target instanceof HTMLElement && !event.target.contains(document.activeElement)) returnFocus.current = document.activeElement; }}
          {...(!open ? { inert: "" } : {})}
          onCloseAutoFocus={event => { event.preventDefault(); if (returnFocus.current instanceof HTMLElement) returnFocus.current.focus(); }} className="data-[state=closed]:pointer-events-none ease-screen-modal data-[state=open]:duration-[280ms] data-[state=closed]:duration-200 fixed right-0 top-0 bottom-0 z-50 flex w-full sm:max-w-md max-h-dvh flex-col overflow-hidden bg-white shadow-2xl data-[state=open]:animate-in data-[state=closed]:animate-out data-[state=open]:slide-in-from-right data-[state=closed]:slide-out-to-right motion-reduce:animate-none focus:outline-none">
        <Dialog.Close asChild><Button variant="ghost" aria-label="Cerrar" className="absolute right-3 top-3 h-11 w-11 p-0"><X size={18} aria-hidden="true" /></Button></Dialog.Close>
        {onSubmit ? <form onSubmit={onSubmit} className="flex min-h-0 flex-1 flex-col overflow-hidden">{content}</form> : content}
      </Dialog.Content>
    </Dialog.Portal>
  </Dialog.Root>;
}
