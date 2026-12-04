import assert from 'node:assert/strict';
import test from 'node:test';
import { createElement } from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { readGitHubAnalysis, scanPublicGitHubRepositories, type GitHubAnalysis } from '../server/hiring/github-analysis.ts';
import { GitHubAnalysisView } from '../src/components/GitHubAnalysisView.tsx';

test('scans only public GitHub repository endpoints and validates report evidence', async () => {
  const requests: string[] = [];
  const fetcher: typeof fetch = async input => {
    const url = String(input);
    requests.push(url);
    if (url === 'https://api.github.com/repos/alex/resume-app') {
      return Response.json({
        name: 'resume-app',
        full_name: 'alex/resume-app',
        html_url: 'https://github.com/alex/resume-app',
        description: 'Public demo app',
        language: 'TypeScript',
        topics: ['react'],
        default_branch: 'main',
        stargazers_count: 7,
        updated_at: '2026-12-01T10:00:00Z',
      });
    }
    if (url.endsWith('/languages')) return Response.json({ TypeScript: 100, CSS: 20 });
    if (url.endsWith('/readme')) {
      return Response.json({
        type: 'file',
        encoding: 'base64',
        content: Buffer.from('# Resume app\nBuilt with React and TypeScript.').toString('base64'),
      });
    }
    if (url.endsWith('/contents')) {
      return Response.json([
        { type: 'file', name: 'package.json', path: 'package.json' },
        { type: 'dir', name: 'src', path: 'src' },
        { type: 'dir', name: 'tests', path: 'tests' },
        { type: 'dir', name: '.github', path: '.github' },
      ]);
    }
    if (url.endsWith('/contents/package.json')) {
      return Response.json({
        type: 'file',
        encoding: 'base64',
        content: Buffer.from('{"dependencies":{"react":"^19.0.0"}}').toString('base64'),
      });
    }
    if (url.endsWith('/contents/src')) {
      return Response.json([
        { type: 'file', name: 'App.tsx', path: 'src/App.tsx' },
        { type: 'dir', name: 'components', path: 'src/components' },
      ]);
    }
    if (url.endsWith('/contents/src/components')) {
      return Response.json([{ type: 'file', name: 'Button.tsx', path: 'src/components/Button.tsx' }]);
    }
    if (url.endsWith('/contents/src/App.tsx')) {
      return Response.json({
        type: 'file',
        encoding: 'base64',
        content: Buffer.from('export function App() { return <main>Resume</main>; }').toString('base64'),
      });
    }
    if (url.endsWith('/contents/src/components/Button.tsx')) {
      return Response.json({
        type: 'file',
        encoding: 'base64',
        content: Buffer.from('export function Button() { return <button>Continue</button>; }').toString('base64'),
      });
    }
    if (url.endsWith('/contents/tests')) {
      return Response.json([{ type: 'file', name: 'App.test.tsx', path: 'tests/App.test.tsx' }]);
    }
    if (url.endsWith('/contents/tests/App.test.tsx')) {
      return Response.json({
        type: 'file',
        encoding: 'base64',
        content: Buffer.from('it("renders a heading", () => expect(screen.getByRole("heading")).toBeTruthy());').toString('base64'),
      });
    }
    if (url.endsWith('/contents/.github/workflows')) {
      return Response.json([{ type: 'file', name: 'ci.yml', path: '.github/workflows/ci.yml' }]);
    }
    if (url.endsWith('/contents/.github/workflows/ci.yml')) {
      return Response.json({
        type: 'file',
        encoding: 'base64',
        content: Buffer.from('name: CI\non: [push]\njobs:\n  test:\n    runs-on: ubuntu-latest').toString('base64'),
      });
    }
    throw new Error(`Unexpected request: ${url}`);
  };

  const scan = await scanPublicGitHubRepositories('GitHub: https://github.com/alex/resume-app.', fetcher);
  assert.equal(scan.sources.length, 1);
  assert.equal(scan.sources[0].name, 'resume-app');
  assert.deepEqual(scan.sources[0].documents.map(document => document.name), [
    'README', 'package.json', 'src/App.tsx', 'src/components/Button.tsx', 'tests/App.test.tsx', '.github/workflows/ci.yml',
  ]);
  assert(requests.every(url => new URL(url).hostname === 'api.github.com'));
  assert(requests.every(url => !url.includes('github.com.evil.example')));

  const report = readGitHubAnalysis({
    summary: 'Пример приложения на React.',
    repositories: [
      {
        url: 'https://github.com/ALEX/resume-app/',
        summary: 'Клиентское приложение.',
        distinction: 'Главный экран реализован React-компонентом.',
        distinctionEvidence: 'export function App() { return <main>Resume</main>; }',
        architecture: [{ name: 'Функциональный React-компонент', evidence: 'export function App() { return <main>Resume</main>; }' }],
        practices: [{ name: 'Компонентная архитектура', evidence: 'export function App() { return <main>Resume</main>; }' }],
        engineeringSignals: [{ name: 'CI настроен для push', evidence: 'name: CI on: [push] jobs: test: runs-on: ubuntu-latest' }],
        verificationQuestions: ['Какую часть приложения вы реализовали лично?'],
        skills: [
          { technology: 'React', level: 'working', evidence: '"react":"^19.0.0"' },
          { technology: 'Node.js', level: 'advanced', evidence: 'неподтверждённая цитата' },
        ],
      },
      {
        url: 'https://github.com/other/unscanned',
        summary: 'Не сканировался.',
        practices: [],
        skills: [],
      },
    ],
  }, scan.sources);

  assert.equal(report.status, 'analyzed');
  assert.deepEqual(report.repositories.map(repository => repository.url), ['https://github.com/alex/resume-app']);
  assert.deepEqual(report.repositories[0].skills.map(skill => skill.technology), ['React']);
  assert.deepEqual(report.repositories[0].languages, [
    { name: 'TypeScript', share: 83 },
    { name: 'CSS', share: 17 },
  ]);
  assert.equal(report.repositories[0].stars, 7);
  assert.equal(report.repositories[0].distinction, 'Главный экран реализован React-компонентом.');
  assert.equal(report.repositories[0].distinctionEvidence, 'export function App() { return <main>Resume</main>; }');
  assert.deepEqual(report.repositories[0].architecture.map(item => item.name), ['Функциональный React-компонент']);
  assert.deepEqual(report.repositories[0].practices.map(practice => practice.name), ['Компонентная архитектура']);
  assert.deepEqual(report.repositories[0].engineeringSignals.map(item => item.name), ['CI настроен для push']);
  assert.equal(report.repositories[0].verificationQuestions.length, 1);
  assert.equal(report.repositories[0].skills[0].evidence, '"react":"^19.0.0"');
  const markup = renderToStaticMarkup(createElement(GitHubAnalysisView, { report }));
  assert.match(markup, /Интересное решение/u);
  assert.match(markup, /Главный экран реализован React-компонентом/u);

  const partialReport = readGitHubAnalysis(undefined, scan.sources);
  assert.equal(partialReport.status, 'unavailable');
  assert.equal(partialReport.repositories[0].name, 'resume-app');
  assert.equal(partialReport.repositories[0].languages[0].name, 'TypeScript');
  const partialMarkup = renderToStaticMarkup(createElement(GitHubAnalysisView, { report: partialReport }));
  assert.match(partialMarkup, /Показаны только публичные метаданные проектов/u);
  assert.match(partialMarkup, /resume-app/u);
});

test('does not scan URLs outside github.com and reports missing repositories', async () => {
  let requests = 0;
  const result = await scanPublicGitHubRepositories(
    'GitHub profile: https://github.com.evil.example/alex/project.',
    async () => {
      requests++;
      return Response.json({});
    },
  );
  assert.equal(requests, 0);
  assert.deepEqual(result.sources, []);
  assert.equal(result.message, '');
});

test('accepts www GitHub links and explains empty profiles and inaccessible repositories', async () => {
  const emptyProfile = await scanPublicGitHubRepositories(
    'GitHub: https://www.github.com/alex',
    async () => Response.json([]),
  );
  assert.equal(emptyProfile.message, 'В указанном GitHub-профиле не найдено публичных репозиториев для анализа.');

  const inaccessibleRepository = await scanPublicGitHubRepositories(
    'GitHub: https://www.github.com/alex/private-project',
    async () => new Response(null, { status: 404 }),
  );
  assert.equal(inaccessibleRepository.sources.length, 0);
  assert.match(inaccessibleRepository.message, /не найден либо недоступен публично/u);

  const rateLimitedProfile = await scanPublicGitHubRepositories(
    'GitHub: https://github.com/alex',
    async input => String(input).includes('/users/')
      ? new Response(null, { status: 403 })
      : new Response(null, { status: 404 }),
  );
  assert.match(rateLimitedProfile.message, /ограничил число запросов/u);

  const timedOutProfile = await scanPublicGitHubRepositories(
    'GitHub: https://github.com/alex',
    async () => {
      throw new DOMException('The operation was aborted due to timeout', 'TimeoutError');
    },
  );
  assert.match(timedOutProfile.message, /не ответил вовремя/u);

  const authorizationHeaders: string[] = [];
  await scanPublicGitHubRepositories(
    'GitHub: https://github.com/alex/project',
    async (_input, init) => {
      authorizationHeaders.push(new Headers(init?.headers).get('Authorization') ?? '');
      return new Response(null, { status: 404 });
    },
    'test-token',
  );
  assert.deepEqual(authorizationHeaders, ['Bearer test-token']);
});

test('renders older saved GitHub reports that lack newer detail fields', () => {
  const savedReport = {
    status: 'analyzed',
    summary: '',
    message: '',
    repositories: [{ name: 'legacy-project', url: 'https://github.com/alex/project' }],
  } as unknown as GitHubAnalysis;

  const html = renderToStaticMarkup(createElement(GitHubAnalysisView, { report: savedReport }));
  assert.match(html, /legacy-project/u);
});
