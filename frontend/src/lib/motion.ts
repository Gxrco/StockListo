/**
 * Single entry point for GSAP. Import gsap/useGSAP from here, never from the packages,
 * so the plugin is registered once and every animation shares the same timing.
 *
 * GSAP drives what we sequence ourselves (page entrance, wizard steps, indicators, counters).
 * Radix surfaces (dialogs, drawers, menus) stay on CSS: Radix only waits for CSS animations
 * before unmounting. Animate transform/opacity, and always clear them when done: a leftover
 * transform on an ancestor breaks position: fixed and sticky.
 */
import gsap from "gsap";
import { useGSAP } from "@gsap/react";

gsap.registerPlugin(useGSAP);
gsap.defaults({ duration: 0.25, ease: "power2.out", overwrite: "auto" });

export { gsap, useGSAP };

/** False with reduced motion and where matchMedia is missing (jsdom): callers then skip the tween. */
export function motionAllowed(): boolean {
  return typeof window !== "undefined"
    && !!window.matchMedia?.("(prefers-reduced-motion: no-preference)")?.matches;
}
