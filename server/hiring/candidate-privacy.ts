function escaped(value: string): string {
  return value.replace(/[.*+?^${}()|[\]\\]/gu, '\\$&');
}

export function anonymizeCandidateText(value: string, candidateName = '', email = ''): string {
  let anonymized = value;
  const knownEmail = email.trim();
  if (knownEmail) anonymized = anonymized.replace(new RegExp(escaped(knownEmail), 'giu'), '[email]');
  anonymized = anonymized.replace(/\b[A-Z0-9._%+-]+@[A-Z0-9.-]+\.[A-Z]{2,}\b/giu, '[email]');

  const knownName = candidateName.trim();
  if (knownName.length >= 3) anonymized = anonymized.replace(new RegExp(escaped(knownName), 'giu'), '[кандидат]');

  anonymized = anonymized.replace(/(?<![\p{L}\p{N}])\+?\d[\d\s().-]{7,}\d(?![\p{L}\p{N}])/gu, phone => {
    const digits = phone.replace(/\D/gu, '');
    return digits.length >= 9 && digits.length <= 15 ? '[телефон]' : phone;
  });
  return anonymized;
}
