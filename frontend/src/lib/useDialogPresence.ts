import { useEffect, useState } from "react";

/** Longer than the slowest dialog exit animation (.screen-modal, 320 ms). */
export const DIALOG_EXIT_MS = 350;

/**
 * Keeps the last value of a nullable selection mounted while its dialog animates out.
 * `{value && <Dialog open />}` removes the dialog at once, so its exit never plays; instead:
 *
 *   const lot = useDialogPresence(selectedLot);
 *   {lot.item && <LotDialog key={lot.key} open={lot.open} lot={lot.item} />}
 *
 * `key` changes every time a closed dialog opens or the selection's identity changes, so a
 * reopened dialog never shows the previous one's form state. Pass `identity` when the value is
 * edited in place while the dialog is open.
 */
export function useDialogPresence<T>(value: T | null | undefined | false, identity: (value: T) => unknown = value => value) {
  const open = value !== null && value !== undefined && value !== false;
  const [retained, setRetained] = useState<{ item: T | null; open: boolean; key: number }>(
    { item: open ? value : null, open, key: 0 });

  let current = retained;
  if (open && (!retained.open || !Object.is(retained.item, value))) {
    const same = retained.open && retained.item !== null && Object.is(identity(retained.item), identity(value));
    current = { item: value, open: true, key: same ? retained.key : retained.key + 1 };
    setRetained(current);
  } else if (!open && retained.open) {
    current = { ...retained, open: false };
    setRetained(current);
  }

  useEffect(() => {
    if (open) return;
    const timer = window.setTimeout(() => setRetained(state => state.open || state.item === null ? state : { ...state, item: null }), DIALOG_EXIT_MS);
    return () => window.clearTimeout(timer);
  }, [open]);

  return current;
}
