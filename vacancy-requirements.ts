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
    [/\breact(?:\.js)?\b/iu, 'React'],
    [/\btypescript\b|тайпскрипт/iu, 'TypeScript'],
    [/\bjavascript\b|жаваскрипт/iu, 'JavaScript'],
    [/\bpython\b|пайтон/iu, 'Python'],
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
    || !/(?:ROS 2|React|TypeScript|JavaScript|Python|Java|PostgreSQL|Node\.js|Docker|Kubernetes|FastAPI|Vue|Angular|Go|Rust)/iu.test(technology);
  return {
    sourceText,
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
    return {
      sourceText,
      technology,
      minimumYears,
      question: question || buildRequirementQuestion(technology, minimumYears, sourceText),
      needsReview: item.needsReview === true,
    };
  });
}

export function requirementNormalizationPrompt(criteria: string[]): string {
  return `Преобразуй каждое требование вакансии в машиночитаемую запись. Сохрани исходный смысл и стаж, распознавай опечатки и русскую транслитерацию общеизвестных названий: «РОС2», «рос 2» и ROS2 означают ROS 2. Не добавляй стаж, которого нет в исходном требовании. Для каждого пункта сформулируй один короткий нейтральный вопрос о практическом примере; вопрос не должен звучать как отказ.
Верни только JSON: {"requirements":[{"criterionIndex":0,"technology":"ROS 2","minimumYears":5,"question":"...","needsReview":false}]}. Если минимальный стаж не задан, укажи minimumYears:null. Если технологию нельзя уверенно извлечь, оставь её краткое исходное название и needsReview:true.
Требования: ${JSON.stringify(criteria)}`;
}
