const namedEntities: Record<string, string> = {
  amp: '&',
  apos: "'",
  gt: '>',
  lt: '<',
  nbsp: ' ',
  quot: '"',
};

function decodeEntity(entity: string, value: string): string {
  if (value[0] !== '#') return namedEntities[value.toLowerCase()] ?? entity;
  const hexadecimal = value[1]?.toLowerCase() === 'x';
  const point = Number.parseInt(value.slice(hexadecimal ? 2 : 1), hexadecimal ? 16 : 10);
  if (!Number.isInteger(point) || point <= 0 || point > 0x10ffff || (point >= 0xd800 && point <= 0xdfff)) {
    return '\ufffd';
  }
  return String.fromCodePoint(point);
}

export function displayText(value: string): string {
  let decoded = value;
  for (let pass = 0; pass < 2; pass++) {
    const next = decoded.replace(/&(#x[\da-f]+|#\d+|[a-z]+);/giu, decodeEntity);
    if (next === decoded) break;
    decoded = next;
  }
  return decoded;
}
