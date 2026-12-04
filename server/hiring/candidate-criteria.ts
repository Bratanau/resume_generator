const protectedCandidateAttribute = /(?:^|[^\p{L}])(?:возраст\p{L}*|мужчин\p{L}*|женщин\p{L}*|пол(?:а|у|ом)?|рас\p{L}*|национальност\p{L}*|гражданств\p{L}*|семейн\p{L}*\s+положен\p{L}*|религи\p{L}*|вероисповедан\p{L}*|инвалидност\p{L}*|ориентац\p{L}*|состояни\p{L}*\s+здоров\p{L}*|возможност\p{L}*)(?=$|[^\p{L}])/iu;

export function hasProtectedCandidateAttribute(value: string): boolean {
  return protectedCandidateAttribute.test(value);
}

export function removeProtectedCandidateCriteria(value: string): { value: string; removedCount: number } {
  const lines = value.split(/\r?\n/u);
  const remaining = lines.filter(line => !line.trim() || !hasProtectedCandidateAttribute(line));
  const removedCount = lines.length - remaining.length;
  return {
    value: remaining.join('\n').replace(/^\s*\n+|\n+\s*$/gu, ''),
    removedCount,
  };
}
