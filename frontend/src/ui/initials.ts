/**
 * Up to two initials, from letters and digits only: "Raility (Shopify)" gives RS (never "R("), "Zoë-Anne O'Neil" ZO.
 * A single word is split at its punctuation, so an address such as jean.dupont@example.fr gives JD.
 */
export function initialsOf(name: string): string {
  const parts = (text: string) => text.match(/[\p{L}\p{N}]+/gu) ?? [];
  let words = name.split(/\s+/).map((word) => parts(word)[0]).filter((word): word is string => !!word);
  if (words.length === 1) words = parts(name);
  return words.slice(0, 2).map((word) => [...word][0]).join('').toLocaleUpperCase() || '?';
}
