function normalizeWhitespace(text: string): string {
  return text.replace(/\s+/gu, ' ').trim();
}

export function findVerifiedEvidence(sources: string[], citation: string): string | null {
  const quote = normalizeWhitespace(citation);
  if (quote.length > 500 || (quote.match(/[\p{L}\p{N}]+/gu)?.length ?? 0) < 3) return null;

  // Match a whole quote within one source, keeping its wording, negations and units.
  for (const source of sources) {
    const normalized = normalizeWhitespace(source);
    let offset = normalized.indexOf(quote);
    while (offset !== -1) {
      const word = /[\p{L}\p{N}]/u;
      const before = normalized[offset - 1] ?? '';
      const after = normalized[offset + quote.length] ?? '';
      if ((!word.test(before) || !word.test(quote[0])) && (!word.test(after) || !word.test(quote.at(-1)!))) {
        return normalized.slice(offset, offset + quote.length);
      }
      offset = normalized.indexOf(quote, offset + 1);
    }
  }
  return null;
}

export function buildClarificationQuestion(criterion: string): string {
  return `Какой у вас опыт по требованию «${criterion}»? Приведите короткий пример. Если опыта пока нет, укажите это.`;
}
