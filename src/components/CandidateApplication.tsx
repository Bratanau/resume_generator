import { useEffect, useState, type ChangeEvent, type FormEvent } from 'react';
import { ArrowLeft, ArrowRight, ArrowUpRight, Check, CheckCircle2, FileText, Lightbulb, LockKeyhole, MessageCircle, RefreshCw, ShieldCheck, SkipForward, Sparkles, Upload, X } from 'lucide-react';
import type { CandidateFeedback, CandidateReceipt, HiringVacancy, ResumeAnalysis, StructuredRequirement } from '../../server/hiring/hiring-types.ts';
import { hiringRequest, HttpError, type CandidateState, type PublicDraft, type Session } from '../hiring-client.ts';
import { displayText } from '../utils/displayText.ts';
import { Brand, errorMessage, Feedback, Loading } from './HiringCommon.tsx';
import { GitHubAnalysisView } from './GitHubAnalysisView.tsx';

type ResumeFile = { name: string; base64?: string; text?: string };

function vacancyBrief(description: string): string {
  const compact = description.replace(/\s+/gu, ' ').trim();
  if (compact.length <= 280) return compact;
  const excerpt = compact.slice(0, 277);
  const lastSpace = excerpt.lastIndexOf(' ');
  return `${excerpt.slice(0, lastSpace > 180 ? lastSpace : 277).trimEnd()}…`;
}

function requirementLabel(requirement?: StructuredRequirement, fallback = ''): string {
  if (!requirement) return fallback;
  if (requirement.normalizedText) return requirement.normalizedText;
  const technology = requirement.technology || fallback || requirement.sourceText;
  return requirement.minimumYears === null ? technology : `${technology} · от ${requirement.minimumYears} лет`;
}

function readPdf(file: File): Promise<string> {
  return new Promise((resolve, reject) => {
    const reader = new FileReader();
    reader.onload = () => typeof reader.result === 'string' ? resolve(reader.result.split(',', 2)[1]) : reject();
    reader.onerror = reject;
    reader.readAsDataURL(file);
  });
}

function savedToken(key: string): string {
  try { return window.sessionStorage.getItem(key) ?? ''; } catch { return ''; }
}

function rememberToken(key: string, value: string) {
  try {
    if (value) window.sessionStorage.setItem(key, value);
    else window.sessionStorage.removeItem(key);
  } catch {
    // The form still works when browser storage is disabled.
  }
}

export function CandidateApplication({ vacancyId, invitationCode = '', session }: { vacancyId: string; invitationCode?: string; session: Session }) {
  const storageKey = 'cvision.application.' + vacancyId;
  const savedInvitationCode = (() => {
    try { return window.sessionStorage.getItem('cvision.invitation.' + vacancyId) ?? ''; } catch { return ''; }
  })();
  const inviteCode = invitationCode || savedInvitationCode;
  const [vacancy, setVacancy] = useState<HiringVacancy | null>(null);
  const [draft, setDraft] = useState<PublicDraft | null>(null);
  const [receipt, setReceipt] = useState<CandidateReceipt | null>(null);
  const [token, setToken] = useState(() => savedToken(storageKey));
  const [name, setName] = useState('');
  const [email, setEmail] = useState('');
  const [resumeText, setResumeText] = useState('');
  const [file, setFile] = useState<ResumeFile | null>(null);
  const [consent, setConsent] = useState(false);
  const [index, setIndex] = useState(0);
  const [error, setError] = useState('');
  const [loading, setLoading] = useState(true);
  const [busy, setBusy] = useState(false);
  const [fileBusy, setFileBusy] = useState(false);
  const [updateNote, setUpdateNote] = useState('');
  const step = receipt ? 3 : draft ? 2 : 1;
  const publicRequirements = vacancy?.structuredRequirements.length
    ? vacancy.structuredRequirements.map(requirement => requirementLabel(requirement))
    : vacancy?.requiredCriteria ?? [];

  useEffect(() => {
    const controller = new AbortController();
    const load = async () => {
      try {
        if (!vacancyId) throw new Error('Откройте ссылку на вакансию, которую прислал работодатель.');
        const response = await hiringRequest<{ vacancy: HiringVacancy }>('/public/vacancies/' + encodeURIComponent(vacancyId), { signal: controller.signal });
        if (controller.signal.aborted) return;
        setVacancy(response.vacancy);
        const stored = savedToken(storageKey);
        if (!stored) return;
        try {
          const state = await hiringRequest<CandidateState>('/draft', { token: stored, signal: controller.signal });
          if (controller.signal.aborted) return;
          if (state.receipt) {
            setReceipt(state.receipt);
          } else {
            setDraft(state.draft);
            const skipped = state.draft.skippedQuestions ?? state.draft.answers.map(() => false);
            const firstPending = state.draft.answers.findIndex((answer, position) => !answer && !skipped[position]);
            setIndex(firstPending < 0 ? Math.max(0, state.draft.answers.length - 1) : firstPending);
          }
        } catch (error) {
          if (controller.signal.aborted) return;
          if (error instanceof HttpError && error.status === 404) {
            rememberToken(storageKey, '');
            setToken('');
          }
          throw error;
        }
      } catch (error) {
        if (!controller.signal.aborted) setError(errorMessage(error));
      } finally {
        if (!controller.signal.aborted) setLoading(false);
      }
    };
    void load();
    return () => controller.abort();
  }, [storageKey, vacancyId]);

  async function chooseFile(event: ChangeEvent<HTMLInputElement>) {
    const selected = event.currentTarget.files?.[0];
    event.currentTarget.value = '';
    if (!selected) return;
    if (selected.size > 15 * 1024 * 1024) {
      setError('Размер файла должен быть до 15 МБ.');
      return;
    }
    const extension = selected.name.split('.').at(-1)?.toLowerCase();
    if (extension !== 'pdf' && extension !== 'txt') {
      setError('Выберите PDF, TXT или вставьте текст резюме.');
      return;
    }
    setError('');
    setFileBusy(true);
    try {
      if (extension === 'pdf') setFile({ name: selected.name, base64: await readPdf(selected) });
      else setFile({ name: selected.name, text: (await selected.slice(0, 72_000).text()).slice(0, 18_000) });
    } catch {
      setError('Не удалось прочитать файл. Попробуйте выбрать его ещё раз.');
    } finally {
      setFileBusy(false);
    }
  }

  async function analyze(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (!file && !resumeText.trim()) {
      setError('Прикрепите резюме или вставьте его текст.');
      return;
    }
    setError('');
    setBusy(true);
    try {
      const result = await hiringRequest<{ draft: PublicDraft; token: string }>('/analyze', {
        method: 'POST',
        body: {
          vacancyId,
          invitationCode: inviteCode || undefined,
          candidateName: name,
          email,
          consent,
          resumeText: [resumeText, file?.text].filter(Boolean).join('\n\n'),
          pdfBase64: file?.base64,
        },
      });
      setToken(result.token);
      rememberToken(storageKey, result.token);
      try { window.sessionStorage.removeItem('cvision.invitation.' + vacancyId); } catch { /* Optional recovery for page refreshes. */ }
      setDraft(result.draft);
      setResumeText('');
      setFile(null);
      setIndex(0);
    } catch (error) {
      setError(errorMessage(error));
    } finally {
      setBusy(false);
    }
  }

  async function saveAndContinue(answers: string[], skippedQuestions: boolean[]) {
    setError('');
    setBusy(true);
    try {
      if (index < answers.length - 1) {
        await hiringRequest('/draft', { method: 'PATCH', token, body: { answers, skippedQuestions } });
        setDraft(current => current && ({ ...current, answers, skippedQuestions }));
        setIndex(index + 1);
      } else {
        const { receipt } = await hiringRequest<{ receipt: CandidateReceipt }>('/submit', {
          method: 'POST',
          token,
          body: { answers, skippedQuestions },
        });
        setReceipt(receipt);
        setDraft(null);
      }
    } catch (error) {
      setError(errorMessage(error));
    } finally {
      setBusy(false);
    }
  }

  async function answer(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (!draft) return;
    const answers = draft.answers.map(value => value.trim());
    const skippedQuestions = [...(draft.skippedQuestions ?? draft.answers.map(() => false))];
    if (answers.length && !answers[index] && !skippedQuestions[index]) {
      setError('Введите ответ или пропустите вопрос.');
      return;
    }
    await saveAndContinue(answers, skippedQuestions);
  }

  async function skipQuestion() {
    if (!draft) return;
    const answers = draft.answers.map(value => value.trim());
    const skippedQuestions = [...(draft.skippedQuestions ?? draft.answers.map(() => false))];
    answers[index] = '';
    skippedQuestions[index] = true;
    await saveAndContinue(answers, skippedQuestions);
  }

  async function refreshReceipt() {
    setError('');
    setUpdateNote('');
    setBusy(true);
    try {
      const state = await hiringRequest<CandidateState>('/draft', { token });
      if (!state.receipt) throw new Error('Не удалось загрузить статус отклика.');
      setReceipt(state.receipt);
      setUpdateNote('Статус обновлён.');
    } catch (error) {
      setError(errorMessage(error));
    } finally {
      setBusy(false);
    }
  }

  function startOver() {
    rememberToken(storageKey, '');
    setToken('');
    setDraft(null);
    setError('');
    setIndex(0);
  }

  return <div className="candidate-shell">
    <header className="candidate-header"><Brand /><a className="return-hr" href="/">На главную <ArrowUpRight size={13} /></a></header>
    <main className="candidate-main">
      {loading ? <Loading label="Загружаем вакансию…" /> : !vacancy ? <section className="unavailable-card"><h1>Вакансия недоступна</h1><p>{error}</p></section> : <>
        <div className="job-intro">
          <span className="job-company"><i /> {vacancy.companyWebsite ? <a href={vacancy.companyWebsite} target="_blank" rel="noreferrer">{vacancy.companyName} <ArrowUpRight size={12} /></a> : vacancy.companyName}</span>
          <h1>{displayText(vacancy.title)}</h1>
          <div className="job-vacancy-meta">{[vacancy.location, vacancy.employmentType, vacancy.salaryRange].filter(Boolean).map((value, position) => <span key={position}>{value}</span>)}</div>
          <section className="job-summary-card">
            <div className="job-summary-heading"><FileText size={17} /><h2>Коротко о вакансии</h2></div>
            <p>{vacancyBrief(vacancy.description)}</p>
            <details className="job-full-description">
              <summary>Читать полное описание</summary>
              <div>{vacancy.description}</div>
            </details>
          </section>
          <section className="public-criteria">
            <div className="public-criteria-heading"><div><span>ЧТО ВАЖНО ДЛЯ ЭТОЙ РОЛИ</span><p>Ключевые навыки и опыт</p></div></div>
            <div className="public-requirements">{publicRequirements.map((requirement, index) => <span key={`${requirement}-${index}`}><Check size={12} />{requirement}</span>)}</div>
            {!!vacancy.preferredCriteria.length && <div className="public-preferred">
              <strong>Будет плюсом</strong>
              {vacancy.preferredCriteria.map((criterion, index) => <span key={`${criterion}-${index}`}>{criterion}</span>)}
            </div>}
          </section>
        </div>
        {session.demoMode && <p className="workspace-demo">Демонстрационная вакансия · используйте вымышленные данные</p>}
        {!vacancy.acceptingApplications && !receipt ? <section className="candidate-card">
          <div className="card-title"><h2>Приём откликов завершён</h2><p>Работодатель закрыл приём по этой вакансии.</p></div>
        </section> : <>
          <div className="candidate-progress" aria-label="Этапы отклика">
            {['Резюме', 'Уточнения', 'Отклик'].map((label, position) => <div key={label} className={`progress-step ${step >= position + 1 ? 'progress-active' : ''} ${step === position + 1 ? 'progress-current' : ''}`} aria-current={step === position + 1 ? 'step' : undefined}><span>{step > position + 1 ? <Check size={13} /> : position + 1}</span><small>{label}</small></div>)}
          </div>
          {receipt ? <section className="candidate-card result-card">
            <div className="result-symbol">{receipt.decision === 'reject' ? <MessageCircle size={26} /> : <CheckCircle2 size={26} />}</div>
            <div className="card-title">
              <h2>{receipt.decision === 'advance' ? 'Приглашение на следующий этап' : receipt.decision === 'reject' ? 'Отбор завершён' : 'Отклик отправлен'}</h2>
              <p>{receipt.decision ? receipt.explanation : 'Резюме и ответы доступны работодателю. Когда HR примет решение, оно появится на этой странице.'}</p>
            </div>
            <Feedback error={error} />
            <CandidateFeedbackCard token={token} initialFeedback={receipt.candidateFeedback ?? null} aiEnabled={session.githubAnalysisEnabled} />
            <button type="button" className="button button-outline" onClick={() => void refreshReceipt()} disabled={busy}><RefreshCw className={busy ? 'spin' : ''} size={15} /> Обновить статус</button>
            {updateNote && <p className="receipt-notice" role="status">{updateNote}</p>}
          </section> : draft ? <form className="candidate-card questions-card" onSubmit={answer}>
            <div className="card-title">
              <span className="step-kicker">{draft.candidateName}</span>
              <h2>{draft.answers.length ? 'Расскажите о своём опыте' : 'Проверьте перед отправкой'}</h2>
              <p>{draft.analysis.assisted
                ? draft.analysis.summary || 'Ответы помогут работодателю оценить опыт по требованиям вакансии.'
                : 'ИИ-анализ сейчас недоступен. Ниже — уточняющие вопросы по требованиям вакансии; ответы прочитает работодатель.'}</p>
            </div>
            <RequirementEvidence
              criteria={draft.analysis.criteria}
              questions={draft.analysis.questions}
              structuredRequirements={draft.analysis.structuredRequirements ?? vacancy.structuredRequirements}
              questionCriteriaIndices={draft.analysis.questionCriteriaIndices}
            />
            <CandidateFeedbackCard token={token} initialFeedback={draft.candidateFeedback ?? null} aiEnabled={session.githubAnalysisEnabled} />
            <GitHubAnalysisView report={draft.analysis.githubAnalysis} />
            {draft.answers.length ? <div className="chat-thread">
              {draft.analysis.questions.slice(0, index).map((question, position) => <div className="chat-turn" key={position}>
                <div className="chat-question"><p>{question}</p></div>
                {draft.answers[position]
                  ? <div className="chat-answer"><p>{draft.answers[position]}</p></div>
                  : <div className="chat-skipped">Вопрос пропущен</div>}
              </div>)}
              <div className="chat-question current-question"><span>ВОПРОС {index + 1} ИЗ {draft.answers.length}</span><p>{draft.analysis.questions[index]}</p></div>
              <label className="question-input">Ваш ответ<textarea required={!(draft.skippedQuestions ?? [])[index]} maxLength={2000} rows={4} value={draft.answers[index]} onChange={event => {
                const value = event.target.value;
                setDraft(current => current && ({
                  ...current,
                  answers: current.answers.map((answer, position) => position === index ? value : answer),
                  skippedQuestions: (current.skippedQuestions ?? current.answers.map(() => false))
                    .map((skipped, position) => position === index ? false : skipped),
                }));
              }} /></label>
            </div> : <div className="no-questions"><CheckCircle2 size={18} /> Резюме готово к отправке работодателю.</div>}
            <Feedback error={error} />
            <div className="question-footer">
              <button type="button" className="text-button" disabled={busy} onClick={() => index ? setIndex(index - 1) : startOver()}><ArrowLeft size={15} />{index ? 'Предыдущий вопрос' : 'Начать заново'}</button>
              <div className="question-actions">
                {!!draft.answers.length && <button type="button" className="button button-outline" disabled={busy} onClick={() => void skipQuestion()}><SkipForward size={15} />Пропустить вопрос</button>}
                <button type="submit" className="button button-primary candidate-submit" disabled={busy}>{busy ? 'Сохраняем…' : index < draft.answers.length - 1 ? 'Далее' : 'Отправить отклик'} <ArrowRight size={15} /></button>
              </div>
            </div>
          </form> : <form className="candidate-card" onSubmit={analyze}>
            <div className="card-title"><h2>Откликнуться на вакансию</h2><p>Загрузите резюме и при необходимости уточните опыт по требованиям.</p></div>
            <div className="field-pair">
              <label>Имя и фамилия<input required maxLength={100} value={name} onChange={event => setName(event.target.value)} autoComplete="name" /></label>
              <label>Почта для связи<input required maxLength={200} type="email" value={email} onChange={event => setEmail(event.target.value)} autoComplete="email" /></label>
            </div>
            <div className="resume-upload-section">
              <label className="upload-zone"><input type="file" accept=".pdf,.txt,application/pdf,text/plain" disabled={fileBusy || busy} onChange={event => void chooseFile(event)} /><span className="upload-icon"><Upload size={19} /></span><strong>{fileBusy ? 'Читаем файл…' : file ? 'Заменить файл' : 'Выбрать резюме'}</strong><span>Текстовый PDF или TXT · до 15 МБ</span></label>
              {file && <div className="selected-file"><FileText size={16} /><span>{file.name}</span><button type="button" onClick={() => setFile(null)} aria-label="Убрать файл" disabled={busy}><X size={15} /></button></div>}
              <label className="paste-resume">Или вставьте текст резюме<textarea maxLength={18_000} rows={4} value={resumeText} onChange={event => setResumeText(event.target.value)} /></label>
            </div>
            <label className="consent-row">
              <input type="checkbox" required checked={consent} onChange={event => setConsent(event.target.checked)} />
              <span className="custom-checkbox"><Check size={11} /></span>
              <span>Согласен на обработку отклика и передачу материалов работодателю. {!session.githubAnalysisEnabled || session.demoMode
                ? session.githubAnalysisEnabled
                  ? 'Для проверки демо используйте вымышленные данные: текст резюме и ответы, а также найденные публичные GitHub-файлы могут передаваться YandexGPT. Работодатель увидит загруженный PDF и извлечённую фотографию, если она есть. Приватные проекты не сканируются.'
                  : 'AI-анализ резюме, GitHub и предварительная обратная связь отключены, пока на сервере не настроен YandexGPT.'
                : 'Текст резюме и ответы могут передаваться YandexGPT. При наличии GitHub-ссылок будут прочитаны публичные файлы репозиториев и переданы YandexGPT для анализа. Работодатель получит исходный PDF и извлечённую фотографию, если они есть. Приватные проекты не сканируются.'}</span>
            </label>
            <Feedback error={error} />
            <button type="submit" className="button button-primary candidate-submit" disabled={busy || fileBusy}>{busy ? 'Готовим вопросы…' : 'Продолжить'} <ArrowRight size={15} /></button>
            <p className="candidate-privacy"><ShieldCheck size={15} /> Решение принимает работодатель.</p>
          </form>}
        </>}
        <footer className="candidate-footer">
          <details className="privacy-disclosure"><summary><LockKeyhole size={13} /> Как обрабатываются данные</summary>
            <p>Черновик хранится до 24 часов, отправленный отклик — {session.retentionDays} дней. Работодатель получает контакт, текст и исходный PDF резюме, ответы и фотографию из PDF, если её удалось извлечь. Для просмотра статуса вернитесь к ссылке в той же вкладке браузера.</p>
          </details>
        </footer>
      </>}
    </main>
  </div>;
}

function RequirementEvidence({ criteria, questions, structuredRequirements, questionCriteriaIndices }: {
  criteria: ResumeAnalysis['criteria'];
  questions: string[];
  structuredRequirements?: StructuredRequirement[];
  questionCriteriaIndices?: number[];
}) {
  const rows = criteria.flatMap((criterion, index) => {
    const questionIndex = questionCriteriaIndices
      ? questionCriteriaIndices.indexOf(index)
      : criteria.slice(0, index).filter(item => item.status !== 'confirmed').length;
    return [{ criterion, index, questionIndex }];
  });
  if (!rows.length) return null;
  return <section className="criteria-review" aria-label="Сопоставление резюме с требованиями">
    {rows.map(({ criterion, index, questionIndex }) => {
      const confirmed = criterion.status === 'confirmed';
      return <div className="criterion-review" key={criterion.criterion}>
        <span className={`criterion-indicator ${confirmed ? 'criterion-confirmed' : 'criterion-question'}`}>
          {confirmed ? <Check size={13} /> : <MessageCircle size={13} />}
        </span>
        <span><strong>{requirementLabel(structuredRequirements?.[index], criterion.criterion)}</strong><small>{confirmed
          ? `${criterion.source === 'github'
            ? `Подтверждён технический сигнал GitHub${criterion.sourceLabel ? ` · ${criterion.sourceLabel}` : ''}`
            : criterion.source === 'answer' ? 'Подтверждено ответом кандидата' : 'Подтверждено в резюме'}${criterion.evidence ? `: «${criterion.evidence}»` : ''}`
          : questions[questionIndex]
            ? `Нужно уточнить: ${questions[questionIndex]}`
            : 'Подтверждение в резюме и GitHub не найдено.'}</small></span>
      </div>;
    })}
  </section>;
}

function CandidateFeedbackCard({ token, initialFeedback, aiEnabled }: {
  token: string;
  initialFeedback: CandidateFeedback | null;
  aiEnabled: boolean;
}) {
  const [feedback, setFeedback] = useState(initialFeedback);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');

  useEffect(() => setFeedback(initialFeedback), [initialFeedback]);

  async function getFeedback() {
    setBusy(true);
    setError('');
    try {
      const result = await hiringRequest<{ feedback: CandidateFeedback }>('/candidate-feedback', {
        method: 'POST',
        token,
      });
      setFeedback(result.feedback);
    } catch (requestError) {
      setError(errorMessage(requestError));
    } finally {
      setBusy(false);
    }
  }

  return <section className="candidate-feedback-card">
    <div className="candidate-feedback-heading"><span><Lightbulb size={17} /></span><div>
      <h3>Обратная связь до ответа HR</h3>
      <p>Рекомендации по резюме и опыту — это не решение о найме.</p>
    </div></div>
    {!feedback && !aiEnabled ? <p className="candidate-feedback-unavailable" role="status">Обратная связь появится после подключения YandexGPT на сервере.</p>
      : !feedback ? <button type="button" className="button button-outline" onClick={() => void getFeedback()} disabled={busy}>
      <Sparkles size={15} /> {busy ? 'Готовим рекомендации…' : 'Получить обратную связь'}
    </button> : <div className="candidate-feedback-content">
      <p>{feedback.summary}</p>
      {([
        ['Что уже подтверждено', feedback.strengths],
        ['Что можно уточнить', feedback.missingInformation],
        ['Как усилить резюме', feedback.resumeSuggestions],
        ['Что добавить из GitHub', feedback.githubSuggestions],
      ] as const).filter(([, items]) => items.length > 0).map(([title, items]) => (
        <div key={title}><strong>{title}</strong><ul>{items.map((item, index) => <li key={index}>{item}</li>)}</ul></div>
      ))}
    </div>}
    <Feedback error={error} />
  </section>;
}
