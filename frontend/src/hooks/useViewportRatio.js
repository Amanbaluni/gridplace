import { useEffect, useState } from "react";

const RESIZE_DELAY_MS = 150;

const readViewportRatio = () => window.innerWidth / (window.innerHeight || 1);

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