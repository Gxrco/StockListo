import { useRef } from "react";
import { gsap, motionAllowed, useGSAP } from "@/lib/motion";

export function useBump(value: number) {
  const ref = useRef<HTMLSpanElement>(null);
  const previous = useRef(value);
  useGSAP(() => {
    const increased = value > previous.current;
    previous.current = value;
    if (!increased || !ref.current || !motionAllowed()) return;
    gsap.timeline().fromTo(ref.current, { scale: 1 }, { scale: 1.25, duration: 0.15 })
      .to(ref.current, { scale: 1, duration: 0.15, clearProps: "all" });
  }, { scope: ref, dependencies: [value], revertOnUpdate: true });
  return ref;
}
