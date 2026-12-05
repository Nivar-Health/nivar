"use client";

import { useEffect, useRef } from "react";

/** Only where a real pointer can hover, on a desktop-wide screen (hero.css matches the same query). */
const QUERY = "(hover: hover) and (pointer: fine) and (min-width: 64rem)";

/**
 * Desktop hero background that answers the pointer: a soft aqua glow and a faint dot grid follow the
 * cursor with a slight lag, and fade out when it leaves. Purely decorative. Listens on the hero section
 * (its parent). Reduced motion and the visitor's pause hide it in CSS (hero.css), so nothing paints there.
 */
export function HeroSpotlight() {
  const ref = useRef<HTMLDivElement>(null);

  useEffect(() => {
    const el = ref.current;
    const host = el?.parentElement;
    if (!el || !host) return;
    const mq = window.matchMedia(QUERY);

    let raf = 0;
    let x = 0;
    let y = 0;
    let tx = 0;
    let ty = 0;
    let primed = false;

    const tick = () => {
      // Ease towards the pointer; stop once close enough so an idle hero costs nothing.
      x += (tx - x) * 0.14;
      y += (ty - y) * 0.14;
      el.style.setProperty("--mx", `${x.toFixed(1)}px`);
      el.style.setProperty("--my", `${y.toFixed(1)}px`);
      raf = Math.abs(tx - x) + Math.abs(ty - y) > 0.5 ? requestAnimationFrame(tick) : 0;
    };

    const onMove = (e: PointerEvent) => {
      if (e.pointerType !== "mouse" || !mq.matches) return;
      const r = host.getBoundingClientRect();
      tx = e.clientX - r.left;
      ty = e.clientY - r.top;
      if (!primed) {
        // First move: start at the pointer instead of gliding in from the corner.
        x = tx;
        y = ty;
        primed = true;
      }
      el.dataset.on = "";
      if (!raf) raf = requestAnimationFrame(tick);
    };
    const onLeave = () => {
      delete el.dataset.on;
      primed = false;
    };

    host.addEventListener("pointermove", onMove, { passive: true });
    host.addEventListener("pointerleave", onLeave);
    return () => {
      host.removeEventListener("pointermove", onMove);
      host.removeEventListener("pointerleave", onLeave);
      cancelAnimationFrame(raf);
    };
  }, []);

  return <div ref={ref} aria-hidden className="nv-hero-spot" />;
}
