import { useEffect, useState } from "react";

const QUERY = "(prefers-reduced-motion: reduce)";

const read = () => typeof matchMedia === "function" && matchMedia(QUERY).matches;

// The user's motion preference, live. The board still gets you where you are going; it just arrives
// instead of gliding there, and rearranging arts does not animate. Everything else (pan, zoom toward
// the pointer, dragging an art under your finger) is direct manipulation and stays exactly as it is:
// turning those off would make the board feel broken rather than calm.
export function useReducedMotion() {
  const [reduced, setReduced] = useState(read);

  useEffect(() => {
    if (typeof matchMedia !== "function") return undefined;
    const query = matchMedia(QUERY);
    const onChange = () => setReduced(query.matches);
    query.addEventListener?.("change", onChange);
    return () => query.removeEventListener?.("change", onChange);
  }, []);

  return reduced;
}
