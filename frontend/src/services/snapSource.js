// The transient, never-persisted part of a parsed .wplace file that snapping
// needs. Split out of captureSnap.js so FileUpload can import these two pure
// helpers without pulling the snap engine into the main bundle.

// Prefer keeping the File reference over the decoded dataUrl string: upload
// rows can hold many files, and a File handle costs ~nothing in JS memory
// while its dataUrl string would retain the whole base64 image per row. The
// snap step re-reads the file text when it actually runs (captureSnap.js).
export function snapSourceFromParsed(parsed, file = null) {
  const img = parsed?.image;
  if (!img || typeof img.dataUrl !== "string") return null;
  return {
    file: file ?? undefined,
    dataUrl: file ? null : img.dataUrl,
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
