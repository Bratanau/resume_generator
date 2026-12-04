import type { StructuredRequirement } from './hiring-types.ts';

const russianYears: Record<string, number> = {
  один: 1,
  одна: 1,
  одного: 1,
  одной: 1,
  два: 2,
  две: 2,
  двух: 2,
  три: 3,
  трех: 3,
  трёх: 3,
  четыре: 4,
  четырех: 4,
  четырёх: 4,
  пять: 5,
  пяти: 5,
  шесть: 6,
  шести: 6,
  семь: 7,
  семи: 7,
  восемь: 8,
  восьми: 8,
  девять: 9,
  девяти: 9,
  десять: 10,
  десяти: 10,
};

function extractYears(value: string): number | null {
  const range = /(?:от\s+)?(\d{1,2})\s*(?:[-–—]|до)\s*\d{1,2}\s*(?:полных\s+)?(?:лет|года|год)/iu.exec(value);
  if (range) return Number(range[1]);
  const match = /(?:от\s+|не\s+менее\s+)?(\d{1,2}|один|одна|одного|одной|два|две|двух|три|трех|трёх|четыре|четырех|четырёх|пять|пяти|шесть|шести|семь|семи|восемь|восьми|девять|девяти|десять|десяти)\s*\+?\s*(?:полных\s+)?(?:лет|года|год|г\.?)/iu.exec(value);
  if (!match) return null;
  return Number.isNaN(Number(match[1])) ? russianYears[match[1].toLocaleLowerCase('ru')] ?? null : Number(match[1]);
}

function extractTechnology(value: string): string {
  const known: Array<[RegExp, string]> = [
    [/(?:ros|рос)\s*[-.]?\s*2/iu, 'ROS 2'],
    [/\bc\s*\+\s*\+|\bcpp\b|си\s+плюс\s+плюс/iu, 'C++'],
    [/\breact(?:\.js)?\b/iu, 'React'],
    [/\btypescript\b|тайпскрипт/iu, 'TypeScript'],
    [/\bjavascript\b|жаваскрипт/iu, 'JavaScript'],
    [/\bpython\b|пайтон/iu, 'Python'],
    [/\blua\b/iu, 'Lua'],
    [/\bjava\b|джава/iu, 'Java'],
    [/\bpostgres(?:ql)?\b/iu, 'PostgreSQL'],
    [/\bnode(?:\.js)?\b/iu, 'Node.js'],
    [/\bdocker\b/iu, 'Docker'],
    [/\bkubernetes\b|\bk8s\b/iu, 'Kubernetes'],
    [/\bfastapi\b/iu, 'FastAPI'],
    [/\bvue(?:\.js)?\b/iu, 'Vue'],
    [/\bangular\b/iu, 'Angular'],
    [/\bgo(?:lang)?\b/iu, 'Go'],
    [/\brust\b/iu, 'Rust'],
  ];
  for (const [pattern, name] of known) if (pattern.test(value)) return name;
  if (/опыт\s+работы/iu.test(value)) return 'Общий опыт работы';
  return value
    .replace(/(?:от\s+)?\d{1,2}\s*(?:[-–—]|до)\s*\d{1,2}\s*(?:полных\s+)?(?:лет|года|год)/giu, '')
    .replace(/(?:от\s+|не\s+менее\s+)?(?:\d{1,2}|один|одна|одного|одной|два|две|двух|три|трех|трёх|четыре|четырех|четырёх|пять|пяти|шесть|шести|семь|семи|восемь|восьми|девять|девяти|десять|десяти)\s*\+?\s*(?:полных\s+)?(?:лет|года|год|г\.?)/giu, '')
    .replace(/\b(?:знание|знания|опыт|опыта|работа|работы|практический|практического|владение|владения|уверенное|уверенный|навык|навыки|сильное)\b/giu, ' ')
    .replace(/[,:;()[\]]/gu, ' ')
    .replace(/\s+/gu, ' ')
    .trim()
    .replace(/^./u, first => first.toLocaleUpperCase('ru')) || value.trim();
}

function formatYears(years: number): string {
  const lastTwo = years % 100;
  const last = years % 10;
  const unit = lastTwo >= 11 && lastTwo <= 14 ? 'лет'
    : last === 1 ? 'год'
      : last >= 2 && last <= 4 ? 'года' : 'лет';
  return `${years} ${unit}`;
}

function normalizedRequirementText(technology: string, minimumYears: number | null): string {
  return minimumYears === null ? technology : `${technology} — от ${formatYears(minimumYears)}`;
}

export function buildRequirementQuestion(technology: string, minimumYears: number | null, sourceText: string): string {
  if (!technology || technology === sourceText.trim()) return `Расскажите о практическом опыте по требованию «${sourceText}» и приведите пример из проекта.`;
  if (minimumYears !== null) {
    return `Расскажите о вашем практическом опыте с ${technology}: сколько лет вы её используете и в каких проектах?`;
  }
  return `Расскажите, как вы применяли ${technology} на практике, и приведите пример из проекта.`;
}

export function heuristicRequirement(sourceText: string): StructuredRequirement {
  const minimumYears = extractYears(sourceText);
  const technology = extractTechnology(sourceText);
  const needsReview = !technology || technology === sourceText.trim()
    || !/(?:ROS 2|C\+\+|Lua|React|TypeScript|JavaScript|Python|Java|PostgreSQL|Node\.js|Docker|Kubernetes|FastAPI|Vue|Angular|Go|Rust)/iu.test(technology);
  return {
    sourceText,
    normalizedText: normalizedRequirementText(technology, minimumYears),
    technology,
    minimumYears,
    question: needsReview
      ? `Расскажите о практическом опыте по требованию «${sourceText}» и приведите пример из проекта.`
      : buildRequirementQuestion(technology, minimumYears, sourceText),
    needsReview,
  };
}

export function normalizeRequirementList(
  criteria: string[],
  modelRequirements?: unknown,
): StructuredRequirement[] {
  const modelItems = Array.isArray(modelRequirements) ? modelRequirements as Array<Record<string, unknown>> : [];
  return criteria.map((sourceText, criterionIndex) => {
    const fallback = heuristicRequirement(sourceText);
    const item = modelItems.find(value => value?.criterionIndex === criterionIndex);
    if (!item) return fallback;

    const technology = typeof item.technology === 'string' ? item.technology.trim().slice(0, 100) : '';
    const minimumYears = item.minimumYears === null ? null
      : typeof item.minimumYears === 'number' && Number.isInteger(item.minimumYears)
        && item.minimumYears >= 0 && item.minimumYears <= 50 ? item.minimumYears : fallback.minimumYears;
    const question = typeof item.question === 'string' ? item.question.trim().slice(0, 400) : '';
    if (!technology) return fallback;
    const normalizedText = typeof item.normalizedText === 'string' && item.normalizedText.trim()
      ? item.normalizedText.trim().slice(0, 300)
      : normalizedRequirementText(technology, minimumYears);
    return {
      sourceText,
      normalizedText,
      technology,
      minimumYears,
      question: question || buildRequirementQuestion(technology, minimumYears, sourceText),
      needsReview: item.needsReview === true,
    };
  });
}

function cleanRequirementText(value: unknown): string {
  return typeof value === 'string' ? value.trim().replace(/\s+/gu, ' ').slice(0, 300) : '';
}

function requirementKey(value: string): string {
  return value.normalize('NFKC').toLocaleLowerCase('ru')
    .replace(/[^\p{L}\p{N}+.#]+/gu, ' ')
    .trim()
    .replace(/\s+/gu, ' ');
}

function uniqueRequirements(items: StructuredRequirement[]): StructuredRequirement[] {
  const unique = new Map<string, StructuredRequirement>();
  for (const item of items) {
    const key = requirementKey(item.normalizedText || item.technology);
    if (key && !unique.has(key)) unique.set(key, item);
  }
  return [...unique.values()];
}

function readModelRequirements(value: unknown): StructuredRequirement[] {
  if (!Array.isArray(value)) return [];
  return value.flatMap((entry, criterionIndex) => {
    if (typeof entry === 'string') {
      const sourceText = cleanRequirementText(entry);
      return sourceText ? normalizeRequirementList([sourceText]) : [];
    }
    if (!entry || typeof entry !== 'object' || Array.isArray(entry)) return [];
    const item = entry as Record<string, unknown>;
    const sourceText = cleanRequirementText(item.sourceText ?? item.originalText ?? item.normalizedText ?? item.requirement);
    if (!sourceText) return [];
    return normalizeRequirementList([sourceText], [{ ...item, criterionIndex: 0 }]);
  });
}

export function normalizeVacancyRequirements(
  requiredCriteria: string[],
  preferredCriteria: string[],
  modelValue?: unknown,
): { requiredCriteria: string[]; preferredCriteria: string[]; structuredRequirements: StructuredRequirement[]; assisted: boolean } {
  const model = modelValue && typeof modelValue === 'object' && !Array.isArray(modelValue)
    ? modelValue as Record<string, unknown>
    : {};
  const modelRequired = readModelRequirements(model.required);
  const structuredRequirements = uniqueRequirements(modelRequired.length
    ? modelRequired
    : normalizeRequirementList(requiredCriteria));
  const required = structuredRequirements.map(item => item.normalizedText || item.technology);
  const requiredKeys = new Set(required.map(requirementKey));
  const modelPreferred = Array.isArray(model.preferred)
    ? model.preferred.map(item => typeof item === 'string'
      ? cleanRequirementText(item)
      : item && typeof item === 'object' && !Array.isArray(item)
        ? cleanRequirementText((item as Record<string, unknown>).normalizedText ?? (item as Record<string, unknown>).requirement)
        : '').filter(Boolean)
    : [];
  const preferred = [...new Set((modelPreferred.length ? modelPreferred : preferredCriteria)
    .map(cleanRequirementText)
    .filter(item => item && !requiredKeys.has(requirementKey(item))))];
  return {
    requiredCriteria: required,
    preferredCriteria: preferred,
    structuredRequirements,
    assisted: modelRequired.length > 0,
  };
}

export function vacancyRequirementsPrompt(
  title: string,
  description: string,
  requiredCriteria: string[],
  preferredCriteria: string[],
): string {
  return `Проанализируй текст вакансии и два списка работодателя. Сформируй один краткий, чистый список требований: исправь опечатки и нормализуй названия технологий (например, «РОС2», «рос 2» и ROS2 означают ROS 2), убери точные и смысловые дубли, сохрани конкретный смысл и стаж. Извлекай дополнительные требования из описания только если они прямо относятся к навыкам, опыту или обязанностям кандидата. Разделяй обязательные и желательные требования по смыслу текста; не повышай «будет плюсом» до обязательного. Удали заголовки секций, сведения о компании, зарплате, месте работы, графике, льготах и общие рекламные фразы. Не добавляй критерии, которых нет в исходных данных, и не включай защищённые личные характеристики.
Для каждого обязательного требования верни исходную короткую цитату sourceText, понятную человеку нормализованную формулировку normalizedText, распознанную технологию technology, стаж minimumYears или null, один короткий вопрос о практическом опыте и needsReview. Не объединяй разные обязанности только потому, что у них одна технология. Для желательных требований верни только нормализованный текст.
Верни только JSON: {"required":[{"sourceText":"Знание РОС2 пять лет","normalizedText":"ROS 2 — от 5 лет","technology":"ROS 2","minimumYears":5,"question":"Сколько лет вы применяете ROS 2 и в каких проектах?","needsReview":false}],"preferred":["Опыт с Gazebo"]}.
Название: ${JSON.stringify(title)}
Описание: ${JSON.stringify(description)}
Обязательные требования работодателя: ${JSON.stringify(requiredCriteria)}
Желательные требования работодателя: ${JSON.stringify(preferredCriteria)}`;
}

export function requirementNormalizationPrompt(criteria: string[]): string {
  return vacancyRequirementsPrompt('', '', criteria, []);
}
