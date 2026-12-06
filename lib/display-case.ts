/** Normalise person names consistently for existing records and new accounts. */
export function normalizePersonName(value?: string | null): string {
  return (value ?? "").trim().replace(/\s+/gu, " ").toLocaleLowerCase("en-NG")
    .replace(/(^|[^\p{L}\p{M}])(\p{L})/gu, (_, prefix: string, letter: string) => prefix + letter.toLocaleUpperCase("en-NG"));
}

const MINOR = new Set(["a", "an", "and", "as", "at", "but", "by", "for", "in", "nor", "of", "on", "or", "per", "the", "to", "via", "vs", "with"]);

/** Title case for UI headings, preserving existing mixed case and acronyms. */
export function headingCase(value: string): string {
  const words = [...value.matchAll(/[\p{L}\p{M}]+/gu)];
  let wordIndex = 0;
  return value.replace(/[\p{L}\p{M}]+/gu, (word, index: number) => {
    const edge = wordIndex === 0 || wordIndex === words.length - 1 || /[:.!?·]\s*$/.test(value.slice(0, index));
    wordIndex++;
    const lower = word.toLocaleLowerCase("en-NG");
    if (!edge && MINOR.has(lower) && word !== word.toLocaleUpperCase("en-NG")) return lower;
    return word[0].toLocaleUpperCase("en-NG") + word.slice(1);
  });
}
