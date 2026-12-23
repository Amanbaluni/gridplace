// Shared number formatting (was duplicated per-component).
export function fmtInt(n) {
  return (n ?? 0).toLocaleString();
}
