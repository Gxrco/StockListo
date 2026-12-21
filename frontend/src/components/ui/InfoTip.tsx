import * as Popover from "@radix-ui/react-popover";
import { Info } from "lucide-react";
import { useRef, useState, type ReactNode } from "react";

export function InfoTip({ children, "aria-label": label = "Más información" }: { children: ReactNode; "aria-label"?: string }) {
  const [open, setOpen] = useState(false);
  const trigger = useRef<HTMLButtonElement>(null);
  const restoringFocus = useRef(false);
  const returnFocus = useRef(false);
  return <Popover.Root open={open} onOpenChange={setOpen}>
    <Popover.Trigger asChild><button ref={trigger} type="button" aria-label={label}
      className="inline-flex h-6 w-6 shrink-0 items-center justify-center rounded-full text-gray-600 hover:bg-gray-100 pointer-coarse:min-h-11 pointer-coarse:min-w-11"
      onFocus={() => { if (!restoringFocus.current) setOpen(true); }} onClick={event => { event.preventDefault(); setOpen(true); }}><Info size={16} aria-hidden="true" /></button></Popover.Trigger>
    <Popover.Portal><Popover.Content aria-label={label} sideOffset={6} collisionPadding={8}
      className="origin-[var(--radix-popover-content-transform-origin)] data-[state=open]:animate-in data-[state=open]:fade-in-0 data-[state=open]:zoom-in-95 data-[state=open]:duration-150 data-[state=closed]:animate-out data-[state=closed]:fade-out-0 data-[state=closed]:zoom-out-95 data-[state=closed]:duration-100 motion-reduce:animate-none z-[60] w-64 max-w-[calc(100vw-1rem)] rounded-btn border bg-white p-3 text-sm text-gray-700 shadow-lg"
      onEscapeKeyDown={() => { returnFocus.current = true; }}
      onOpenAutoFocus={event => event.preventDefault()} onCloseAutoFocus={event => {
        event.preventDefault();
        if (returnFocus.current) {
          restoringFocus.current = true; trigger.current?.focus(); restoringFocus.current = false; returnFocus.current = false;
        }
      }}>{children}</Popover.Content></Popover.Portal>
  </Popover.Root>;
}
