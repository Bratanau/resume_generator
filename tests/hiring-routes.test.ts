import assert from 'node:assert/strict';
import { once } from 'node:events';
import { mkdtemp, rm } from 'node:fs/promises';
import { createServer } from 'node:http';
import type { AddressInfo } from 'node:net';
import { tmpdir } from 'node:os';
import path from 'node:path';
import test from 'node:test';
import express from 'express';
import { HiringDatabase } from '../server/hiring/hiring-database.ts';
import { createHiringRouter } from '../server/hiring/hiring-routes.ts';
import type { GitHubRepositorySource } from '../server/hiring/github-analysis.ts';
import type { HiringVacancy, ResumeAnalysis } from '../server/hiring/hiring-types.ts';

test('keeps hiring private, saves applications once and leaves the decision to HR when AI fails', async t => {
  const directory = await mkdtemp(path.join(tmpdir(), 'cvision-routes-'));
  const db = await HiringDatabase.open(path.join(directory, 'audit.sqlite'));
  const criterion = 'От 3 лет опыта разработки на React';
  const contradictoryAnswer = 'У меня нет опыта работы с React. Я 5 лет работал с Java.';
  let failInitialAnalysis = false;
  let omitCriteriaFromInitialAnalysis = false;
  let confirmResumeRequirement = false;
  let confirmGitHubRequirement = false;
  let evaluationCount = 0;
  let feedbackPrompt = '';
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
    async fetchHH(id) {
      assert.equal(id, '123456789');
      return {
        name: 'Инженер',
        description: '<p>Разработка продуктов.</p><h3>Требования:</h3><ul><li>Опыт с React</li></ul>',
        employer: { name: 'HH Company', site_url: 'https://company.example' },
        area: { name: 'Москва' },
        employment: { name: 'Полная занятость' },
        experience: { name: 'От 3 лет' },
        key_skills: [{ name: 'React' }],
        salary: { from: 100000, to: 150000, currency: 'RUR' },
      };
    },
    extractPdf: async () => ({
      text: 'Техническое резюме. Разрабатывал веб-интерфейсы на Vue и JavaScript.',
      photo: profilePhoto,
    }),
    async generate(prompt) {
      if (prompt.startsWith('Проанализируй текст вакансии и два списка работодателя')) {
        const requiredText = prompt.match(/Обязательные требования работодателя: ([^\r\n]*)/u)?.[1] ?? '[]';
        const preferredText = prompt.match(/Желательные требования работодателя: ([^\r\n]*)/u)?.[1] ?? '[]';
        const requiredCriteria = JSON.parse(requiredText) as string[];
        const preferredCriteria = JSON.parse(preferredText) as string[];
        const sourceCriteria = requiredCriteria.length
          ? requiredCriteria
          : prompt.includes('Требуется знание ROS2 не менее пяти лет.')
            ? ['Знание ROS2 не менее пяти лет']
            : [];
        return {
          required: sourceCriteria.map(sourceText => {
            const react = /react/iu.test(sourceText);
            const ros2 = /ros\s*2/iu.test(sourceText);
            return {
              sourceText,
              normalizedText: react ? 'React — от 3 лет' : ros2 ? 'ROS 2 — от 5 лет' : sourceText,
              technology: react ? 'React' : ros2 ? 'ROS 2' : sourceText,
              minimumYears: react ? 3 : ros2 ? 5 : null,
              question: react ? 'Сколько лет вы применяете React?' : ros2 ? 'Сколько лет вы применяете ROS 2?' : `Расскажите о ${sourceText}.`,
              needsReview: false,
            };
          }),
          preferred: preferredCriteria,
        };
      }
      if (prompt.startsWith('Сопоставь резюме')) {
        if (failInitialAnalysis) throw new Error('test outage');
        if (omitCriteriaFromInitialAnalysis) {
          return {
            candidateRole: 'Frontend',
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
        return {
          candidateRole: 'Frontend',
          criteria: [confirmGitHubRequirement
            ? { criterionIndex: 0, status: 'confirmed', evidenceSource: 'github', evidence: '"react":"^19.0.0"' }
            : confirmResumeRequirement
            ? { criterionIndex: 0, status: 'confirmed', evidence: 'Пять лет коммерческого опыта разработки интерфейсов на React.' }
            : { criterionIndex: 0, status: 'not_confirmed', question: 'Сколько лет вы разрабатывали на React?' }],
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
      if (prompt.startsWith('Подготовь обратную связь кандидату')) {
        feedbackPrompt = prompt;
        return {
          summary: 'Есть релевантный опыт, уточните детали вклада.',
          strengths: ['В резюме есть опыт разработки.'],
          missingInformation: ['Не указаны примеры использования React в проектах.'],
          resumeSuggestions: ['Добавьте конкретные результаты работы.'],
          githubSuggestions: ['Опишите проект app и укажите свой реальный вклад.'],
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
  await request('/vacancies/import-hh', 'POST', 401, { url: 'https://hh.ru/vacancy/123456789' });
  await request('/session', 'POST', 401, { password: 'wrong-password' });
  const session = await request('/session', 'POST', 200, { password: 'test-password' });
  assert.match(session.headers.get('set-cookie') ?? '', /HttpOnly; SameSite=Strict/u);
  cookie = session.headers.get('set-cookie')!.split(';')[0];
  const rejectedCriterion = await request('/vacancies', 'POST', 422, {
    ...vacancyPayload,
    requiredCriteria: ['Возраст до 35 лет'],
  });
  assert.match(rejectedCriterion.body.error, /Возраст до 35 лет/u);
  const importedHH = await request('/vacancies/import-hh', 'POST', 200, { url: 'https://spb.hh.ru/vacancy/123456789' });
  assert.equal(importedHH.body.vacancy.title, 'Инженер');
  assert.equal(importedHH.body.vacancy.companyWebsite, 'https://company.example/');
  assert(importedHH.body.vacancy.requiredCriteria.includes('React — от 3 лет'));
  assert(importedHH.body.vacancy.structuredRequirements.length > 0);
  const normalizedPreview = await request('/vacancies/normalize-requirements', 'POST', 200, {
    title: 'Инженер ROS2',
    description: 'Требуется знание ROS2 не менее пяти лет.',
    requiredCriteria: [],
    preferredCriteria: [],
  });
  assert.deepEqual(normalizedPreview.body.requiredCriteria, ['ROS 2 — от 5 лет']);
  assert.equal(normalizedPreview.body.assisted, true);
  const result = await request('/vacancies', 'POST', 201, vacancyPayload);
  const vacancy: HiringVacancy = result.body.vacancy;
  assert.equal(vacancy.structuredRequirements[0].technology, 'React');
  assert.equal(vacancy.structuredRequirements[0].minimumYears, 3);
  const manualCriteria = Array.from({ length: 13 }, (_value, index) => `Навык ${index + 1}`);
  const expandedVacancy = await request('/vacancies', 'POST', 201, { ...vacancyPayload, requiredCriteria: manualCriteria });
  assert.equal(expandedVacancy.body.vacancy.requiredCriteria.length, 13);
  cookie = '';
  await request('/vacancies/' + expandedVacancy.body.vacancy.id, 'DELETE', 401);
  cookie = session.headers.get('set-cookie')!.split(';')[0];
  await request('/vacancies/' + expandedVacancy.body.vacancy.id, 'DELETE', 200);
  await request('/public/vacancies/' + expandedVacancy.body.vacancy.id, 'GET', 404);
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
  omitCriteriaFromInitialAnalysis = true;
  const partialAnalysis = await request('/analyze', 'POST', 201, {
    ...candidate,
    invitationCode: undefined,
    consent: true,
  });
  assert.equal(partialAnalysis.body.draft.analysis.assisted, false);
  assert.equal(partialAnalysis.body.draft.analysis.githubAnalysis.status, 'analyzed');
  assert.equal(partialAnalysis.body.draft.analysis.questions.length, 1);
  omitCriteriaFromInitialAnalysis = false;
  const feedback = await request('/candidate-feedback', 'POST', 200, undefined, draft.token);
  assert.equal(feedback.body.feedback.githubSuggestions[0], 'Опишите проект app и укажите свой реальный вклад.');
  assert(!feedbackPrompt.includes('candidate@example.test'));
  assert(!feedbackPrompt.includes('Кандидат Тестовый'));
  assert(!feedbackPrompt.includes('+7 (999) 123-45-67'));
  await request('/public/invitations/lookup', 'POST', 404, { code: invitation.body.code });
  assert(!('resumeText' in draft.draft));
  await request('/draft', 'GET', 404);
  await request('/draft', 'PATCH', 200, { answers: [contradictoryAnswer] }, draft.token);
  const restored = await request('/draft', 'GET', 200, undefined, draft.token);
  assert.deepEqual(restored.body.draft.answers, [contradictoryAnswer]);

  confirmResumeRequirement = true;
  const confirmedResume = 'Пять лет коммерческого опыта разработки интерфейсов на React. Работал над продуктовыми проектами и поддерживал приложение.';
  const confirmedDraft = await request('/analyze', 'POST', 201, {
    ...candidate,
    invitationCode: undefined,
    resumeText: confirmedResume,
    pdfBase64: undefined,
    consent: true,
  });
  assert.equal(confirmedDraft.body.draft.analysis.criteria[0].status, 'confirmed');
  assert.equal(confirmedDraft.body.draft.analysis.criteria[0].evidence, 'Пять лет коммерческого опыта разработки интерфейсов на React.');
  assert.equal(confirmedDraft.body.draft.analysis.criteria[0].source, 'resume');
  assert.deepEqual(confirmedDraft.body.draft.analysis.questions, []);
  confirmResumeRequirement = false;
  confirmGitHubRequirement = true;
  const githubConfirmed = await request('/analyze', 'POST', 201, {
    ...candidate,
    invitationCode: undefined,
    consent: true,
  });
  assert.equal(githubConfirmed.body.draft.analysis.criteria[0].status, 'confirmed');
  assert.equal(githubConfirmed.body.draft.analysis.criteria[0].source, 'github');
  assert.equal(githubConfirmed.body.draft.analysis.criteria[0].sourceLabel, 'app · package.json');
  confirmGitHubRequirement = false;

  cookie = hrCookie;
  await request('/vacancies/' + vacancy.id, 'PUT', 200, { ...vacancyPayload, requiredCriteria: ['Обновлённое требование'] });
  cookie = '';
  const submitted = await request('/submit', 'POST', 201, { answers: [contradictoryAnswer] }, draft.token);
  assert.deepEqual(Object.keys(submitted.body.receipt).sort(), ['candidateFeedback', 'decision', 'explanation', 'id']);
  assert.equal(submitted.body.receipt.decision, null);
  assert.deepEqual(submitted.body.receipt.candidateFeedback, feedback.body.feedback);
  const id = submitted.body.receipt.id;
  assert.equal(db.getApplication(id)?.analysisStatus, 'pending');
  assert.equal(db.getApplication(id)?.githubAnalysis.repositories[0].skills[0].evidence, '"react":"^19.0.0"');
  assert.equal(db.getApplication(id)?.hasProfilePhoto, true);
  assert.equal(db.getApplication(id)?.hasResumePdf, true);
  assert.deepEqual(db.getApplication(id)?.candidateFeedback, feedback.body.feedback);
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
  assert.deepEqual((await request('/candidate-feedback', 'POST', 200, undefined, draft.token)).body.feedback, feedback.body.feedback);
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

test('asks normalized questions and explains unavailable AI features when YandexGPT is not configured', async t => {
  const directory = await mkdtemp(path.join(tmpdir(), 'cvision-no-ai-'));
  const db = await HiringDatabase.open(path.join(directory, 'audit.sqlite'));
  db.insertVacancy({
    id: 'legacy-vacancy',
    title: 'Инженер ROS',
    companyName: 'Компания',
    companyWebsite: '',
    description: 'Разработка робототехнических систем.',
    location: '',
    employmentType: '',
    salaryRange: '',
    requiredCriteria: ['Зание рос2 не менее пяти лет', 'Умение работать в команде'],
    preferredCriteria: [],
    structuredRequirements: [],
    createdAt: new Date().toISOString(),
    acceptingApplications: true,
  });

  const app = express();
  app.use(express.json());
  app.use('/api/hiring', createHiringRouter({
    database: db,
    demoMode: false,
    hrPassword: 'test-password',
    secureCookie: false,
    extractPdf: async () => ({ text: '' }),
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
  const response = await fetch(base + '/analyze', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({
      vacancyId: 'legacy-vacancy',
      candidateName: 'Тестовый кандидат',
      email: 'candidate@example.test',
      resumeText: 'Разрабатывал ПО для робототехнических систем. GitHub: https://github.com/candidate/project',
      consent: true,
    }),
  });
  assert.equal(response.status, 201);
  const { token, draft } = await response.json() as {
    token: string;
    draft: { analysis: ResumeAnalysis };
  };
  assert.equal(draft.analysis.assisted, false);
  assert.equal(draft.analysis.questions.length, 2);
  assert.match(draft.analysis.questions[0], /ROS 2/u);
  assert.doesNotMatch(draft.analysis.questions[0], /зание|рос2/iu);
  assert.match(draft.analysis.questions[1], /команде/u);
  assert.match(draft.analysis.githubAnalysis.message, /YandexGPT/u);

  const feedback = await fetch(base + '/candidate-feedback', {
    method: 'POST',
    headers: { Authorization: `Bearer ${token}` },
  });
  assert.equal(feedback.status, 503);
  assert.match((await feedback.json() as { error: string }).error, /AI-анализ не настроен/u);

  db.insertVacancy({
    id: 'four-question-vacancy',
    title: 'Разработчик',
    companyName: 'Компания',
    companyWebsite: '',
    description: 'Создание программных продуктов.',
    location: '',
    employmentType: '',
    salaryRange: '',
    requiredCriteria: ['Знание React', 'Знание Python', 'Знание Docker', 'Знание PostgreSQL'],
    preferredCriteria: [],
    structuredRequirements: [],
    createdAt: new Date().toISOString(),
    acceptingApplications: true,
  });
  const manyQuestionsResponse = await fetch(base + '/analyze', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({
      vacancyId: 'four-question-vacancy',
      candidateName: 'Тестовый кандидат',
      email: 'candidate@example.test',
      resumeText: 'Разрабатывал и запускал веб-приложения в небольшой продуктовой команде.',
      consent: true,
    }),
  });
  assert.equal(manyQuestionsResponse.status, 201);
  const manyQuestionsDraft = await manyQuestionsResponse.json() as {
    token: string;
    draft: { analysis: ResumeAnalysis; answers: string[]; skippedQuestions: boolean[] };
  };
  assert.equal(manyQuestionsDraft.draft.analysis.questions.length, 4);
  assert.deepEqual(manyQuestionsDraft.draft.skippedQuestions, [false, false, false, false]);

  const answers = ['Использовал React для интерфейса продукта.', '', '', ''];
  const auth = { Authorization: `Bearer ${manyQuestionsDraft.token}`, 'Content-Type': 'application/json' };
  const invalidSubmit = await fetch(base + '/submit', {
    method: 'POST',
    headers: auth,
    body: JSON.stringify({ answers }),
  });
  assert.equal(invalidSubmit.status, 422);

  const skipState = [false, true, true, true];
  const savedSkip = await fetch(base + '/draft', {
    method: 'PATCH',
    headers: auth,
    body: JSON.stringify({ answers, skippedQuestions: skipState }),
  });
  assert.equal(savedSkip.status, 200);
  const restoredDraft = await fetch(base + '/draft', { headers: { Authorization: `Bearer ${manyQuestionsDraft.token}` } });
  assert.deepEqual((await restoredDraft.json() as { draft: { skippedQuestions: boolean[] } }).draft.skippedQuestions, skipState);
  const submittedSkip = await fetch(base + '/submit', {
    method: 'POST',
    headers: auth,
    body: JSON.stringify({ answers }),
  });
  assert.equal(submittedSkip.status, 201);
  const submittedId = (await submittedSkip.json() as { receipt: { id: string } }).receipt.id;
  const savedApplication = db.getApplication(submittedId);
  assert.deepEqual(savedApplication?.answers, answers);
  assert.equal(savedApplication?.evidence[0].source, 'answer');
  assert.equal(savedApplication?.evidence[0].question, manyQuestionsDraft.draft.analysis.questions[0]);
  assert.equal(savedApplication?.evidence[0].answer, answers[0]);
  assert.equal(savedApplication?.evidence[1].answer, '');
});
