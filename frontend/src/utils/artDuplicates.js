// Two arts are the same art when they cover exactly the same spot on the canvas.
const SPOT_FIELDS = ["tx", "ty", "px", "py", "width", "height"];
export const sameSpot = (a, b) => SPOT_FIELDS.every((field) => a[field] === b[field]);

// `name` if nobody has it yet, otherwise "name (2)", "name (3)", ... (names compare ignoring case)
export function uniqueName(name, taken) {
  const used = new Set([...taken].map((n) => n.toLowerCase()));
  if (!used.has(name.toLowerCase())) return name;
  for (let n = 2; ; n++) {
    const candidate = `${name} (${n})`;
    if (!used.has(candidate.toLowerCase())) return candidate;
  }
}

// Works out what adding `items` (each { name, ...spot }, in order) to `existing` arts would do.
// Returns one result per item: { duplicateOf: <name of the art or item it repeats> | null,
// finalName: <the name it would be added under> }. The first of several identical arts is the one
// that is kept; a later one, or one already on the board, is a duplicate. Different arts that
// share a name are kept, and the later ones get a number added.
export function planAdditions(existing, items) {
  const kept = [...existing];   // { name, spot... } of everything already placed, including earlier items
  const names = existing.map((art) => art.name);
  return items.map((item) => {
    const twin = kept.find((art) => sameSpot(art, item));
    if (twin) return { duplicateOf: twin.name, finalName: item.name };
    const finalName = uniqueName(item.name, names);
    names.push(finalName);
    kept.push({ ...item, name: finalName });
    return { duplicateOf: null, finalName };
  });
}
