export type GitHubSkillLevel = 'foundational' | 'working' | 'advanced' | 'insufficient_evidence';

export type GitHubSkill = {
  technology: string;
  level: GitHubSkillLevel;
  evidence: string;
};

export type GitHubPractice = {
  name: string;
  evidence: string;
};

export type GitHubRepositoryAnalysis = {
  name: string;
  url: string;
  summary: string;
  distinction?: string;
  distinctionEvidence?: string;
  defaultBranch: string;
  stars: number;
  updatedAt: string;
  languages: Array<{ name: string; share: number }>;
  architecture: GitHubPractice[];
  practices: GitHubPractice[];
  engineeringSignals: GitHubPractice[];
  verificationQuestions: string[];
  skills: GitHubSkill[];
};

export type GitHubAnalysis = {
  status: 'not_found' | 'analyzed' | 'unavailable';
  summary: string;
  message: string;
  repositories: GitHubRepositoryAnalysis[];
};

export type GitHubRepositorySource = {
  name: string;
  url: string;
  description: string;
  language: string;
  defaultBranch: string;
  stars: number;
  updatedAt: string;
  languageStats: Record<string, number>;
  topics: string[];
  documents: Array<{ name: string; content: string }>;
};

type GitHubRepository = {
  name?: unknown;
  full_name?: unknown;
  html_url?: unknown;
  description?: unknown;
  language?: unknown;
  topics?: unknown;
  default_branch?: unknown;
  stargazers_count?: unknown;
  updated_at?: unknown;
  fork?: unknown;
  archived?: unknown;
};

type GitHubContent = {
  type?: unknown;
  name?: unknown;
  path?: unknown;
  content?: unknown;
  encoding?: unknown;
};

const noGitHubAnalysis = (): GitHubAnalysis => ({
  status: 'not_found',
  summary: '',
  message: '',
  repositories: [],
});

const manifestNames = new Set([
  'package.json', 'pyproject.toml', 'requirements.txt', 'go.mod', 'cargo.toml',
  'pom.xml', 'composer.json', 'gemfile', 'dockerfile', 'makefile',
]);
const sourceDirectories = ['src', 'app', 'lib', 'backend', 'frontend', 'server'];
const sourceSubdirectoryPriority = ['components', 'pages', 'routes', 'api', 'services', 'hooks', 'features', 'models', 'controllers', 'domain', 'utils'];
const sourceFilePattern = /\.(?:tsx?|jsx?|py|go|rs|java|kt|cs|rb|php|swift|cpp|h|sql)$/iu;
const testDirectories = ['tests', 'test', '__tests__'];

class GitHubApiError extends Error {
  constructor(readonly status: number) {
    super(`GitHub returned HTTP ${status}`);
  }
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value);
}

function githubTargets(resumeText: string): { profiles: string[]; repositories: string[] } {
  const profiles: string[] = [];
  const repositories: string[] = [];
  const seenProfiles = new Set<string>();
  const seenRepositories = new Set<string>();
  const candidates = resumeText.match(/(?:https?:\/\/)?(?:www\.)?github\.com\/[^\s<>"'`]+/giu) ?? [];

  for (const candidate of candidates) {
    let url: URL;
    try {
      const cleanCandidate = candidate.replace(/[.,;:!?)}\]]+$/u, '');
      url = new URL(/^https?:\/\//iu.test(cleanCandidate) ? cleanCandidate : `https://${cleanCandidate}`);
    } catch {
      continue;
    }
    if (!['github.com', 'www.github.com'].includes(url.hostname.toLowerCase())) continue;
    const segments = url.pathname.split('/').filter(Boolean).map(segment => {
      try { return decodeURIComponent(segment); } catch { return ''; }
    });
    const owner = segments[0];
    if (!owner || !/^[A-Za-z0-9](?:[A-Za-z0-9-]{0,37}[A-Za-z0-9])?$/u.test(owner)) continue;

    if (segments.length === 1) {
      const profile = owner.toLowerCase();
      if (!seenProfiles.has(profile)) {
        seenProfiles.add(profile);
        profiles.push(owner);
      }
      continue;
    }

    const repository = segments[1].replace(/\.git$/iu, '');
    if (!repository || !/^[A-Za-z0-9_.-]{1,100}$/u.test(repository) || repository === '.' || repository === '..') continue;
    const key = `${owner.toLowerCase()}/${repository.toLowerCase()}`;
    if (!seenRepositories.has(key)) {
      seenRepositories.add(key);
      repositories.push(`${owner}/${repository}`);
    }
  }
  return { profiles, repositories };
}

export function hasGitHubTarget(resumeText: string): boolean {
  const targets = githubTargets(resumeText);
  return targets.profiles.length > 0 || targets.repositories.length > 0;
}

async function githubJson(url: string, fetcher: typeof fetch): Promise<unknown> {
  const response = await fetcher(url, {
    headers: {
      Accept: 'application/vnd.github+json',
      'X-GitHub-Api-Version': '2022-11-28',
      'User-Agent': 'CVision-public-repository-review',
    },
    redirect: 'error',
    signal: AbortSignal.timeout(15_000),
  });
  if (!response.ok) throw new GitHubApiError(response.status);
  return response.json();
}

function readableGitHubError(error: unknown): string {
  if (error instanceof Error && (error.name === 'TimeoutError' || error.name === 'AbortError')) {
    return 'GitHub не ответил вовремя. Проверьте соединение и повторите анализ.';
  }
  if (!(error instanceof GitHubApiError)) return 'Не удалось подключиться к GitHub API. Проверьте соединение и попробуйте ещё раз.';
  if (error.status === 403 || error.status === 429) return 'GitHub временно ограничил число запросов. Попробуйте позже.';
  if (error.status === 404) return 'Профиль или репозиторий не найден либо недоступен публично. Проверьте ссылку и настройки доступа.';
  if (error.status >= 500) return 'GitHub API временно недоступен. Попробуйте позже.';
  return `GitHub API вернул HTTP ${error.status}.`;
}

function readFileContent(value: unknown): string {
  if (!isRecord(value) || value.encoding !== 'base64' || typeof value.content !== 'string') return '';
  return Buffer.from(value.content, 'base64').toString('utf8').slice(0, 12_000);
}

function encodeGitHubPath(path: string): string {
  return path.split('/').map(encodeURIComponent).join('/');
}

function repositorySource(value: GitHubRepository, fallbackName?: string): GitHubRepositorySource | null {
  if (typeof value.full_name !== 'string' || typeof value.html_url !== 'string' || typeof value.name !== 'string') return null;
  if (!/^https:\/\/github\.com\/[A-Za-z0-9-]+\/[A-Za-z0-9_.-]+\/?$/u.test(value.html_url)) return null;
  return {
    name: value.name || fallbackName || value.full_name,
    url: value.html_url.replace(/\/$/u, ''),
    description: typeof value.description === 'string' ? value.description.slice(0, 500) : '',
    language: typeof value.language === 'string' ? value.language.slice(0, 80) : '',
    defaultBranch: typeof value.default_branch === 'string' ? value.default_branch.slice(0, 100) : '',
    stars: typeof value.stargazers_count === 'number' ? Math.max(0, value.stargazers_count) : 0,
    updatedAt: typeof value.updated_at === 'string' ? value.updated_at.slice(0, 40) : '',
    languageStats: {},
    topics: Array.isArray(value.topics) ? value.topics.filter((topic): topic is string => typeof topic === 'string').slice(0, 10) : [],
    documents: [],
  };
}

async function inspectRepository(
  repository: GitHubRepository,
  fetcher: typeof fetch,
  fallbackName?: string,
): Promise<GitHubRepositorySource | null> {
  const source = repositorySource(repository, fallbackName);
  if (!source) return null;
  const apiPath = String(repository.full_name).split('/').map(encodeURIComponent).join('/');
  const [readmeResult, rootResult, languagesResult] = await Promise.allSettled([
    githubJson(`https://api.github.com/repos/${apiPath}/readme`, fetcher),
    githubJson(`https://api.github.com/repos/${apiPath}/contents`, fetcher),
    githubJson(`https://api.github.com/repos/${apiPath}/languages`, fetcher),
  ]);
  if (languagesResult.status === 'fulfilled' && isRecord(languagesResult.value)) {
    source.languageStats = Object.fromEntries(
      Object.entries(languagesResult.value)
        .filter((entry): entry is [string, number] => typeof entry[1] === 'number')
        .sort((a, b) => b[1] - a[1])
        .slice(0, 6),
    );
  }
  if (readmeResult.status === 'fulfilled') {
    const content = readFileContent(readmeResult.value);
    if (content) source.documents.push({ name: 'README', content });
  }

  if (rootResult.status === 'fulfilled' && Array.isArray(rootResult.value)) {
    const manifestFiles = rootResult.value
      .filter((entry): entry is GitHubContent => isRecord(entry)
        && entry.type === 'file'
        && typeof entry.name === 'string'
        && manifestNames.has(entry.name.toLowerCase())
        && typeof entry.path === 'string')
      .sort((a, b) => {
        const priority = (name: string) => name.toLowerCase() === 'package.json' || name.toLowerCase() === 'pyproject.toml' ? 0 : 1;
        return priority(a.name as string) - priority(b.name as string);
      })
      .slice(0, 2);

    const sourceDirectory = rootResult.value
      .filter((entry): entry is GitHubContent => isRecord(entry) && entry.type === 'dir'
        && typeof entry.name === 'string' && typeof entry.path === 'string')
      .sort((a, b) => sourceDirectories.indexOf(a.name as string) - sourceDirectories.indexOf(b.name as string))
      .find(entry => sourceDirectories.includes(entry.name as string));
    const testDirectory = rootResult.value
      .filter((entry): entry is GitHubContent => isRecord(entry) && entry.type === 'dir'
        && typeof entry.name === 'string' && typeof entry.path === 'string')
      .find(entry => testDirectories.includes((entry.name as string).toLowerCase()));
    const hasGitHubFolder = rootResult.value.some(entry => isRecord(entry) && entry.type === 'dir' && entry.name === '.github');
    const [manifestResults, sourceFilesResult, testFilesResult, workflowFilesResult] = await Promise.all([
      Promise.allSettled(manifestFiles.map(async file => ({
        name: file.name as string,
        content: readFileContent(await githubJson(
          `https://api.github.com/repos/${apiPath}/contents/${encodeGitHubPath(file.path as string)}`,
          fetcher,
        )),
      }))),
      sourceDirectory
        ? githubJson(`https://api.github.com/repos/${apiPath}/contents/${encodeGitHubPath(sourceDirectory.path as string)}`, fetcher).catch(() => null)
        : Promise.resolve(null),
      testDirectory
        ? githubJson(`https://api.github.com/repos/${apiPath}/contents/${encodeGitHubPath(testDirectory.path as string)}`, fetcher).catch(() => null)
        : Promise.resolve(null),
      hasGitHubFolder
        ? githubJson(`https://api.github.com/repos/${apiPath}/contents/.github/workflows`, fetcher).catch(() => null)
        : Promise.resolve(null),
    ]);
    for (const result of manifestResults) {
      if (result.status === 'fulfilled' && result.value.content) source.documents.push(result.value);
    }

    if (Array.isArray(sourceFilesResult)) {
      const nestedDirectories = sourceFilesResult
        .filter((entry): entry is GitHubContent => isRecord(entry) && entry.type === 'dir'
          && typeof entry.name === 'string' && typeof entry.path === 'string')
        .sort((a, b) => {
          const rank = (name: string) => {
            const index = sourceSubdirectoryPriority.indexOf(name.toLowerCase());
            return index < 0 ? sourceSubdirectoryPriority.length : index;
          };
          return rank(a.name as string) - rank(b.name as string);
        })
        .slice(0, 2);
      const nestedListings = await Promise.all(nestedDirectories.map(directory =>
        githubJson(`https://api.github.com/repos/${apiPath}/contents/${encodeGitHubPath(directory.path as string)}`, fetcher).catch(() => null)));
      const sourceFiles = [sourceFilesResult, ...nestedListings]
        .flatMap(listing => Array.isArray(listing) ? listing : [])
        .filter((entry): entry is GitHubContent => isRecord(entry) && entry.type === 'file'
          && typeof entry.name === 'string' && typeof entry.path === 'string' && sourceFilePattern.test(entry.name))
        .sort((a, b) => {
          const preferred = (name: string) => /^(?:main|app|index|server|routes)\./iu.test(name) ? 0 : 1;
          return preferred(a.name as string) - preferred(b.name as string);
        })
        .slice(0, 6);
      const sourceResults = await Promise.allSettled(sourceFiles.map(async file => ({
        name: file.path as string,
        content: readFileContent(await githubJson(
          `https://api.github.com/repos/${apiPath}/contents/${encodeGitHubPath(file.path as string)}`,
          fetcher,
        )),
      })));
      for (const result of sourceResults) {
        if (result.status === 'fulfilled' && result.value.content) source.documents.push(result.value);
      }
    }

    const additionalFiles = [
      ...(Array.isArray(testFilesResult) ? testFilesResult.filter((entry): entry is GitHubContent => isRecord(entry)
        && entry.type === 'file' && typeof entry.name === 'string' && typeof entry.path === 'string'
        && sourceFilePattern.test(entry.name)).slice(0, 1) : []),
      ...(Array.isArray(workflowFilesResult) ? workflowFilesResult.filter((entry): entry is GitHubContent => isRecord(entry)
        && entry.type === 'file' && typeof entry.name === 'string' && typeof entry.path === 'string'
        && /\.ya?ml$/iu.test(entry.name)).slice(0, 1) : []),
    ];
    const additionalResults = await Promise.allSettled(additionalFiles.map(async file => ({
      name: file.path as string,
      content: readFileContent(await githubJson(
        `https://api.github.com/repos/${apiPath}/contents/${encodeGitHubPath(file.path as string)}`,
        fetcher,
      )),
    })));
    for (const result of additionalResults) {
      if (result.status === 'fulfilled' && result.value.content) source.documents.push(result.value);
    }
  }
  return source;
}

export async function scanPublicGitHubRepositories(
  resumeText: string,
  fetcher: typeof fetch = fetch,
  githubToken: string | undefined = process.env.GITHUB_TOKEN,
): Promise<{ sources: GitHubRepositorySource[]; message: string }> {
  const targets = githubTargets(resumeText);
  if (!targets.profiles.length && !targets.repositories.length) return { sources: [], message: '' };
  const token = githubToken?.trim();
  const apiFetcher: typeof fetch = token
    ? (input, init = {}) => {
        const headers = new Headers(init.headers);
        headers.set('Authorization', `Bearer ${token}`);
        return fetcher(input, { ...init, headers });
      }
    : fetcher;

  const repositoryCandidates: Array<{ fullName: string; repository?: GitHubRepository }> = [];
  const profileErrors: unknown[] = [];
  const known = new Set<string>();
  const addRepository = (fullName: string, repository?: GitHubRepository) => {
    const key = fullName.toLowerCase();
    if (known.has(key) || repositoryCandidates.length >= 3) return;
    known.add(key);
    repositoryCandidates.push({ fullName, repository });
  };

  for (const fullName of targets.repositories) addRepository(fullName);
  for (const profile of targets.profiles) {
    if (repositoryCandidates.length >= 3) break;
    let result: unknown;
    try {
      result = await githubJson(
        `https://api.github.com/users/${encodeURIComponent(profile)}/repos?sort=updated&per_page=5`,
        apiFetcher,
      );
    } catch (userError) {
      if (userError instanceof GitHubApiError && userError.status === 404) {
        try {
          result = await githubJson(
            `https://api.github.com/orgs/${encodeURIComponent(profile)}/repos?sort=updated&per_page=5`,
            apiFetcher,
          );
        } catch (organizationError) {
          profileErrors.push(organizationError);
        }
      } else {
        profileErrors.push(userError);
      }
    }
    if (!Array.isArray(result)) continue;
    for (const item of result) {
      if (!isRecord(item) || item.fork === true || item.archived === true || typeof item.full_name !== 'string') continue;
      addRepository(item.full_name, item as GitHubRepository);
    }
  }

  const repositoryErrors: unknown[] = [];
  const inspected = await Promise.all(repositoryCandidates.map(async ({ fullName, repository }) => {
    try {
      const metadata = repository ?? await githubJson(
        `https://api.github.com/repos/${fullName.split('/').map(encodeURIComponent).join('/')}`,
        apiFetcher,
      );
      if (!isRecord(metadata) || metadata.private === true) {
        repositoryErrors.push(new Error(`Repository is not public: ${fullName}`));
        return null;
      }
      const source = await inspectRepository(metadata as GitHubRepository, apiFetcher, fullName);
      if (!source) repositoryErrors.push(new Error(`Invalid repository metadata: ${fullName}`));
      return source;
    } catch (error) {
      repositoryErrors.push(error);
      return null;
    }
  }));
  const sources = inspected.filter((source): source is GitHubRepositorySource => source !== null);
  const incompleteSources = sources.filter(source => !source.documents.length);
  const message = sources.length
    ? incompleteSources.length
      ? 'Репозитории найдены, но не удалось получить содержимое файлов для анализа; отчёт может содержать только метаданные.'
      : profileErrors.length || repositoryErrors.length
        ? 'Часть ссылок или файлов недоступна; отчёт построен только по прочитанным публичным данным.'
        : ''
    : repositoryErrors.length
      ? readableGitHubError(repositoryErrors[0])
      : profileErrors.length
        ? readableGitHubError(profileErrors[0])
        : repositoryCandidates.length === 0
          ? 'В указанном GitHub-профиле не найдено публичных репозиториев для анализа.'
          : 'Не удалось найти доступные публичные репозитории по указанным ссылкам.';
  return { sources, message };
}

function verifiedGitHubQuote(sources: GitHubRepositorySource[], url: string, value: unknown): string {
  if (typeof value !== 'string') return '';
  const quote = value.replace(/\s+/gu, ' ').trim().slice(0, 500);
  if (quote.length < 5) return '';
  const source = sources.find(item => item.url === url);
  return source?.documents.some(document => document.content.replace(/\s+/gu, ' ').includes(quote)) ? quote : '';
}

function canonicalRepositoryUrl(value: string): string {
  try {
    const url = new URL(value);
    if (url.protocol !== 'https:' || !['github.com', 'www.github.com'].includes(url.hostname.toLowerCase())) return '';
    const [owner, repository] = url.pathname.split('/').filter(Boolean);
    return owner && repository ? `https://github.com/${owner}/${repository.replace(/\.git$/iu, '')}`.toLowerCase() : '';
  } catch {
    return '';
  }
}

function metadataOnlyRepositories(sources: GitHubRepositorySource[]): GitHubRepositoryAnalysis[] {
  return sources.map(source => {
    const languages = Object.entries(source.languageStats).sort((a, b) => b[1] - a[1]);
    const totalBytes = languages.reduce((total, [, bytes]) => total + bytes, 0);
    return {
      name: source.name,
      url: source.url,
      summary: source.description,
      defaultBranch: source.defaultBranch,
      stars: source.stars,
      updatedAt: source.updatedAt,
      languages: totalBytes
        ? languages.slice(0, 6).map(([name, bytes]) => ({ name, share: Math.round(bytes / totalBytes * 100) }))
        : source.language ? [{ name: source.language, share: 100 }] : [],
      architecture: [],
      practices: [],
      engineeringSignals: [],
      verificationQuestions: [],
      skills: [],
    };
  });
}

function readPractices(sources: GitHubRepositorySource[], url: string, value: unknown, limit: number): GitHubPractice[] {
  if (!Array.isArray(value)) return [];
  return value.flatMap(practice => {
    if (!isRecord(practice) || typeof practice.name !== 'string') return [];
    const name = practice.name.trim().slice(0, 160);
    const evidence = verifiedGitHubQuote(sources, url, practice.evidence);
    return name && evidence ? [{ name, evidence }] : [];
  }).slice(0, limit);
}

export function readGitHubAnalysis(
  value: unknown,
  sources: GitHubRepositorySource[],
  message = '',
): GitHubAnalysis {
  if (!sources.length) {
    return {
      status: 'unavailable',
      summary: '',
      message: message || 'В резюме есть GitHub-ссылка, но содержимое публичных репозиториев недоступно.',
      repositories: [],
    };
  }
  if (!isRecord(value) || !Array.isArray(value.repositories)) {
    return {
      status: 'unavailable',
      summary: '',
      message: ['Не удалось подготовить AI-отчёт по GitHub. Показаны только публичные метаданные проектов.', message].filter(Boolean).join(' '),
      repositories: metadataOnlyRepositories(sources),
    };
  }

  const repositories: GitHubRepositoryAnalysis[] = [];
  for (const item of value.repositories) {
    if (!isRecord(item) || typeof item.url !== 'string') continue;
    const itemUrl = canonicalRepositoryUrl(item.url);
    const source = sources.find(repository => canonicalRepositoryUrl(repository.url) === itemUrl);
    if (!source) continue;
    const skills = Array.isArray(item.skills) ? item.skills.flatMap(skill => {
      if (!isRecord(skill) || typeof skill.technology !== 'string') return [];
      const level = skill.level;
      if (!['foundational', 'working', 'advanced', 'insufficient_evidence'].includes(String(level))) return [];
      const evidence = verifiedGitHubQuote(sources, source.url, skill.evidence);
      if (!evidence && level !== 'insufficient_evidence') return [];
      return [{
        technology: skill.technology.trim().slice(0, 100),
        level: level as GitHubSkillLevel,
        evidence,
      }];
    }).slice(0, 12) : [];
    const languageEntries = Object.entries(source.languageStats).sort((a, b) => b[1] - a[1]);
    const totalBytes = languageEntries.reduce((total, [, bytes]) => total + bytes, 0);
    const languages = totalBytes
      ? languageEntries.slice(0, 6).map(([name, bytes]) => ({ name, share: Math.round(bytes / totalBytes * 100) }))
      : source.language ? [{ name: source.language, share: 100 }] : [];
    const distinctionEvidence = verifiedGitHubQuote(sources, source.url, item.distinctionEvidence);
    repositories.push({
      name: source.name,
      url: source.url,
      summary: typeof item.summary === 'string' ? item.summary.trim().slice(0, 500) : '',
      distinction: distinctionEvidence && typeof item.distinction === 'string' ? item.distinction.trim().slice(0, 300) : '',
      distinctionEvidence,
      defaultBranch: source.defaultBranch,
      stars: source.stars,
      updatedAt: source.updatedAt,
      languages,
      architecture: readPractices(sources, source.url, item.architecture, 8),
      practices: readPractices(sources, source.url, item.practices, 10),
      engineeringSignals: readPractices(sources, source.url, item.engineeringSignals, 10),
      verificationQuestions: Array.isArray(item.verificationQuestions)
        ? item.verificationQuestions.filter((question): question is string => typeof question === 'string')
          .map(question => question.trim().slice(0, 240)).filter(Boolean).slice(0, 5)
        : [],
      skills,
    });
  }
  if (!repositories.length) {
    return {
      status: 'unavailable',
      summary: '',
      message: ['AI не смог связать отчёт с проверенными репозиториями. Показаны только публичные метаданные проектов.', message].filter(Boolean).join(' '),
      repositories: metadataOnlyRepositories(sources),
    };
  }
  return {
    status: 'analyzed',
    summary: typeof value.summary === 'string' ? value.summary.trim().slice(0, 800) : '',
    message,
    repositories,
  };
}

export function emptyGitHubAnalysis(): GitHubAnalysis {
  return noGitHubAnalysis();
}
