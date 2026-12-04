import { existsSync, mkdirSync, readFileSync, renameSync, unlinkSync, writeFileSync } from 'node:fs';
import { createRequire } from 'node:module';
import path from 'node:path';
import initSqlJs, { type Database as SqlDatabase, type SqlJsStatic } from 'sql.js';
import { emptyGitHubAnalysis } from './github-analysis.ts';
import type { AnalysisStatus, CandidateDraft, CandidateFeedback, DraftPayload, HiringApplication, HiringDecision, HiringEvidence, HiringVacancy } from './hiring-types.ts';

export type { HiringApplication, HiringVacancy } from './hiring-types.ts';

const require = createRequire(import.meta.url);
type Params = (string | number | null)[];
type Row = Record<string, unknown>;

const applicationSchema = `
  CREATE TABLE applications (
    id TEXT PRIMARY KEY,
    vacancy_id TEXT NOT NULL REFERENCES vacancies(id),
    candidate_name TEXT NOT NULL,
    email TEXT NOT NULL,
    questions_json TEXT NOT NULL,
    answers_json TEXT NOT NULL,
    decision TEXT CHECK (decision IN ('advance', 'reject')),
    explanation TEXT NOT NULL,
    evidence_json TEXT NOT NULL,
    submitted_at TEXT NOT NULL,
    duration_seconds INTEGER NOT NULL,
    candidate_role TEXT NOT NULL DEFAULT '',
    profile_summary TEXT NOT NULL DEFAULT '',
    resume_text TEXT NOT NULL DEFAULT '',
    profile_links_json TEXT NOT NULL DEFAULT '[]',
    github_analysis_json TEXT NOT NULL DEFAULT '{"status":"not_found","summary":"","message":"","repositories":[]}',
    profile_photo TEXT NOT NULL DEFAULT '',
    resume_pdf_base64 TEXT NOT NULL DEFAULT '',
    analysis_status TEXT NOT NULL DEFAULT 'manual_review',
    reviewed_at TEXT NOT NULL DEFAULT '',
    consent_at TEXT NOT NULL DEFAULT '',
    candidate_feedback_json TEXT NOT NULL DEFAULT 'null'
  );
`;

function vacancyFromRow(row: Row): HiringVacancy {
  return {
    id: String(row.id),
    title: String(row.title),
    companyName: String(row.company_name),
    companyWebsite: String(row.company_website),
    description: String(row.description),
    location: String(row.location),
    employmentType: String(row.employment_type),
    salaryRange: String(row.salary_range),
    requiredCriteria: JSON.parse(String(row.required_criteria_json)),
    preferredCriteria: JSON.parse(String(row.preferred_criteria_json)),
    structuredRequirements: JSON.parse(String(row.structured_requirements_json ?? '[]')),
    createdAt: String(row.created_at),
    acceptingApplications: row.accepting_applications === 1,
  };
}

function applicationFromRow(row: Row): HiringApplication {
  return {
    id: String(row.id),
    vacancyId: String(row.vacancy_id),
    candidateName: String(row.candidate_name),
    email: String(row.email),
    candidateRole: String(row.candidate_role),
    profileSummary: String(row.profile_summary),
    resumeText: String(row.resume_text),
    profileLinks: JSON.parse(String(row.profile_links_json)),
    githubAnalysis: JSON.parse(String(row.github_analysis_json ?? JSON.stringify(emptyGitHubAnalysis()))),
    candidateFeedback: JSON.parse(String(row.candidate_feedback_json ?? 'null')),
    hasProfilePhoto: Boolean(row.profile_photo && String(row.profile_photo)),
    hasResumePdf: Boolean(row.resume_pdf_base64 && String(row.resume_pdf_base64)),
    questions: JSON.parse(String(row.questions_json)),
    answers: JSON.parse(String(row.answers_json)),
    decision: row.decision as HiringDecision | null,
    explanation: String(row.explanation),
    evidence: JSON.parse(String(row.evidence_json)),
    analysisStatus: row.analysis_status as AnalysisStatus,
    reviewedAt: String(row.reviewed_at),
    submittedAt: String(row.submitted_at),
    consentAt: String(row.consent_at),
    durationSeconds: Number(row.duration_seconds),
  };
}

export class HiringDatabase {
  private constructor(
    private database: SqlDatabase,
    private readonly SQL: SqlJsStatic,
    readonly filePath: string,
  ) {}

  static async open(filePath: string): Promise<HiringDatabase> {
    const resolvedPath = path.resolve(filePath);
    mkdirSync(path.dirname(resolvedPath), { recursive: true });
    const SQL = await initSqlJs({
      locateFile: filename => path.join(path.dirname(require.resolve('sql.js')), filename),
    });
    const database = new SQL.Database(existsSync(resolvedPath) ? readFileSync(resolvedPath) : undefined);
    const store = new HiringDatabase(database, SQL, resolvedPath);
    database.run('PRAGMA foreign_keys = ON; PRAGMA secure_delete = ON;');
    store.migrate();
    return store;
  }

  private migrate(): void {
    this.change(() => {
      this.database.run(`
        CREATE TABLE IF NOT EXISTS vacancies (
          id TEXT PRIMARY KEY,
          title TEXT NOT NULL,
          company_name TEXT NOT NULL,
          description TEXT NOT NULL,
          required_criteria_json TEXT NOT NULL,
          preferred_criteria_json TEXT NOT NULL,
          created_at TEXT NOT NULL
        );
      `);
      const vacancyColumns = new Set(this.rows('PRAGMA table_info(vacancies)').map(row => row.name));
      for (const [column, definition] of [
        ['company_website', "TEXT NOT NULL DEFAULT ''"],
        ['location', "TEXT NOT NULL DEFAULT ''"],
        ['employment_type', "TEXT NOT NULL DEFAULT ''"],
        ['salary_range', "TEXT NOT NULL DEFAULT ''"],
        ['accepting_applications', 'INTEGER NOT NULL DEFAULT 1'],
        ['structured_requirements_json', "TEXT NOT NULL DEFAULT '[]'"],
      ]) {
        if (!vacancyColumns.has(column)) this.database.run(`ALTER TABLE vacancies ADD COLUMN ${column} ${definition}`);
      }

      const columns = this.rows('PRAGMA table_info(applications)');
      if (!columns.length) {
        this.database.run(applicationSchema);
      } else if (!columns.some(row => row.name === 'reviewed_at')) {
        const previousColumns = new Set(columns.map(row => row.name));
        const optionalFields = [
          'candidate_role', 'profile_summary', 'resume_text', 'profile_links_json',
          'github_analysis_json', 'profile_photo', 'resume_pdf_base64',
        ]
          .filter(column => previousColumns.has(column));
        const fields = [
          'id', 'vacancy_id', 'candidate_name', 'email', 'questions_json', 'answers_json',
          'decision', 'explanation', 'evidence_json', 'submitted_at', 'duration_seconds',
          ...optionalFields,
        ].join(', ');
        this.database.run(`ALTER TABLE applications RENAME TO applications_before_mvp;
          ${applicationSchema}
          INSERT INTO applications (${fields}) SELECT ${fields} FROM applications_before_mvp;
          DROP TABLE applications_before_mvp;`);
      }
      const applicationColumns = new Set(this.rows('PRAGMA table_info(applications)').map(row => row.name));
      if (!applicationColumns.has('github_analysis_json')) {
        this.database.run(`ALTER TABLE applications ADD COLUMN github_analysis_json TEXT NOT NULL DEFAULT '{"status":"not_found","summary":"","message":"","repositories":[]}'`);
      }
      if (!applicationColumns.has('resume_pdf_base64')) {
        this.database.run("ALTER TABLE applications ADD COLUMN resume_pdf_base64 TEXT NOT NULL DEFAULT ''");
      }
      if (!applicationColumns.has('candidate_feedback_json')) {
        this.database.run("ALTER TABLE applications ADD COLUMN candidate_feedback_json TEXT NOT NULL DEFAULT 'null'");
      }

      this.database.run(`
        CREATE INDEX IF NOT EXISTS applications_vacancy_submitted
          ON applications(vacancy_id, submitted_at DESC);
        CREATE TABLE IF NOT EXISTS application_drafts (
          id TEXT PRIMARY KEY,
          token_hash TEXT NOT NULL UNIQUE,
          vacancy_id TEXT NOT NULL REFERENCES vacancies(id),
          payload_json TEXT,
          expires_at TEXT NOT NULL
        );
        CREATE INDEX IF NOT EXISTS draft_expiry ON application_drafts(expires_at);
        CREATE TABLE IF NOT EXISTS candidate_invitations (
          code_hash TEXT PRIMARY KEY,
          vacancy_id TEXT NOT NULL REFERENCES vacancies(id),
          created_at TEXT NOT NULL,
          expires_at TEXT NOT NULL,
          used_at TEXT
        );
        CREATE INDEX IF NOT EXISTS invitation_vacancy ON candidate_invitations(vacancy_id, created_at DESC);
        UPDATE applications SET analysis_status = 'manual_review' WHERE analysis_status = 'pending';
      `);
    });
  }

  seedVacancy(vacancy: HiringVacancy): void {
    if (!this.getVacancy(vacancy.id)) this.insertVacancy(vacancy);
  }

  listVacancies(): HiringVacancy[] {
    return this.rows('SELECT * FROM vacancies ORDER BY created_at DESC').map(vacancyFromRow);
  }

  getVacancy(id: string): HiringVacancy | undefined {
    const row = this.rows('SELECT * FROM vacancies WHERE id = ?', [id])[0];
    return row && vacancyFromRow(row);
  }

  insertVacancy(vacancy: HiringVacancy): void {
    this.change(() => this.database.run(`
      INSERT INTO vacancies (title, company_name, company_website, description, location, employment_type,
        salary_range, required_criteria_json, preferred_criteria_json, created_at, accepting_applications, id,
        structured_requirements_json)
      VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
    `, this.vacancyValues(vacancy)));
  }

  updateVacancy(vacancy: HiringVacancy): boolean {
    return this.change(() => {
      this.database.run(`
        UPDATE vacancies SET title = ?, company_name = ?, company_website = ?, description = ?, location = ?,
          employment_type = ?, salary_range = ?, required_criteria_json = ?, preferred_criteria_json = ?,
          created_at = ?, accepting_applications = ?, structured_requirements_json = ?
        WHERE id = ?
      `, [
        vacancy.title, vacancy.companyName, vacancy.companyWebsite, vacancy.description, vacancy.location,
        vacancy.employmentType, vacancy.salaryRange, JSON.stringify(vacancy.requiredCriteria),
        JSON.stringify(vacancy.preferredCriteria), vacancy.createdAt, Number(vacancy.acceptingApplications),
        JSON.stringify(vacancy.structuredRequirements ?? []), vacancy.id,
      ]);
      return this.database.getRowsModified() > 0;
    });
  }

  deleteVacancy(id: string): boolean {
    return this.change(() => {
      if (!this.rows('SELECT id FROM vacancies WHERE id = ?', [id]).length) return false;
      this.database.run('DELETE FROM applications WHERE vacancy_id = ?', [id]);
      this.database.run('DELETE FROM application_drafts WHERE vacancy_id = ?', [id]);
      this.database.run('DELETE FROM candidate_invitations WHERE vacancy_id = ?', [id]);
      this.database.run('DELETE FROM vacancies WHERE id = ?', [id]);
      return this.database.getRowsModified() > 0;
    });
  }

  private vacancyValues(vacancy: HiringVacancy): Params {
    return [
      vacancy.title, vacancy.companyName, vacancy.companyWebsite, vacancy.description, vacancy.location,
      vacancy.employmentType, vacancy.salaryRange, JSON.stringify(vacancy.requiredCriteria),
      JSON.stringify(vacancy.preferredCriteria), vacancy.createdAt, Number(vacancy.acceptingApplications), vacancy.id,
      JSON.stringify(vacancy.structuredRequirements ?? []),
    ];
  }

  listApplications(vacancyId: string): HiringApplication[] {
    return this.rows('SELECT * FROM applications WHERE vacancy_id = ? ORDER BY submitted_at DESC', [vacancyId])
      .map(applicationFromRow);
  }

  getApplication(id: string): HiringApplication | undefined {
    const row = this.rows('SELECT * FROM applications WHERE id = ?', [id])[0];
    return row && applicationFromRow(row);
  }

  getResumePdfBase64(id: string): string | undefined {
    const row = this.rows('SELECT resume_pdf_base64 FROM applications WHERE id = ?', [id])[0];
    const value = row?.resume_pdf_base64;
    return typeof value === 'string' && value ? value : undefined;
  }

  getApplicationPhoto(id: string): string | undefined {
    const row = this.rows('SELECT profile_photo FROM applications WHERE id = ?', [id])[0];
    const value = row?.profile_photo;
    return typeof value === 'string' && value ? value : undefined;
  }

  insertInvitation(vacancyId: string, codeHash: string, createdAt: string, expiresAt: string): void {
    this.change(() => this.database.run(
      'INSERT INTO candidate_invitations (code_hash, vacancy_id, created_at, expires_at) VALUES (?, ?, ?, ?)',
      [codeHash, vacancyId, createdAt, expiresAt],
    ));
  }

  getInvitation(codeHash: string, now: string): { vacancyId: string } | undefined {
    const row = this.rows(
      'SELECT vacancy_id FROM candidate_invitations WHERE code_hash = ? AND used_at IS NULL AND expires_at > ?',
      [codeHash, now],
    )[0];
    return row ? { vacancyId: String(row.vacancy_id) } : undefined;
  }

  insertApplication(application: HiringApplication): void {
    this.change(() => this.writeApplication(application));
  }

  private writeApplication(application: HiringApplication): void {
    this.database.run(`
      INSERT INTO applications (
        id, vacancy_id, candidate_name, email, questions_json, answers_json, decision, explanation, evidence_json,
        submitted_at, duration_seconds, candidate_role, profile_summary, resume_text, profile_links_json,
        github_analysis_json, profile_photo, resume_pdf_base64, analysis_status, reviewed_at, consent_at,
        candidate_feedback_json
      ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
    `, [
      application.id, application.vacancyId, application.candidateName, application.email,
      JSON.stringify(application.questions), JSON.stringify(application.answers),
      application.decision, application.explanation, JSON.stringify(application.evidence),
      application.submittedAt, application.durationSeconds, application.candidateRole, application.profileSummary,
      application.resumeText, JSON.stringify(application.profileLinks),
      JSON.stringify(application.githubAnalysis ?? emptyGitHubAnalysis()), application.profilePhoto ?? '',
      application.resumePdfBase64 ?? '', application.analysisStatus, application.reviewedAt, application.consentAt,
      JSON.stringify(application.candidateFeedback ?? null),
    ]);
  }

  saveDraft(draft: CandidateDraft, invitationCodeHash?: string): boolean {
    return this.change(() => {
      if (invitationCodeHash) {
        this.database.run(
          'UPDATE candidate_invitations SET used_at = ? WHERE code_hash = ? AND vacancy_id = ? AND used_at IS NULL AND expires_at > ?',
          [new Date().toISOString(), invitationCodeHash, draft.vacancyId, new Date().toISOString()],
        );
        if (this.database.getRowsModified() !== 1) return false;
      }
      this.database.run(`
        INSERT INTO application_drafts (id, token_hash, vacancy_id, payload_json, expires_at) VALUES (?, ?, ?, ?, ?)
      `, [draft.id, draft.tokenHash, draft.vacancyId, JSON.stringify(draft.payload), draft.expiresAt]);
      return true;
    });
  }

  getDraft(tokenHash: string, now: string): CandidateDraft | undefined {
    const row = this.rows('SELECT * FROM application_drafts WHERE token_hash = ? AND expires_at > ?', [tokenHash, now])[0];
    if (!row) return undefined;
    return {
      id: String(row.id),
      tokenHash,
      vacancyId: String(row.vacancy_id),
      payload: row.payload_json === null ? null : JSON.parse(String(row.payload_json)),
      expiresAt: String(row.expires_at),
    };
  }

  updateDraftAnswers(id: string, payload: DraftPayload): void {
    this.updateDraftPayload(id, payload);
  }

  updateDraftPayload(id: string, payload: DraftPayload): void {
    this.change(() => this.database.run(
      'UPDATE application_drafts SET payload_json = ? WHERE id = ? AND payload_json IS NOT NULL',
      [JSON.stringify(payload), id],
    ));
  }

  saveCandidateFeedback(applicationId: string, feedback: CandidateFeedback): void {
    this.change(() => this.database.run(
      'UPDATE applications SET candidate_feedback_json = ? WHERE id = ?',
      [JSON.stringify(feedback), applicationId],
    ));
  }

  submitDraft(application: HiringApplication, expiresAt: string): void {
    this.change(() => {
      this.writeApplication(application);
      this.database.run('UPDATE application_drafts SET payload_json = NULL, expires_at = ? WHERE id = ?', [expiresAt, application.id]);
    });
  }

  saveAnalysis(id: string, status: AnalysisStatus, evidence: HiringEvidence[]): void {
    this.change(() => this.database.run(
      "UPDATE applications SET analysis_status = ?, evidence_json = ? WHERE id = ? AND analysis_status = 'pending'",
      [status, JSON.stringify(evidence), id],
    ));
  }

  reviewApplication(id: string, decision: HiringDecision, explanation: string, reviewedAt: string): void {
    this.change(() => this.database.run(
      'UPDATE applications SET decision = ?, explanation = ?, reviewed_at = ? WHERE id = ?',
      [decision, explanation, reviewedAt, id],
    ));
  }

  purgeExpired(now: string): void {
    if (!this.rows('SELECT id FROM application_drafts WHERE expires_at <= ? LIMIT 1', [now]).length) return;
    this.change(() => {
      this.database.run('DELETE FROM applications WHERE id IN (SELECT id FROM application_drafts WHERE expires_at <= ?)', [now]);
      this.database.run('DELETE FROM application_drafts WHERE expires_at <= ?', [now]);
    });
  }

  close(): void {
    this.database.close();
  }

  private rows(sql: string, params: Params = []): Row[] {
    const result = this.database.exec(sql, params)[0];
    if (!result) return [];
    return result.values.map(values => Object.fromEntries(result.columns.map((column, index) => [column, values[index]])));
  }

  private change<T>(operation: () => T): T {
    this.database.run('BEGIN');
    let result: T;
    try {
      result = operation();
      this.database.run('COMMIT');
    } catch (error) {
      this.database.run('ROLLBACK');
      throw error;
    }
    try {
      this.persist();
    } catch (error) {
      if (existsSync(this.filePath)) {
        const stored = new this.SQL.Database(readFileSync(this.filePath));
        this.database.close();
        this.database = stored;
        this.database.run('PRAGMA foreign_keys = ON; PRAGMA secure_delete = ON;');
      }
      throw error;
    }
    return result;
  }

  private persist(): void {
    const temporaryPath = `${this.filePath}.${process.pid}.tmp`;
    try {
      writeFileSync(temporaryPath, this.database.export(), { mode: 0o600 });
      renameSync(temporaryPath, this.filePath);
    } finally {
      this.database.run('PRAGMA foreign_keys = ON; PRAGMA secure_delete = ON;');
      if (existsSync(temporaryPath)) unlinkSync(temporaryPath);
    }
  }
}
