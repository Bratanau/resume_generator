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

  const app = express();
  app.use(express.json());
  app.use('/api/hiring', createHiringRouter({
    database: db,
    demoMode: false,
    hrPassword: 'test-password',
    secureCookie: false,
    extractPdf: async () => 'Техническое резюме. Разрабатывал веб-интерфейсы на Vue и JavaScript.',
    async generate(prompt) {
      if (prompt.startsWith('Подготовь')) {
        if (failInitialAnalysis) throw new Error('test outage');
        return { candidateRole: 'Frontend', criteria: [{ criterionIndex: 0, status: 'not_confirmed', question: 'Сколько лет вы разрабатывали на React?' }] };
      }
      evaluationCount++;
      assert(prompt.includes(criterion), 'assessment uses the original version of the vacancy');
      return new Promise((resolve, reject) => {
        finishEvaluation = resolve;
        failEvaluation = reject;
      });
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
  await request('/applications/' + vacancy.id, 'GET', 401);
  await request('/public/vacancies/' + vacancy.id, 'GET', 200);
  const candidate = {
    vacancyId: vacancy.id,
    candidateName: 'Кандидат Тестовый',
    email: 'test@example.test',
    resumeText: 'Разрабатывал веб-интерфейсы внутренних инструментов и работал с командой.',
  };
  await request('/analyze', 'POST', 422, candidate);
  const { body: draft } = await request('/analyze', 'POST', 201, { ...candidate, consent: true });
  assert.equal(draft.draft.analysis.questions.length, 1);
  assert.equal(draft.draft.analysis.assisted, true);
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
  const { body: fallback } = await request('/analyze', 'POST', 201, { ...candidate, consent: true });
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
  await request('/analyze', 'POST', 409, { ...candidate, consent: true });
  const publicClosed = await request('/public/vacancies/' + vacancy.id, 'GET', 200);
  assert.equal(publicClosed.body.vacancy.acceptingApplications, false);
  db.purgeExpired(new Date(Date.now() + 31 * 86400_000).toISOString());
  await request('/draft', 'GET', 404, undefined, draft.token);
  assert.equal(db.listApplications(vacancy.id).length, 0);
});
