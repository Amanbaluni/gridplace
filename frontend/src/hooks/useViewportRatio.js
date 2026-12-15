import { useEffect, useState } from "react";
import { DEFAULT_BOARD_RATIO } from "../board/model/layout/trees.js";

const RESIZE_DELAY_MS = 150;

// The window's width / height. A hidden or zero-size window reports 0, which would divide every
// layout number by zero, so it keeps the last good shape instead.
const readViewportRatio = () => {
  const w = window.innerWidth, h = window.innerHeight;
  return w > 0 && h > 0 ? w / h : DEFAULT_BOARD_RATIO;
};

// The browser window's width / height. Updates shortly after the window stops resizing.
export function useViewportRatio() {
  const [ratio, setRatio] = useState(readViewportRatio);

  useEffect(() => {
    let timer;
    const onResize = () => {
      clearTimeout(timer);
      timer = setTimeout(() => setRatio(readViewportRatio()), RESIZE_DELAY_MS);
    };
    window.addEventListener("resize", onResize);
    return () => {
      clearTimeout(timer);
      window.removeEventListener("resize", onResize);
    };
  }, []);

  return ratio;
}
