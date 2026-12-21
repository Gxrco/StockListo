import * as Popover from "@radix-ui/react-popover";
import { useEffect, useId, useRef, useState } from "react";
import { formatDate, formatDateTime } from "@/lib/formatters";

export function DateCell({ iso, full = false }: { iso: string; full?: boolean }) {
  const [open, setOpen] = useState(false);
  const tooltipId = useId();
  const time = useRef<HTMLTimeElement>(null);
  const closeTimer = useRef<ReturnType<typeof setTimeout>>();
  const keepOpen = () => { clearTimeout(closeTimer.current); setOpen(true); };
  const close = () => {
    clearTimeout(closeTimer.current);
    closeTimer.current = setTimeout(() => { if (document.activeElement !== time.current) setOpen(false); }, 150);
  };
  useEffect(() => () => clearTimeout(closeTimer.current), []);
  const detail = formatDateTime(iso);
  if (full) return <time dateTime={iso} title={detail}>{detail}</time>;
  return <Popover.Root open={open} onOpenChange={setOpen}>
    <Popover.Anchor asChild><time ref={time} dateTime={iso} title={detail} tabIndex={0} aria-describedby={open ? tooltipId : undefined}
      onMouseEnter={keepOpen} onMouseLeave={close}
      onFocus={keepOpen} onBlur={() => setOpen(false)}>{formatDate(iso)}</time></Popover.Anchor>
    <Popover.Portal><Popover.Content id={tooltipId} role="tooltip" side="top" sideOffset={6} collisionPadding={8}
      onOpenAutoFocus={event => event.preventDefault()} onCloseAutoFocus={event => event.preventDefault()}
      onMouseEnter={keepOpen} onMouseLeave={close}
      className="origin-[var(--radix-popover-content-transform-origin)] data-[state=open]:animate-in data-[state=open]:fade-in-0 data-[state=open]:zoom-in-95 data-[state=open]:duration-150 data-[state=closed]:animate-out data-[state=closed]:fade-out-0 data-[state=closed]:zoom-out-95 data-[state=closed]:duration-100 motion-reduce:animate-none z-[60] max-w-[calc(100vw-1rem)] rounded-btn bg-[hsl(var(--ink))] px-3 py-2 text-xs text-white shadow-lg">{detail}</Popover.Content></Popover.Portal>
  </Popover.Root>;
}
