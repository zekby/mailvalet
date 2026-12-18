// Lists in sentences.

/** Joins a few names for a sentence: "a, b and 3 more". */
export function few(names: readonly string[], shown = 3): string {
  if (names.length <= shown) return names.length > 1 ? `${names.slice(0, -1).join(", ")} and ${names.at(-1)}` : (names[0] ?? "")
  return `${names.slice(0, shown).join(", ")} and ${names.length - shown} more`
}
