// An invisible SVG filter, used by the overlay canvases through `filter: url(#changed-pixels)`
// in arttile.css. It paints every pixel that is not black a bright red, and every black pixel
// fully transparent: the colour is a constant (red 1, green and blue 0.16), and alpha is
// 1000 x (R + G + B), which is 1 for any colour that is not black.
// "sRGB" keeps the colour values as they are, so even the faintest difference shows up.
export default function ChangedPixelsFilter() {
  return (
    <svg width="0" height="0" style={{ position: "absolute" }} aria-hidden="true" focusable="false">
      <filter id="changed-pixels" colorInterpolationFilters="sRGB">
        <feColorMatrix
          type="matrix"
          values="0 0 0 0 1
                  0 0 0 0 0.16
                  0 0 0 0 0.16
                  1000 1000 1000 0 0"
        />
      </filter>
    </svg>
  );
}