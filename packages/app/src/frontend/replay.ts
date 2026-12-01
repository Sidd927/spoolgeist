/**
 * useReplay — steps through decisions that ALREADY exist, one at a time, so a
 * person can follow the order in which the engine made them. It never delays
 * or changes a result: callers render the final result and use `shown` only
 * to stage its display. Reduced-motion users see everything at once, and a
 * replay runs automatically only the first time a key is seen per session.
 */
import { useCallback, useEffect, useRef, useState } from "react";

const SEEN = "spoolgeist.replayed";

export function prefersReducedMotion() {
  return typeof window !== "undefined" && !!window.matchMedia?.("(prefers-reduced-motion: reduce)").matches;
}

function seen(key: string) {
  try { return (JSON.parse(sessionStorage.getItem(SEEN) ?? "[]") as string[]).includes(key); } catch { return false; }
}
function markSeen(key: string) {
  try {
    const s = new Set(JSON.parse(sessionStorage.getItem(SEEN) ?? "[]") as string[]);
    s.add(key);
    sessionStorage.setItem(SEEN, JSON.stringify([...s].slice(-100)));
  } catch { /* storage unavailable */ }
}

/** `ready` lets a caller hold the replay until, for example, its panel scrolls into view. */
export function useReplay(total: number, key: string, { msPerStep = 45, autoplay = true, ready = true } = {}) {
  const [shown, setShown] = useState(() => (autoplay && !seen(key) && !prefersReducedMotion() ? 0 : total));
  const timer = useRef<number | null>(null);

  const stop = () => { if (timer.current !== null) window.clearInterval(timer.current); timer.current = null; };
  const start = useCallback(() => {
    stop();
    if (prefersReducedMotion() || total === 0) { setShown(total); return; }
    setShown(0);
    timer.current = window.setInterval(() => {
      setShown((n) => {
        if (n + 1 >= total) { stop(); return total; }
        return n + 1;
      });
    }, msPerStep);
  }, [total, msPerStep]);

  useEffect(() => {
    if (autoplay && !seen(key) && !prefersReducedMotion()) {
      if (!ready) { setShown(0); return stop; }
      markSeen(key);
      start();
    } else setShown(total);
    return stop;
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [key, total, ready]);

  return { shown, replaying: shown < total, replay: start, skip: () => { stop(); setShown(total); } };
}

/** True once the element has been at least partly visible. */
export function useSeenOnce<T extends Element>(): [React.RefObject<T | null>, boolean] {
  const ref = useRef<T | null>(null);
  const [visible, setVisible] = useState(false);
  useEffect(() => {
    const el = ref.current;
    if (!el || visible) return;
    if (typeof IntersectionObserver === "undefined") { setVisible(true); return; }
    const io = new IntersectionObserver((es) => { if (es.some((e) => e.isIntersecting)) { setVisible(true); io.disconnect(); } }, { threshold: 0.35 });
    io.observe(el);
    return () => io.disconnect();
  }, [visible]);
  return [ref, visible];
}
