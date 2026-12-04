export type ImportedHHVacancy = {
  title: string;
  companyName: string;
  companyWebsite: string;
  description: string;
  location: string;
  employmentType: string;
  salaryRange: string;
  requiredCriteria: string[];
  preferredCriteria: string[];
};

type HHVacancyResponse = {
  name?: unknown;
  description?: unknown;
  employer?: { name?: unknown; site_url?: unknown } | null;
  area?: { name?: unknown } | null;
  employment?: { name?: unknown } | null;
  experience?: { name?: unknown } | null;
  salary?: unknown;
  key_skills?: unknown;
};

function record(value: unknown): Record<string, unknown> {
  return value && typeof value === 'object' && !Array.isArray(value) ? value as Record<string, unknown> : {};
}

function boundedText(value: unknown, length: number): string {
  return typeof value === 'string' ? value.trim().slice(0, length) : '';
}

function decodeEntities(value: string): string {
  const named: Record<string, string> = {
    amp: '&',
    apos: "'",
    bull: '•',
    gt: '>',
    hellip: '…',
    laquo: '«',
    ldquo: '"',
    lsquo: "'",
    lt: '<',
    mdash: '—',
    nbsp: ' ',
    ndash: '–',
    quot: '"',
    raquo: '»',
    rdquo: '"',
    rsquo: "'",
  };
  return value.replace(/&(#x[\da-f]+|#\d+|[a-z]+);/giu, (entity, name: string) => {
    if (name[0] === '#') {
      const codePoint = name[1].toLowerCase() === 'x' ? Number.parseInt(name.slice(2), 16) : Number.parseInt(name.slice(1), 10);
      return Number.isFinite(codePoint) && codePoint > 0 && codePoint <= 0x10ffff ? String.fromCodePoint(codePoint) : ' ';
    }
    return named[name.toLocaleLowerCase('en')] ?? ' ';
  });
}

export function hhVacancyId(value: unknown): string | null {
  if (typeof value !== 'string' || value.length > 2000) return null;
  const candidate = /^https?:\/\//iu.test(value.trim()) ? value.trim() : `https://${value.trim()}`;
  try {
    const url = new URL(candidate);
    if (url.protocol !== 'https:' || !/(?:^|\.)hh\.ru$/iu.test(url.hostname) || url.username || url.password) return null;
    const match = /^\/vacancy\/[^/]*?(\d+)(?:\/|$)/u.exec(url.pathname);
    return match?.[1] ?? null;
  } catch {
    return null;
  }
}

function htmlToLines(html: string): string[] {
  const text = decodeEntities(html
    .replace(/<(script|style)\b[^>]*>[\s\S]*?<\/\1\s*>/giu, ' ')
    .replace(/<br\s*\/?>/giu, '\n')
    .replace(/<\/(?:p|li|div|h[1-6]|section|tr|strong|b)\s*>/giu, '\n')
    .replace(/<li\b[^>]*>/giu, '• ')
    .replace(/<[^>]*>/gu, ' '))
    .replace(/\u00a0/gu, ' ');
  return text.split(/\r?\n/u)
    .map(line => line.replace(/[ \t]+/gu, ' ').trim().replace(/^[•*–—-]\s*/u, ''))
    .filter(Boolean);
}

function extractSections(lines: string[]): { requirements: string[]; preferred: string[] } {
  const requirements: string[] = [];
  const preferred: string[] = [];
  let section: 'requirements' | 'preferred' | null = null;
  for (const rawLine of lines) {
    const line = rawLine.replace(/^[\s#*]+|[\s:*#]+$/gu, '').trim();
    if (!line) continue;
    if (/^(?:требования|что нужно|мы ожидаем|ожидания|квалификац)/iu.test(line)) {
      section = 'requirements';
      continue;
    }
    if (/^(?:будет плюсом|желательно|преимуществом|дополнительные требования)/iu.test(line)) {
      section = 'preferred';
      continue;
    }
    if (/^(?:обязанности|условия|мы предлагаем|что предлагаем|задачи|о компании|мы предлагаем вам)/iu.test(line)) {
      section = null;
      continue;
    }
    if (section) (section === 'requirements' ? requirements : preferred).push(line.slice(0, 240));
  }
  return { requirements, preferred };
}

function website(value: unknown): string {
  const raw = boundedText(value, 500);
  if (!raw) return '';
  try {
    const parsed = new URL(raw);
    return ['https:', 'http:'].includes(parsed.protocol) && !parsed.username && !parsed.password ? parsed.toString() : '';
  } catch {
    return '';
  }
}

function salaryRange(value: unknown): string {
  const salary = record(value);
  const from = typeof salary.from === 'number' ? salary.from : null;
  const to = typeof salary.to === 'number' ? salary.to : null;
  const currency = boundedText(salary.currency, 8);
  if (from === null && to === null) return '';
  const format = (amount: number) => new Intl.NumberFormat('ru-RU').format(amount);
  if (from !== null && to !== null) return `${format(from)}–${format(to)}${currency ? ` ${currency}` : ''}`;
  if (from !== null) return `от ${format(from)}${currency ? ` ${currency}` : ''}`;
  return `до ${format(to!)}${currency ? ` ${currency}` : ''}`;
}

function uniqueCriteria(items: string[]): string[] {
  return [...new Set(items.map(item => item.trim()).filter(Boolean))].slice(0, 12);
}

export function mapHHVacancy(value: unknown): ImportedHHVacancy {
  if (!value || typeof value !== 'object' || Array.isArray(value)) throw new Error('HH вернул некорректные данные вакансии.');
  const vacancy = value as HHVacancyResponse;
  const title = boundedText(vacancy.name, 120);
  if (!title) throw new Error('Вакансия не найдена или больше не опубликована на HH.');
  const lines = htmlToLines(boundedText(vacancy.description, 100_000));
  const sections = extractSections(lines);
  const skills = Array.isArray(vacancy.key_skills)
    ? vacancy.key_skills.map(skill => boundedText(record(skill).name, 240)).filter(Boolean)
    : [];
  const experience = boundedText(vacancy.experience?.name, 160);
  const requiredCriteria = uniqueCriteria([
    ...sections.requirements,
    ...skills,
    ...(experience ? [`Опыт работы: ${experience}`] : []),
  ]);
  const companyWebsite = website(vacancy.employer?.site_url);
  return {
    title,
    companyName: boundedText(vacancy.employer?.name, 120) || 'Компания',
    companyWebsite,
    description: lines.join('\n').slice(0, 3000),
    location: boundedText(vacancy.area?.name, 160),
    employmentType: boundedText(vacancy.employment?.name, 100),
    salaryRange: salaryRange(vacancy.salary),
    requiredCriteria: requiredCriteria.length ? requiredCriteria : [experience ? `Опыт работы: ${experience}` : 'Опыт по требованиям вакансии'],
    preferredCriteria: uniqueCriteria(sections.preferred),
  };
}

export async function fetchHHVacancy(id: string): Promise<unknown> {
  const response = await fetch(`https://api.hh.ru/vacancies/${encodeURIComponent(id)}`, {
    headers: { Accept: 'application/json', 'User-Agent': 'CVision vacancy importer' },
    signal: AbortSignal.timeout(12_000),
  });
  if (response.status === 404) throw new Error('Вакансия HH не найдена или снята с публикации.');
  if (!response.ok) throw new Error(`HH временно не отвечает (HTTP ${response.status}). Попробуйте позже.`);
  return response.json();
}
