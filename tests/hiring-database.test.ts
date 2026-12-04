import assert from 'node:assert/strict';
import { mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import test from 'node:test';
import { createHash } from 'node:crypto';
import initSqlJs from 'sql.js';
import { HiringDatabase, type HiringApplication, type HiringVacancy } from '../server/hiring/hiring-database.ts';
import { emptyGitHubAnalysis } from '../server/hiring/github-analysis.ts';

test('persists hiring vacancies and applications across database reopen', async () => {
  const directory = mkdtempSync(path.join(tmpdir(), 'cvision-sqlite-'));
  const databasePath = path.join(directory, 'test.sqlite');
  const profilePhoto = 'data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mP8/x8AAwMCAO+jAykAAAAASUVORK5CYII=';
  const resumePdfBase64 = Buffer.from('%PDF-1.7\nresume').toString('base64');
  const vacancy: HiringVacancy = {
    id: 'vacancy-1',
    title: 'Инженер БПЛА',
    companyName: 'Demo',
    companyWebsite: 'https://example.test',
    description: 'Работа с ROS2',
    location: 'Удалённо',
    employmentType: 'Полная занятость',
    salaryRange: '150 000–220 000 ₽',
    requiredCriteria: ['Знание ROS2'],
    preferredCriteria: [],
    structuredRequirements: [{
      sourceText: 'Знание ROS2',
      technology: 'ROS 2',
      minimumYears: null,
      question: 'Расскажите о ROS 2.',
      needsReview: false,
    }],
    createdAt: '2026-11-07T10:00:00.000Z',
    acceptingApplications: true,
  };
  const application: HiringApplication = {
    id: 'application-1',
    vacancyId: vacancy.id,
    candidateName: 'Тестовый кандидат',
    email: 'candidate@example.test',
    candidateRole: 'Инженер БПЛА',
    profileSummary: 'Опыт разработки ПО и работы с ROS2.',
    resumeText: 'Резюме: инженер БПЛА, GitHub: github.com/candidate.',
    profileLinks: [{ label: 'GitHub', url: 'https://github.com/candidate' }],
    githubAnalysis: {
      status: 'analyzed',
      summary: 'Публичный проект с React.',
      message: '',
      repositories: [{
        name: 'resume-app',
        url: 'https://github.com/candidate/resume-app',
        summary: 'Клиентское приложение.',
        defaultBranch: 'main',
        stars: 4,
        updatedAt: '2026-11-07T10:00:00.000Z',
        languages: [{ name: 'TypeScript', share: 100 }],
        architecture: [],
        practices: [{ name: 'Компонентная архитектура', evidence: 'React components are composed from modules.' }],
        engineeringSignals: [],
        verificationQuestions: [],
        skills: [{ technology: 'React', level: 'working', evidence: '"react":"^19.0.0"' }],
      }],
    },
    candidateFeedback: null,
    profilePhoto,
    hasProfilePhoto: true,
    hasResumePdf: true,
    resumePdfBase64,
    questions: ['Сколько лет опыта?'],
    answers: ['7 лет опыта'],
    decision: 'advance',
    explanation: 'Подтверждён минимальный стаж.',
    evidence: [{ criterion: 'Опыт от 5 лет', status: 'confirmed', evidence: '7 лет опыта' }],
    submittedAt: '2026-11-07T10:05:00.000Z',
    consentAt: '2026-11-07T10:00:00.000Z',
    analysisStatus: 'ready',
    reviewedAt: '2026-11-07T11:00:00.000Z',
    durationSeconds: 300,
  };

  try {
    const firstOpen = await HiringDatabase.open(databasePath);
    firstOpen.seedVacancy(vacancy);
    firstOpen.insertApplication(application);
    const updatedVacancy = { ...vacancy, title: 'Старший инженер БПЛА', salaryRange: '200 000–280 000 ₽' };
    assert.equal(firstOpen.updateVacancy(updatedVacancy), true);
    assert.equal(firstOpen.updateVacancy({ ...vacancy, id: 'missing-vacancy' }), false);
    firstOpen.close();

    const secondOpen = await HiringDatabase.open(databasePath);
    assert.deepEqual(secondOpen.getVacancy(vacancy.id), updatedVacancy);
    const storedApplication = secondOpen.listApplications(vacancy.id)[0];
    const expectedApplication = { ...application };
    delete expectedApplication.profilePhoto;
    delete expectedApplication.resumePdfBase64;
    assert.deepEqual(storedApplication, expectedApplication);
    assert.equal(secondOpen.getApplicationPhoto(application.id), profilePhoto);
    assert.equal(secondOpen.getResumePdfBase64(application.id), resumePdfBase64);
    assert.equal(secondOpen.deleteVacancy(vacancy.id), true);
    assert.equal(secondOpen.deleteVacancy(vacancy.id), false);
    assert.equal(secondOpen.getVacancy(vacancy.id), undefined);
    assert.deepEqual(secondOpen.listApplications(vacancy.id), []);
    secondOpen.close();
  } finally {
    rmSync(directory, { recursive: true, force: true });
  }
});

test('adds candidate profile fields to an existing SQLite database without losing applications', async () => {
  const directory = mkdtempSync(path.join(tmpdir(), 'cvision-sqlite-migration-'));
  const databasePath = path.join(directory, 'legacy.sqlite');
  try {
    const SQL = await initSqlJs();
    const legacy = new SQL.Database();
    legacy.run(`
      CREATE TABLE vacancies (
        id TEXT PRIMARY KEY, title TEXT NOT NULL, company_name TEXT NOT NULL,
        description TEXT NOT NULL, required_criteria_json TEXT NOT NULL,
        preferred_criteria_json TEXT NOT NULL, created_at TEXT NOT NULL
      );
      CREATE TABLE applications (
        id TEXT PRIMARY KEY, vacancy_id TEXT NOT NULL, candidate_name TEXT NOT NULL,
        email TEXT NOT NULL, questions_json TEXT NOT NULL, answers_json TEXT NOT NULL,
        decision TEXT NOT NULL, explanation TEXT NOT NULL, evidence_json TEXT NOT NULL,
        submitted_at TEXT NOT NULL, duration_seconds INTEGER NOT NULL
      );
      CREATE INDEX applications_vacancy_submitted ON applications(vacancy_id, submitted_at DESC);
      INSERT INTO vacancies VALUES ('old-vacancy', 'Вакансия', 'Компания', 'Описание', '[]', '[]', '2026-01-01');
      INSERT INTO applications VALUES ('old-application', 'old-vacancy', 'Старый кандидат', 'old@example.test', '[]', '[]', 'advance', 'Решение', '[]', '2026-01-02', 60);
    `);
    writeFileSync(databasePath, legacy.export());
    legacy.close();

    const migrated = await HiringDatabase.open(databasePath);
    const applications = migrated.listApplications('old-vacancy');
    assert.equal(applications.length, 1);
    assert.equal(applications[0].candidateName, 'Старый кандидат');
    assert.equal(applications[0].resumeText, '');
    assert.equal(applications[0].decision, 'advance');
    assert.equal(applications[0].reviewedAt, '');
    assert.equal(applications[0].analysisStatus, 'manual_review');
    assert.deepEqual(applications[0].profileLinks, []);
    assert.equal(applications[0].hasProfilePhoto, false);
    assert.equal(applications[0].hasResumePdf, false);
    assert.equal(applications[0].candidateFeedback, null);
    assert.equal(migrated.getVacancy('old-vacancy')?.companyWebsite, '');
    assert.equal(migrated.getVacancy('old-vacancy')?.location, '');
    assert.equal(migrated.getVacancy('old-vacancy')?.acceptingApplications, true);
    assert.deepEqual(migrated.getVacancy('old-vacancy')?.structuredRequirements, []);
    migrated.close();
  } finally {
    rmSync(directory, { recursive: true, force: true });
  }
});

test('stores one-time candidate invitations and consumes them atomically with a draft', async () => {
  const directory = mkdtempSync(path.join(tmpdir(), 'cvision-invitation-'));
  const databasePath = path.join(directory, 'invitation.sqlite');
  const vacancy: HiringVacancy = {
    id: 'invite-vacancy',
    title: 'Инженер',
    companyName: 'Компания',
    companyWebsite: '',
    description: 'Описание',
    location: '',
    employmentType: '',
    salaryRange: '',
    requiredCriteria: ['Опыт разработки'],
    preferredCriteria: [],
    structuredRequirements: [],
    createdAt: new Date().toISOString(),
    acceptingApplications: true,
  };
  const codeHash = createHash('sha256').update('12345678').digest('hex');
  try {
    const database = await HiringDatabase.open(databasePath);
    database.seedVacancy(vacancy);
    const now = new Date();
    database.insertInvitation(vacancy.id, codeHash, now.toISOString(), new Date(now.getTime() + 86400_000).toISOString());
    assert.deepEqual(database.getInvitation(codeHash, now.toISOString()), { vacancyId: vacancy.id });

    const payload = {
      vacancy,
      candidateName: 'Кандидат',
      email: 'candidate@example.test',
      resumeText: 'Резюме кандидата',
      consentAt: now.toISOString(),
      analysis: {
        candidateRole: '',
        summary: '',
        criteria: [],
        questions: [],
        assisted: false,
        githubAnalysis: emptyGitHubAnalysis(),
      },
      answers: [],
    };
    const firstDraft = {
      id: 'invite-draft-1',
      tokenHash: 'first-token-hash',
      vacancyId: vacancy.id,
      payload,
      expiresAt: new Date(now.getTime() + 86400_000).toISOString(),
    };
    assert.equal(database.saveDraft(firstDraft, codeHash), true);
    assert.equal(database.getInvitation(codeHash, now.toISOString()), undefined);
    assert.equal(database.saveDraft({ ...firstDraft, id: 'invite-draft-2', tokenHash: 'second-token-hash' }, codeHash), false);
    assert.equal(database.getDraft('first-token-hash', now.toISOString())?.id, 'invite-draft-1');
    assert.equal(database.getDraft('second-token-hash', now.toISOString()), undefined);
    assert.equal(database.deleteVacancy(vacancy.id), true);
    assert.equal(database.getDraft('first-token-hash', now.toISOString()), undefined);
    assert.equal(database.getInvitation(codeHash, now.toISOString()), undefined);
    database.close();
  } finally {
    rmSync(directory, { recursive: true, force: true });
  }
});
