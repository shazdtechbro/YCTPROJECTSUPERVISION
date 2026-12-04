const smallWords = new Set(["a", "an", "and", "as", "at", "but", "by", "for", "from", "in", "nor", "of", "on", "or", "per", "the", "to", "via", "with"]);
const technicalTerms = new Map(
  ["AI", "API", "CPU", "CSS", "GPS", "HND", "HTML", "ICT", "IoT", "iOS", "IT", "ML", "ND", "NFC", "PDF", "PHP", "QR", "RFID", "SMS", "SQL", "UI", "URL", "USB", "UX", "YABATECH"]
    .map((word) => [word.toLowerCase(), word]),
);

export function formatProjectTitle(title: string) {
  const value = title.trim().replace(/\s+/g, " ");
  const words = [...value.matchAll(/[\p{L}\p{N}]+(?:['’][\p{L}\p{N}]+)*/gu)];
  let wordIndex = 0;
  return value.replace(/[\p{L}\p{N}]+(?:['’][\p{L}\p{N}]+)*/gu, (word, offset: number) => {
    const index = wordIndex++;
    const lower = word.toLowerCase();
    const beginsSection = index === 0 || /[:.!?]\s*$/.test(value.slice(0, offset));
    if (!beginsSection && index < words.length - 1 && smallWords.has(lower)) return lower;
    return technicalTerms.get(lower) ?? lower.replace(/^\p{L}/u, (letter) => letter.toUpperCase());
  });
}
