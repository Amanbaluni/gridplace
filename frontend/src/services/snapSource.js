// The transient, never-persisted part of a parsed .wplace file that snapping
// needs. Split out of captureSnap.js so FileUpload can import these two pure
// helpers without pulling the snap engine into the main bundle.

export function snapSourceFromParsed(parsed) {
  const img = parsed?.image;
  if (!img || typeof img.dataUrl !== "string") return null;
  return {
    dataUrl: img.dataUrl,
    imageWidth: img.width,
    imageHeight: img.height,
    settings: {
      colorMetric: parsed.colorMetric,
      dithering: parsed.dithering,
      useLegacyColors: parsed.useLegacyColors,
      colorPaletteMode: parsed.colorPaletteMode,
      tagColorIdxs: parsed.tagColorIdxs,
      templateColorIdxs: parsed.templateColorIdxs,
    },
  };
}

export function snapSourceFromText(text) {
  try {
    return snapSourceFromParsed(JSON.parse(text));
  } catch {
    return null;
  }
}
