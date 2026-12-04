import assert from 'node:assert/strict';
import { once } from 'node:events';
import { mkdtemp, rm } from 'node:fs/promises';
import { createServer } from 'node:http';
import type { AddressInfo } from 'node:net';
import { tmpdir } from 'node:os';
import path from 'node:path';
import test from 'node:test';
import express from 'express';
import { HiringDatabase } from '../hiring-database.ts';
import { createHiringRouter } from '../hiring-routes.ts';
import type { GitHubRepositorySource } from '../github-analysis.ts';
import type { HiringVacancy } from '../hiring-types.ts';

test('keeps hiring private, saves applications once and leaves the decision to HR when AI fails', async t => {
  const directory = await mkdtemp(path.join(tmpdir(), 'cvision-routes-'));
  const db = await HiringDatabase.open(path.join(directory, 'audit.sqlite'));
  const criterion = 'От 3 лет опыта разработки на React';
  const contradictoryAnswer = 'У меня нет опыта работы с React. Я 5 лет работал с Java.';
  let failInitialAnalysis = false;
  let evaluationCount = 0;
  let finishEvaluation!: (value: Record<string, unknown>) => void;
  let failEvaluation!: (error: Error) => void;
  const githubUrl = 'https://github.com/candidate/app';
  const githubSource: GitHubRepositorySource = {
    name: 'app',
    url: githubUrl,
    description: 'Public demo',
    language: 'TypeScript',
    defaultBranch: 'main',
    stars: 2,
    updatedAt: '2026-12-01T10:00:00Z',
    languageStats: { TypeScript: 100 },
    topics: ['react'],
    documents: [{ name: 'package.json', content: '{"dependencies":{"react":"^19.0.0"}}' }],
  };
  const profilePhoto = 'data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mP8/x8AAwMCAO+jAykAAAAASUVORK5CYII=';
  const resumePdfBase64 = Buffer.from('%PDF-1.7\nresume').toString('base64');

  const app = express();
  app.use(express.json());
  app.use('/api/hiring', createHiringRouter({
    database: db,
    demoMode: false,
    hrPassword: 'test-password',
    secureCookie: false,
    extractPdf: async () => ({
      text: 'Техническое резюме. Разрабатывал веб-интерфейсы на Vue и JavaScript.',
      photo: profilePhoto,
    }),
    async generate(prompt) {
      if (prompt.startsWith('Подготовь')) {
        if (failInitialAnalysis) throw new Error('test outage');
        return {
          candidateRole: 'Frontend',
          criteria: [{ criterionIndex: 0, status: 'not_confirmed', question: 'Сколько лет вы разрабатывали на React?' }],
          githubAnalysis: {
            summary: 'Публичный проект с React.',
            repositories: [{
              url: githubUrl,
              summary: 'Клиентское приложение.',
              practices: [],
              skills: [{ technology: 'React', level: 'working', evidence: '"react":"^19.0.0"' }],
            }],
          },
        };
      }
      evaluationCount++;
      assert(prompt.includes(criterion), 'assessment uses the original version of the vacancy');
      return new Promise((resolve, reject) => {
        finishEvaluation = resolve;
        failEvaluation = reject;
      });
    },
    async scanGitHub() {
      return { sources: [githubSource], message: '' };
    },
  }));
  const server = createServer(app);
  t.after(async () => {
    if (server.listening) await new Promise<void>(resolve => server.close(() => resolve()));
    db.close();
    await rm(directory, { recursive: true, force: true });
  });
  server.listen(0, '127.0.0.1');
  await once(server, 'listening');
  const base = `http://127.0.0.1:${(server.address() as AddressInfo).port}/api/hiring`;
  let cookie = '';
  async function request(route: string, method: string, expected: number, body?: unknown, token?: string) {
    const response = await fetch(base + route, {
      method,
      signal: AbortSignal.timeout(6000),
      headers: {
        ...(body !== undefined ? { 'Content-Type': 'application/json' } : {}),
        ...(cookie ? { Cookie: cookie } : {}),
        ...(token ? { Authorization: 'Bearer ' + token } : {}),
      },
      body: body === undefined ? undefined : JSON.stringify(body),
    });
    const parsed = await response.json();
    assert.equal(response.status, expected, JSON.stringify(parsed));
    return { body: parsed, headers: response.headers };
  }

  const vacancyPayload = { title: 'Frontend', description: 'Веб-интерфейсы', requiredCriteria: [criterion] };
  const sessionInfo = await request('/session', 'GET', 200);
  assert.equal(sessionInfo.body.githubAnalysisEnabled, true);
  await request('/vacancies', 'GET', 401);
  await request('/vacancies', 'POST', 401, vacancyPayload);
  await request('/session', 'POST', 401, { password: 'wrong-password' });
  const session = await request('/session', 'POST', 200, { password: 'test-password' });
  assert.match(session.headers.get('set-cookie') ?? '', /HttpOnly; SameSite=Strict/u);
  cookie = session.headers.get('set-cookie')!.split(';')[0];
  const result = await request('/vacancies', 'POST', 201, vacancyPayload);
  const vacancy: HiringVacancy = result.body.vacancy;
  const hrCookie = cookie;
  cookie = '';
  await request(`/vacancies/${vacancy.id}/invitations`, 'POST', 401);
  cookie = hrCookie;
  const invitation = await request(`/vacancies/${vacancy.id}/invitations`, 'POST', 201, {});
  assert.match(invitation.body.code, /^\d{8}$/u);
  cookie = '';
  await request('/applications/' + vacancy.id, 'GET', 401);
  await request('/public/vacancies/' + vacancy.id, 'GET', 200);
  const invitationLookup = await request('/public/invitations/lookup', 'POST', 200, { code: invitation.body.code });
  assert.equal(invitationLookup.body.vacancy.id, vacancy.id);
  await request('/public/invitations/lookup', 'POST', 422, { code: '123' });
  const candidate = {
    vacancyId: vacancy.id,
    invitationCode: invitation.body.code,
    candidateName: 'Кандидат Тестовый',
    email: 'test@example.test',
    resumeText: `Разрабатывал веб-интерфейсы внутренних инструментов и работал с командой. GitHub: ${githubUrl}`,
    pdfBase64: resumePdfBase64,
  };
  await request('/analyze', 'POST', 422, candidate);
  const { body: draft } = await request('/analyze', 'POST', 201, { ...candidate, consent: true });
  assert.equal(draft.draft.analysis.questions.length, 1);
  assert.equal(draft.draft.analysis.assisted, true);
  assert.equal(draft.draft.analysis.githubAnalysis.status, 'analyzed');
  assert.equal(draft.draft.analysis.githubAnalysis.repositories[0].skills[0].technology, 'React');
  await request('/public/invitations/lookup', 'POST', 404, { code: invitation.body.code });
  assert(!('resumeText' in draft.draft));
  await request('/draft', 'GET', 404);
  await request('/draft', 'PATCH', 200, { answers: [contradictoryAnswer] }, draft.token);
  const restored = await request('/draft', 'GET', 200, undefined, draft.token);
  assert.deepEqual(restored.body.draft.answers, [contradictoryAnswer]);

  cookie = hrCookie;
  await request('/vacancies/' + vacancy.id, 'PUT', 200, { ...vacancyPayload, requiredCriteria: ['Обновлённое требование'] });
  cookie = '';
  const submitted = await request('/submit', 'POST', 201, { answers: [contradictoryAnswer] }, draft.token);
  assert.deepEqual(Object.keys(submitted.body.receipt).sort(), ['decision', 'explanation', 'id']);
  assert.equal(submitted.body.receipt.decision, null);
  const id = submitted.body.receipt.id;
  assert.equal(db.getApplication(id)?.analysisStatus, 'pending');
  assert.equal(db.getApplication(id)?.githubAnalysis.repositories[0].skills[0].evidence, '"react":"^19.0.0"');
  assert.equal(db.getApplication(id)?.hasProfilePhoto, true);
  assert.equal(db.getApplication(id)?.hasResumePdf, true);
  assert(!('resumePdfBase64' in db.getApplication(id)!));
  await request(`/applications/${id}/resume.pdf`, 'GET', 401);
  await request(`/applications/${id}/photo`, 'GET', 401);
  cookie = hrCookie;
  const applicationList = await request('/applications/' + vacancy.id, 'GET', 200);
  assert.equal(applicationList.body.applications[0].hasProfilePhoto, true);
  assert.equal(applicationList.body.applications[0].hasResumePdf, true);
  assert(!('resumePdfBase64' in applicationList.body.applications[0]));
  assert(!('profilePhoto' in applicationList.body.applications[0]));
  const pdfResponse = await fetch(base + `/applications/${id}/resume.pdf`, {
    headers: { Cookie: hrCookie },
  });
  assert.equal(pdfResponse.status, 200);
  assert.equal(pdfResponse.headers.get('content-type'), 'application/pdf');
  assert.equal(Buffer.from(await pdfResponse.arrayBuffer()).toString('base64'), resumePdfBase64);
  const photoResponse = await fetch(base + `/applications/${id}/photo`, {
    headers: { Cookie: hrCookie },
  });
  assert.equal(photoResponse.status, 200);
  assert.equal(photoResponse.headers.get('content-type'), 'image/png');
  assert(Buffer.from(await photoResponse.arrayBuffer()).subarray(0, 8).equals(Buffer.from([137, 80, 78, 71, 13, 10, 26, 10])));
  cookie = '';
  const repeated = await request('/submit', 'POST', 200, { answers: [contradictoryAnswer] }, draft.token);
  assert.equal(repeated.body.receipt.id, id);
  assert.equal(evaluationCount, 1);

  finishEvaluation({ evidence: [{ criterionIndex: 0, status: 'confirmed', evidence: 'Я 5 лет работал с React.' }] });
  await new Promise(resolve => setImmediate(resolve));
  assert.equal(db.getApplication(id)?.evidence[0].status, 'not_confirmed');
  assert.equal(db.getApplication(id)?.decision, null);
  await request('/applications/' + id + '/review', 'PATCH', 401, { decision: 'reject', explanation: 'Комментарий' });

  cookie = hrCookie;
  await request('/applications/' + id + '/review', 'PATCH', 200, { decision: 'reject', explanation: 'Уточнили опыт, отбор завершён.' });
  cookie = '';
  const reviewed = await request('/draft', 'GET', 200, undefined, draft.token);
  assert.equal(reviewed.body.receipt.decision, 'reject');
  assert.equal(reviewed.body.receipt.explanation, 'Уточнили опыт, отбор завершён.');

  cookie = hrCookie;
  await request('/vacancies/' + vacancy.id, 'PUT', 200, vacancyPayload);
  cookie = '';
  failInitialAnalysis = true;
  const { body: fallback } = await request('/analyze', 'POST', 201, { ...candidate, invitationCode: undefined, consent: true });
  assert.equal(fallback.draft.analysis.assisted, false);
  assert.match(fallback.draft.analysis.questions[0], /React/u);
  const second = await request('/submit', 'POST', 201, { answers: [contradictoryAnswer] }, fallback.token);
  failEvaluation(new Error('test outage'));
  await new Promise(resolve => setImmediate(resolve));
  assert.equal(db.getApplication(second.body.receipt.id)?.analysisStatus, 'manual_review');
  assert.deepEqual(db.getApplication(second.body.receipt.id)?.answers, [contradictoryAnswer]);

  cookie = hrCookie;
  await request('/vacancies/' + vacancy.id, 'PATCH', 200, { acceptingApplications: false });
  await request('/session', 'DELETE', 200);
  await request('/applications/' + vacancy.id, 'GET', 401);
  cookie = '';
  await request('/analyze', 'POST', 409, { ...candidate, invitationCode: undefined, consent: true });
  const publicClosed = await request('/public/vacancies/' + vacancy.id, 'GET', 200);
  assert.equal(publicClosed.body.vacancy.acceptingApplications, false);
  db.purgeExpired(new Date(Date.now() + 31 * 86400_000).toISOString());
  await request('/draft', 'GET', 404, undefined, draft.token);
  assert.equal(db.listApplications(vacancy.id).length, 0);
});
