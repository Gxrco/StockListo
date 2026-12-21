import { useRef } from "react";
import { gsap, motionAllowed, useGSAP } from "@/lib/motion";

export function AnimatedNumber({ value }: { value: number }) {
  const digits = useRef<HTMLSpanElement>(null);
  const counter = useRef({ value: 0 });
  const animate = motionAllowed();
  useGSAP(() => {
    if (!animate || !digits.current) { counter.current.value = value; return; }
    const node = digits.current;
    node.textContent = String(counter.current.value);
    const tween = gsap.to(counter.current, {
      value, duration: 0.6, snap: { value: 1 },
      onUpdate: () => { node.textContent = String(counter.current.value); },
    });
    return () => { tween.kill(); };
  }, { scope: digits, dependencies: [value, animate] });
  if (!animate) return <>{value}</>;
  return <><span className="sr-only">{value}</span><span ref={digits} aria-hidden="true" /></>;
}
