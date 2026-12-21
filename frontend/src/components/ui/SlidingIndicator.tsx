import { useEffect, useRef } from "react";
import { gsap, motionAllowed, useGSAP } from "@/lib/motion";
import { cn } from "@/lib/utils";

export interface SlidingIndicatorProps {
  /** Selected value; the indicator glides whenever it changes. */
  value: unknown;
  /** Finds the selected element inside the indicator's parent. */
  selector: string;
  /** "underline" sits on the bottom edge of the selected element; "fill" covers it. */
  variant?: "fill" | "underline";
  className?: string;
}

/**
 * Highlight that glides between options. Render it as a direct child of a `relative` container;
 * options must be `relative z-10` so their text stays above it.
 */
export function SlidingIndicator({ value, selector, variant = "fill", className }: SlidingIndicatorProps) {
  const ref = useRef<HTMLSpanElement>(null);
  const placed = useRef(false);

  const place = (animate: boolean) => {
    const node = ref.current;
    const target = node?.parentElement?.querySelector<HTMLElement>(selector);
    if (!node) return;
    if (!target || !target.offsetWidth) { gsap.set(node, { autoAlpha: 0 }); placed.current = false; return; }
    const height = variant === "underline" ? 2 : target.offsetHeight;
    const box = { x: target.offsetLeft, y: target.offsetTop + target.offsetHeight - height, width: target.offsetWidth, height, autoAlpha: 1 };
    if (animate && placed.current && motionAllowed()) gsap.to(node, { ...box, duration: 0.28, ease: "power3.out" });
    else { gsap.killTweensOf(node); gsap.set(node, box); }
    placed.current = true;
  };
  const placeRef = useRef(place);
  placeRef.current = place;

  useGSAP(() => { placeRef.current(true); }, { dependencies: [value, selector, variant] });

  // Follow size changes (fonts, counts in the labels, breakpoints) without animating.
  useEffect(() => {
    const parent = ref.current?.parentElement;
    if (!parent || typeof ResizeObserver === "undefined") return;
    let first = true;
    const observer = new ResizeObserver(() => { if (first) { first = false; return; } placeRef.current(false); });
    observer.observe(parent);
    for (const option of parent.children) if (option !== ref.current) observer.observe(option);
    return () => observer.disconnect();
  }, []);

  return <span ref={ref} aria-hidden="true" data-sliding-indicator className={cn("pointer-events-none invisible absolute left-0 top-0 z-0", className)} />;
}
