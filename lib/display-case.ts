/** Normalise person names consistently for existing records and new accounts. */
export function normalizePersonName(value?: string | null): string {
  return (value ?? "").trim().replace(/\s+/gu, " ").toLocaleLowerCase("en-NG")
    .replace(/(^|[^\p{L}\p{M}])(\p{L})/gu, (_, prefix: string, letter: string) => prefix + letter.toLocaleUpperCase("en-NG"));
}

const MINOR = new Set(["a", "an", "and", "as", "at", "but", "by", "for", "in", "nor", "of", "on", "or", "per", "the", "to", "via", "vs", "with"]);

const HEADING_WORD = /[\p{L}\p{M}]+(?:['’][\p{L}\p{M}]+)*/gu;
const CONTRACTION = /(['’])(s|t|m|d|re|ve|ll)(?=['’]|$)/giu;

/** Title case for UI headings, preserving acronyms and apostrophes inside words. */
export function headingCase(value: string): string {
  const wordCount = [...value.matchAll(HEADING_WORD)].length;
  let wordIndex = 0;
  return value.replace(HEADING_WORD, (word, index: number) => {
    const edge = wordIndex === 0 || wordIndex === wordCount - 1 || /[:.!?·]\s*$/.test(value.slice(0, index));
    wordIndex++;
    const lower = word.toLocaleLowerCase("en-NG");
    if (!edge && MINOR.has(lower) && word !== word.toLocaleUpperCase("en-NG")) return lower;
    const capitalized = word[0].toLocaleUpperCase("en-NG") + word.slice(1);
    return capitalized.replace(CONTRACTION, (_, apostrophe: string, ending: string) => apostrophe + ending.toLocaleLowerCase("en-NG"));
  });
}
