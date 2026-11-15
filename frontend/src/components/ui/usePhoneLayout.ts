import { useSyncExternalStore } from "react";

const query = "(width < 48rem)";
const subscribe = (onChange: () => void) => {
  const media = window.matchMedia?.(query);
  media?.addEventListener("change", onChange);
  return () => media?.removeEventListener("change", onChange);
};

// Keep one interactive representation mounted, including when resizing across md.
export function usePhoneLayout() {
  return useSyncExternalStore(subscribe, () => window.matchMedia?.(query).matches ?? false, () => false);
}
