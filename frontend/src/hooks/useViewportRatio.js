import { useEffect, useState } from "react";
import { DEFAULT_BOARD_RATIO } from "../board/model/layout/trees.js";

const RESIZE_DELAY_MS = 150;

// The board area's width / height (its container when a ref is given, else the window's).
// A hidden or zero-size area reports 0, which would divide every layout number by zero, so
// it keeps the last good shape instead.
function readRatio(ref) {
  const el = ref?.current;
  const w = el ? el.clientWidth : window.innerWidth;
  const h = el ? el.clientHeight : window.innerHeight;
  return w > 0 && h > 0 ? w / h : DEFAULT_BOARD_RATIO;
}

// The board area's aspect ratio. Updates shortly after the area stops resizing.
// Pass the board container's ref so docked chrome (sidebar/inspector) is excluded.
export function useViewportRatio(ref) {
  const [ratio, setRatio] = useState(() => (window.innerWidth > 0 && window.innerHeight > 0 ? window.innerWidth / window.innerHeight : DEFAULT_BOARD_RATIO));

  useEffect(() => {
    let timer;
    const update = () => { clearTimeout(timer); timer = setTimeout(() => setRatio(readRatio(ref)), RESIZE_DELAY_MS); };
    const el = ref?.current;
    let observer = null;
    if (el && "ResizeObserver" in window) {
      observer = new ResizeObserver(update);
      observer.observe(el);
    }
    window.addEventListener("resize", update);
    return () => {
      observer?.disconnect();
      window.removeEventListener("resize", update);
      clearTimeout(timer);
    };
  }, [ref]);

  return ratio;
}
