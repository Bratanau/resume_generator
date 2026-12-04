import { useEffect, useState, type FormEvent } from 'react';
import { ArrowDownToLine, ArrowUpRight, BriefcaseBusiness, Check, CheckCircle2, ChevronDown, Clock3, FileText, Globe2, Hash, Link2, LogOut, Pencil, Plus, Search, ShieldCheck, Sparkles, Trash2, Users, X } from 'lucide-react';
import { hasProtectedCandidateAttribute, removeProtectedCandidateCriteria } from '../../server/hiring/candidate-criteria.ts';
import type { HiringApplication, HiringDecision, HiringVacancy, StructuredRequirement } from '../../server/hiring/hiring-types.ts';
import { candidateLink, hiringRequest, HttpError } from '../hiring-client.ts';
import { displayText } from '../utils/displayText.ts';
import { Brand, errorMessage, Feedback, Loading } from './HiringCommon.tsx';
import { GitHubAnalysisView } from './GitHubAnalysisView.tsx';

type VacancyFormValues = {
  title: string;
  companyName: string;
  companyWebsite: string;
  description: string;
  location: string;
  employmentType: string;
  salaryRange: string;
  required: string;
  preferred: string;
};

const emptyVacancy: VacancyFormValues = {
  title: '', companyName: '', companyWebsite: '', description: '', location: '',
  employmentType: '', salaryRange: '', required: '', preferred: '',
};

function vacancyFormValues(vacancy?: HiringVacancy): VacancyFormValues {
  if (!vacancy) return emptyVacancy;
  const { title, companyName, companyWebsite, description, location, employmentType, salaryRange } = vacancy;
  return { title, companyName, companyWebsite, description, location, employmentType, salaryRange,
    required: vacancy.requiredCriteria.join('\n'), preferred: vacancy.preferredCriteria.join('\n') };
}

function structuredRequirementLabel(requirement: StructuredRequirement): string {
  if (requirement.normalizedText) return requirement.normalizedText;
  return requirement.minimumYears === null
    ? requirement.technology
    : `${requirement.technology} — от ${requirement.minimumYears} лет`;
}

function evidenceWithAnswers(evidence: HiringApplication['evidence'], questions: string[], answers: string[]) {
  const usedQuestions = new Set<number>();
  return evidence.map(item => {
    if (item.question) {
      const questionIndex = questions.findIndex((question, index) => !usedQuestions.has(index) && question === item.question);
      if (questionIndex >= 0) usedQuestions.add(questionIndex);
      return item;
    }
    if (item.status === 'confirmed') return item;
    const questionIndex = questions.findIndex((_question, index) => !usedQuestions.has(index));
    if (questionIndex < 0) return item;
    usedQuestions.add(questionIndex);
    return { ...item, question: questions[questionIndex], answer: answers[questionIndex] ?? '' };
  });
}

export function HiringWorkspace({ demoMode, initialVacancyId, onSignOut }: {
  demoMode: boolean;
  initialVacancyId: string;
  onSignOut: () => void;
}) {
  const [vacancies, setVacancies] = useState<HiringVacancy[]>([]);
  const [selectedId, setSelectedId] = useState(initialVacancyId);
  const [applications, setApplications] = useState<HiringApplication[]>([]);
  const [editing, setEditing] = useState<HiringVacancy | 'new' | null>(null);
  const [query, setQuery] = useState('');
  const [expandedId, setExpandedId] = useState('');
  const [shareUrl, setShareUrl] = useState('');
  const [candidateCode, setCandidateCode] = useState('');
  const [notice, setNotice] = useState('');
  const [error, setError] = useState('');
  const [loadingVacancies, setLoadingVacancies] = useState(true);
  const [loadingApplications, setLoadingApplications] = useState(false);
  const [changingStatus, setChangingStatus] = useState(false);
  const [deletingVacancy, setDeletingVacancy] = useState(false);
  const [signingOut, setSigningOut] = useState(false);
  const vacancy = vacancies.find(item => item.id === selectedId);
  const listed = applications.filter(item => item.vacancyId === selectedId);
  const visible = listed.filter(item => item.candidateName.toLocaleLowerCase('ru').includes(query.trim().toLocaleLowerCase('ru')));

  useEffect(() => {
    const controller = new AbortController();
    hiringRequest<{ vacancies: HiringVacancy[] }>('/vacancies', { signal: controller.signal })
      .then(({ vacancies }) => {
        setVacancies(vacancies);
        setSelectedId(current => vacancies.some(item => item.id === current) ? current : vacancies[0]?.id ?? '');
      })
      .catch(error => {
        if (controller.signal.aborted) return;
        if (error instanceof HttpError && error.status === 401) onSignOut();
        else setError(errorMessage(error));
      })
      .finally(() => { if (!controller.signal.aborted) setLoadingVacancies(false); });
    return () => controller.abort();
  }, [onSignOut]);

  useEffect(() => {
    if (!selectedId) return;
    const controller = new AbortController();
    const refresh = async (initial: boolean) => {
      try {
        const response = await hiringRequest<{ applications: HiringApplication[] }>('/applications/' + encodeURIComponent(selectedId), { signal: controller.signal });
        if (!controller.signal.aborted) setApplications(current => {
          const byId = new Map(current.map(item => [item.id, item]));
          return response.applications.map(item => {
            const previous = byId.get(item.id);
            return previous && previous.reviewedAt > item.reviewedAt
              ? { ...item, decision: previous.decision, explanation: previous.explanation, reviewedAt: previous.reviewedAt }
              : item;
          });
        });
      } catch (error) {
        if (controller.signal.aborted) return;
        if (error instanceof HttpError && error.status === 401) onSignOut();
        else if (initial) setError(errorMessage(error));
      } finally {
        if (!controller.signal.aborted && initial) setLoadingApplications(false);
      }
    };
    setLoadingApplications(true);
    void refresh(true);
    const interval = window.setInterval(() => { void refresh(false); }, 5000);
    return () => { controller.abort(); window.clearInterval(interval); };
  }, [selectedId, onSignOut]);

  function select(id: string) {
    setSelectedId(id);
    setExpandedId('');
    setShareUrl('');
    setCandidateCode('');
    setNotice('');
    setQuery('');
    setError('');
    const url = new URL(window.location.href);
    url.searchParams.set('vacancy', id);
    window.history.replaceState(null, '', url);
  }

  function storeVacancy(updated: HiringVacancy) {
    setVacancies(items => [updated, ...items.filter(item => item.id !== updated.id)]
      .sort((a, b) => b.createdAt.localeCompare(a.createdAt)));
  }

  async function toggleVacancy(open: boolean) {
    if (!vacancy) return;
    setChangingStatus(true);
    setError('');
    try {
      const updated = await hiringRequest<{ vacancy: HiringVacancy }>('/vacancies/' + encodeURIComponent(vacancy.id), {
        method: 'PATCH',
        body: { acceptingApplications: open },
      });
      storeVacancy(updated.vacancy);
      setNotice(open ? 'Приём откликов открыт.' : 'Приём откликов закрыт.');
    } catch (error) {
      if (error instanceof HttpError && error.status === 401) onSignOut();
      else setError(errorMessage(error));
    } finally {
      setChangingStatus(false);
    }
  }

  async function deleteVacancy() {
    if (!vacancy || deletingVacancy) return;
    const confirmed = window.confirm(
      `Удалить вакансию «${vacancy.title}»? Вместе с ней навсегда удалятся все отклики, резюме, приглашения и черновики.`,
    );
    if (!confirmed) return;
    setDeletingVacancy(true);
    setError('');
    try {
      await hiringRequest('/vacancies/' + encodeURIComponent(vacancy.id), { method: 'DELETE' });
      const remaining = vacancies.filter(item => item.id !== vacancy.id);
      setVacancies(remaining);
      setApplications(items => items.filter(item => item.vacancyId !== vacancy.id));
      setSelectedId(remaining[0]?.id ?? '');
      setExpandedId('');
      setShareUrl('');
      setCandidateCode('');
      setNotice('Вакансия и связанные данные удалены.');
      const url = new URL(window.location.href);
      if (remaining[0]) url.searchParams.set('vacancy', remaining[0].id);
      else url.searchParams.delete('vacancy');
      window.history.replaceState(null, '', url);
    } catch (requestError) {
      if (requestError instanceof HttpError && requestError.status === 401) onSignOut();
      else setError(errorMessage(requestError));
    } finally {
      setDeletingVacancy(false);
    }
  }

  async function share(id: string) {
    const url = candidateLink(id);
    setShareUrl(url);
    try {
      await navigator.clipboard.writeText(url);
      setNotice('Ссылка скопирована.');
    } catch {
      setNotice('Ссылка доступна в поле ниже.');
    }
  }

  async function createCandidateCode() {
    if (!vacancy) return;
    setError('');
    setCandidateCode('');
    try {
      const { code } = await hiringRequest<{ code: string }>(
        '/vacancies/' + encodeURIComponent(vacancy.id) + '/invitations',
        { method: 'POST' },
      );
      setCandidateCode(code);
      try {
        await navigator.clipboard.writeText(code);
        setNotice('Одноразовый код скопирован. Отправьте его кандидату.');
      } catch {
        setNotice('Код готов. Скопируйте его из карточки ниже.');
      }
    } catch (requestError) {
      if (requestError instanceof HttpError && requestError.status === 401) onSignOut();
      else setError(errorMessage(requestError));
    }
  }

  async function copyCandidateCode() {
    if (!candidateCode) return;
    try {
      await navigator.clipboard.writeText(candidateCode);
      setNotice('Код приглашения скопирован.');
    } catch {
      setNotice('Выделите и скопируйте код из карточки.');
    }
  }

  async function signOut() {
    setSigningOut(true);
    try {
      await hiringRequest('/session', { method: 'DELETE' });
      onSignOut();
    } catch (error) {
      setError(errorMessage(error));
    } finally {
      setSigningOut(false);
    }
  }

  function counts(decision: HiringDecision | null) {
    return listed.filter(item => (item.reviewedAt ? item.decision : null) === decision).length;
  }

  return <div className="hr-shell">
    <aside className="hr-sidebar">
      <Brand />
      <div className="hr-nav active"><BriefcaseBusiness size={17} />Вакансии<span className="nav-count">{vacancies.length}</span></div>
      <nav className="sidebar-vacancies" aria-label="Вакансии">
        {vacancies.map(item => <button key={item.id} type="button" className={`sidebar-vacancy ${item.id === selectedId ? 'selected' : ''}`} onClick={() => select(item.id)}><i /><span>{displayText(item.title)}</span></button>)}
      </nav>
    </aside>
    <main className="hr-main">
      <header className="hr-topbar">
        <strong className="desktop-vacancies">Вакансии</strong>
        {!!vacancies.length && <select className="mobile-vacancies" aria-label="Выбрать вакансию" value={selectedId} onChange={event => select(event.target.value)}>
          {vacancies.map(item => <option key={item.id} value={item.id}>{displayText(item.title)}</option>)}
        </select>}
        <div className="top-actions">
          {vacancy && <a className="button button-outline top-candidate" href={candidateLink(vacancy.id)} target="_blank" rel="noreferrer">Страница вакансии <ArrowUpRight size={13} /></a>}
          <button type="button" className="button button-outline" onClick={() => void signOut()} disabled={signingOut}><LogOut size={14} /> Выйти</button>
        </div>
      </header>
      <div className="hr-page">
        {demoMode && <div className="workspace-demo" role="status">Демонстрационная база · используйте вымышленные данные</div>}
        <section className="hr-welcome">
          <div><h1>Вакансии<span>.</span></h1><p>Просматривайте резюме, ответы и материалы по требованиям.</p></div>
          <button className="button button-primary new-vacancy" type="button" onClick={() => setEditing('new')}><Plus size={16} /> Новая вакансия</button>
        </section>
        <Feedback error={error} />
        {notice && <p className="workspace-notice" role="status"><CheckCircle2 size={16} />{notice}<button type="button" className="text-button" onClick={() => setNotice('')} aria-label="Скрыть уведомление"><X size={15} /></button></p>}
        {loadingVacancies ? <Loading label="Загружаем вакансии…" /> : vacancy ? <>
          <section className="vacancy-title-card">
            <div className="vacancy-icon"><BriefcaseBusiness size={20} /></div>
            <div className="vacancy-overview">
              <div className={`vacancy-status ${vacancy.acceptingApplications ? '' : 'vacancy-closed'}`}><i />{vacancy.acceptingApplications ? 'ПРИЁМ ОТКЛИКОВ ОТКРЫТ' : 'ПРИЁМ ОТКЛИКОВ ЗАКРЫТ'}</div>
              <h2>{displayText(vacancy.title)}</h2><p>{vacancy.companyName} · {vacancy.description}</p>
              <div className="vacancy-meta">
                {[vacancy.location, vacancy.employmentType, vacancy.salaryRange].filter(Boolean).map((value, index) => <span key={index}>{value}</span>)}
                {vacancy.companyWebsite && <a href={vacancy.companyWebsite} target="_blank" rel="noreferrer"><Globe2 size={12} /> Сайт работодателя</a>}
              </div>
            </div>
            <div className="vacancy-actions">
              <button type="button" className="button button-outline" onClick={() => setEditing(vacancy)}><Pencil size={14} /> Редактировать</button>
              <button type="button" className="button button-outline" onClick={() => void share(vacancy.id)}><Link2 size={14} /> Ссылка</button>
              {vacancy.acceptingApplications && <button type="button" className="button button-outline" onClick={() => void createCandidateCode()}><Hash size={14} /> Код кандидату</button>}
              <button type="button" className="button button-outline" disabled={changingStatus} onClick={() => void toggleVacancy(!vacancy.acceptingApplications)}>{vacancy.acceptingApplications ? 'Закрыть приём' : 'Открыть приём'}</button>
              <button type="button" className="button button-outline delete-vacancy" disabled={deletingVacancy} onClick={() => void deleteVacancy()}>
                <Trash2 size={14} />{deletingVacancy ? 'Удаляем…' : 'Удалить вакансию'}
              </button>
            </div>
          </section>
          {shareUrl && <label className="share-field">Ссылка для соискателя<input readOnly value={shareUrl} onFocus={event => event.currentTarget.select()} /></label>}
          {candidateCode && <div className="invitation-code-panel">
            <span className="invitation-code-label"><Hash size={13} /> КОД ДЛЯ КАНДИДАТА</span>
            <strong>{candidateCode}</strong>
            <p>Одноразовый код · действует 30 дней. Кандидат введёт его на стартовом экране.</p>
            <button type="button" className="button button-outline" onClick={() => void copyCandidateCode()}><Check size={14} /> Копировать код</button>
          </div>}
          <section className="metric-grid" aria-label="Сводка по вакансии">
            <article className="hr-metric metric-green"><span>Всего откликов</span><strong>{listed.length}</strong><Users className="metric-decoration" size={34} /></article>
            <article className="hr-metric"><span>На рассмотрении</span><strong>{counts(null)}</strong><Clock3 className="metric-decoration" size={34} /></article>
            <article className="hr-metric"><span>Следующий этап</span><strong>{counts('advance')}</strong><ArrowUpRight className="metric-decoration green-decoration" size={34} /></article>
            <article className="hr-metric"><span>Отказ</span><strong>{counts('reject')}</strong><FileText className="metric-decoration warm-decoration" size={34} /></article>
          </section>
          <section className="requirements-panel">
            <div className="requirements-heading"><div><h3>Требования к опыту</h3><p className="requirements-subtitle">Нормализованный профиль для сопоставления с резюме</p></div></div>
            <div className="requirements-columns">
              <div>
                <span className="criteria-label"><span className="required-dot" /> ОБЯЗАТЕЛЬНЫЕ</span>
                <ul className="structured-requirements">{vacancy.structuredRequirements.length
                  ? vacancy.structuredRequirements.map((requirement, index) => <li key={`${requirement.normalizedText ?? requirement.sourceText}-${index}`}><strong>{structuredRequirementLabel(requirement)}</strong>{requirement.needsReview && <small className="requirement-needs-review">Проверить</small>}</li>)
                  : vacancy.requiredCriteria.map((criterion, index) => <li key={`${criterion}-${index}`}><strong>{criterion}</strong></li>)}
                </ul>
              </div>
              <div>
                <span className="criteria-label"><span className="preferred-dot" /> ЖЕЛАТЕЛЬНЫЕ</span>
                <ul className="structured-requirements">{vacancy.preferredCriteria.length
                  ? vacancy.preferredCriteria.map((criterion, index) => <li key={`${criterion}-${index}`}><strong>{criterion}</strong></li>)
                  : <li className="muted-criterion">Не указаны</li>}
                </ul>
              </div>
            </div>
          </section>
          <section className="applications-panel">
            <div className="applications-heading">
              <h3>Отклики <span>{listed.length}</span></h3>
              {!!listed.length && <label className="applications-search"><Search size={15} /><input aria-label="Найти соискателя" placeholder="Найти соискателя" value={query} onChange={event => setQuery(event.target.value)} /></label>}
            </div>
            {loadingApplications ? <Loading label="Загружаем отклики…" /> : visible.length ? visible.map(application => (
              <ApplicationCard
                key={application.id}
                application={application}
                structuredRequirements={vacancy.structuredRequirements}
                open={expandedId === application.id}
                onToggle={() => setExpandedId(expandedId === application.id ? '' : application.id)}
                onReview={updated => setApplications(items => items.map(item => item.id === updated.id ? updated : item))}
                onSignOut={onSignOut}
              />
            )) : <div className="empty-applications"><div><FileText size={22} /></div><h3>{query ? 'По этому имени отклики не найдены' : 'Пока нет откликов'}</h3>
              {!query && vacancy.acceptingApplications && <button className="button button-primary" type="button" onClick={() => void share(vacancy.id)}><Link2 size={14} /> Скопировать ссылку</button>}
            </div>}
          </section>
        </> : <div className="empty-vacancies"><BriefcaseBusiness size={26} /><h2>Пока нет вакансий</h2><p>Создайте вакансию и поделитесь ссылкой с соискателем.</p></div>}
      </div>
    </main>
    {editing && <VacancyEditor
      vacancy={editing === 'new' ? undefined : editing}
      onClose={() => setEditing(null)}
      onSignOut={onSignOut}
      onSaved={updated => {
        storeVacancy(updated);
        select(updated.id);
        setEditing(null);
        setNotice(editing === 'new' ? 'Вакансия опубликована.' : 'Вакансия обновлена.');
        if (editing === 'new') setShareUrl(candidateLink(updated.id));
      }}
    />}
  </div>;
}

function VacancyEditor({ vacancy, onClose, onSaved, onSignOut }: {
  vacancy?: HiringVacancy;
  onClose: () => void;
  onSaved: (item: HiringVacancy) => void;
  onSignOut: () => void;
}) {
  const [values, setValues] = useState(() => vacancyFormValues(vacancy));
  const [hhUrl, setHHUrl] = useState('');
  const [hhBusy, setHHBusy] = useState(false);
  const [requirementsPreview, setRequirementsPreview] = useState<{
    requiredCriteria: string[];
    preferredCriteria: string[];
    structuredRequirements: StructuredRequirement[];
    assisted: boolean;
  } | null>(null);
  const [error, setError] = useState('');
  const [busy, setBusy] = useState(false);
  const [normalizingRequirements, setNormalizingRequirements] = useState(false);
  const removableCriteriaCount = [values.required, values.preferred]
    .flatMap(value => value.split(/\r?\n/u))
    .filter(hasProtectedCandidateAttribute).length;

  function update(key: keyof VacancyFormValues, value: string) {
    setValues(current => ({ ...current, [key]: value }));
    if (key === 'required' || key === 'preferred' || key === 'description' || key === 'title') {
      setRequirementsPreview(null);
    }
  }

  async function analyzeRequirements() {
    setError('');
    setNormalizingRequirements(true);
    try {
      const result = await hiringRequest<{
        requiredCriteria: string[];
        preferredCriteria: string[];
        structuredRequirements: StructuredRequirement[];
        assisted: boolean;
      }>('/vacancies/normalize-requirements', {
        method: 'POST',
        body: {
          title: values.title,
          description: values.description,
          requiredCriteria: values.required.split('\n'),
          preferredCriteria: values.preferred.split('\n'),
        },
      });
      setRequirementsPreview(result);
    } catch (requestError) {
      if (requestError instanceof HttpError && requestError.status === 401) onSignOut();
      else setError(errorMessage(requestError));
    } finally {
      setNormalizingRequirements(false);
    }
  }

  function applyRequirementsPreview() {
    if (!requirementsPreview) return;
    setValues(current => ({
      ...current,
      required: requirementsPreview.requiredCriteria.join('\n'),
      preferred: requirementsPreview.preferredCriteria.join('\n'),
    }));
    setRequirementsPreview(null);
  }

  async function importFromHH() {
    setError('');
    setHHBusy(true);
    try {
      const result = await hiringRequest<{ vacancy: {
        title: string;
        companyName: string;
        companyWebsite: string;
        description: string;
        location: string;
        employmentType: string;
        salaryRange: string;
        requiredCriteria: string[];
        preferredCriteria: string[];
        structuredRequirements: StructuredRequirement[];
      } }>(
        '/vacancies/import-hh',
        { method: 'POST', body: { url: hhUrl } },
      );
      const imported = result.vacancy;
      setValues({
        title: imported.title,
        companyName: imported.companyName,
        companyWebsite: imported.companyWebsite,
        description: imported.description,
        location: imported.location,
        employmentType: imported.employmentType,
        salaryRange: imported.salaryRange,
        required: imported.requiredCriteria.join('\n'),
        preferred: imported.preferredCriteria.join('\n'),
      });
      setRequirementsPreview(null);
    } catch (requestError) {
      if (requestError instanceof HttpError && requestError.status === 401) onSignOut();
      else setError(errorMessage(requestError));
    } finally {
      setHHBusy(false);
    }
  }

  async function save(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    setError('');
    setBusy(true);
    const { required, preferred, ...fields } = values;
    try {
      const result = await hiringRequest<{ vacancy: HiringVacancy }>(vacancy ? '/vacancies/' + encodeURIComponent(vacancy.id) : '/vacancies', {
        method: vacancy ? 'PUT' : 'POST',
        body: { ...fields, requiredCriteria: required.split('\n'), preferredCriteria: preferred.split('\n') },
      });
      onSaved(result.vacancy);
    } catch (error) {
      if (error instanceof HttpError && error.status === 401) onSignOut();
      else setError(errorMessage(error));
    } finally {
      setBusy(false);
    }
  }

  function removePersonalCriteria() {
    setValues(current => ({
      ...current,
      required: removeProtectedCandidateCriteria(current.required).value,
      preferred: removeProtectedCandidateCriteria(current.preferred).value,
    }));
    setRequirementsPreview(null);
    setError('');
  }

  return <div className="overlay">
    <form className="dialog vacancy-dialog" role="dialog" aria-modal="true" aria-labelledby="vacancy-editor-title" onSubmit={save} onKeyDown={event => { if (event.key === 'Escape' && !busy) onClose(); }}>
      <button type="button" className="dialog-close" aria-label="Закрыть" onClick={onClose} disabled={busy}><X size={19} /></button>
      <h2 id="vacancy-editor-title">{vacancy ? 'Редактировать вакансию' : 'Новая вакансия'}</h2>
      <div className="hh-import">
        <label>Автозаполнить с HeadHunter<input type="url" inputMode="url" placeholder="https://hh.ru/vacancy/123456789" value={hhUrl} onChange={event => setHHUrl(event.target.value)} /></label>
        <button type="button" className="button button-outline" onClick={() => void importFromHH()} disabled={hhBusy || normalizingRequirements || !hhUrl.trim()}>
          <ArrowDownToLine size={15} />{hhBusy ? 'Загружаем вакансию…' : 'Загрузить с HH'}
        </button>
        <p>После импорта все поля ниже можно редактировать и дополнять вручную. До 24 требований в каждом списке.</p>
      </div>
      <label>Название вакансии<input autoFocus required maxLength={120} value={values.title} onChange={event => update('title', event.target.value)} /></label>
      <div className="field-pair">
        <label>Компания<input maxLength={120} value={values.companyName} onChange={event => update('companyName', event.target.value)} /></label>
        <label>Сайт работодателя<input type="url" maxLength={500} placeholder="https://company.example" value={values.companyWebsite} onChange={event => update('companyWebsite', event.target.value)} /></label>
      </div>
      <div className="field-pair">
        <label>Местоположение<input maxLength={160} value={values.location} onChange={event => update('location', event.target.value)} /></label>
        <label>Занятость<input maxLength={100} value={values.employmentType} onChange={event => update('employmentType', event.target.value)} /></label>
      </div>
      <label>Зарплатный диапазон<input maxLength={120} value={values.salaryRange} onChange={event => update('salaryRange', event.target.value)} /></label>
      <label>Описание вакансии<textarea required rows={3} maxLength={3000} value={values.description} onChange={event => update('description', event.target.value)} /></label>
      <div className="field-pair">
        <label>Обязательные требования<textarea className="criteria-textarea" required rows={5} placeholder="По одному требованию на строку" value={values.required} onChange={event => update('required', event.target.value)} /></label>
        <label>Желательные требования<textarea className="criteria-textarea" rows={5} placeholder="По одному требованию на строку" value={values.preferred} onChange={event => update('preferred', event.target.value)} /></label>
      </div>
      <button type="button" className="button button-outline normalize-requirements-button" onClick={() => void analyzeRequirements()} disabled={busy || normalizingRequirements || hhBusy || !values.title.trim() || !values.description.trim()}>
        <Sparkles size={15} />{normalizingRequirements ? 'Анализируем требования…' : 'Подготовить требования с ИИ'}
      </button>
      {removableCriteriaCount > 0 && <div className="criteria-cleanup">
        <p>Найдено пунктов про личные признаки: {removableCriteriaCount}. Остальные требования сохранятся.</p>
        <button type="button" className="button button-outline" onClick={removePersonalCriteria} disabled={busy}>
          <Trash2 size={14} /> Удалить эти пункты
        </button>
      </div>}
      {requirementsPreview && <div className="requirement-preview">
        <strong>{requirementsPreview.assisted ? 'Список требований после анализа ИИ' : 'Список для ручной проверки'}</strong>
        {!requirementsPreview.assisted && <p>AI-анализ недоступен; перед публикацией проверьте формулировки вручную.</p>}
        <span className="criteria-label"><span className="required-dot" /> ОБЯЗАТЕЛЬНЫЕ</span>
        {requirementsPreview.requiredCriteria.map((criterion, index) => <p key={`required-${index}`}>{criterion}</p>)}
        <span className="criteria-label"><span className="preferred-dot" /> ЖЕЛАТЕЛЬНЫЕ</span>
        {requirementsPreview.preferredCriteria.length
          ? requirementsPreview.preferredCriteria.map((criterion, index) => <p key={`preferred-${index}`}>{criterion}</p>)
          : <p>Не указаны</p>}
        <button type="button" className="button button-outline" onClick={applyRequirementsPreview} disabled={busy}>
          <Check size={14} /> Применить этот список
        </button>
      </div>}
      <Feedback error={error} />
      <div className="dialog-actions">
        <button type="button" className="button button-outline" onClick={onClose} disabled={busy}>Отмена</button>
        <button type="submit" className="button button-primary" disabled={busy || normalizingRequirements}>{busy ? 'Сохраняем…' : vacancy ? 'Сохранить изменения' : 'Опубликовать вакансию'}</button>
      </div>
    </form>
  </div>;
}

function ApplicationCard({ application, structuredRequirements, open, onToggle, onReview, onSignOut }: {
  application: HiringApplication;
  structuredRequirements: StructuredRequirement[];
  open: boolean;
  onToggle: () => void;
  onReview: (item: HiringApplication) => void;
  onSignOut: () => void;
}) {
  const { id, candidateName, candidateRole, profileSummary, email, profileLinks, resumeText, evidence, questions, answers, reviewedAt, analysisStatus, hasProfilePhoto, hasResumePdf } = application;
  const requirementEvidence = evidenceWithAnswers(evidence, questions, answers);
  const decision = reviewedAt ? application.decision : null;
  const [choice, setChoice] = useState<HiringDecision | ''>(decision ?? '');
  const [explanation, setExplanation] = useState(reviewedAt ? application.explanation : '');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const [saved, setSaved] = useState(false);

  async function review(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    setError('');
    setSaved(false);
    setBusy(true);
    try {
      const result = await hiringRequest<{ application: HiringApplication }>('/applications/' + encodeURIComponent(id) + '/review', {
        method: 'PATCH',
        body: { decision: choice, explanation },
      });
      onReview(result.application);
      setSaved(true);
    } catch (error) {
      if (error instanceof HttpError && error.status === 401) onSignOut();
      else setError(errorMessage(error));
    } finally {
      setBusy(false);
    }
  }

  return <article className="application-card">
    <button className="application-summary" aria-expanded={open} onClick={onToggle} type="button">
      <span className={`applicant-avatar ${hasProfilePhoto ? 'avatar-with-photo' : ''}`}>
        {hasProfilePhoto
          ? <img src={`/api/hiring/applications/${encodeURIComponent(id)}/photo`} alt="" loading="lazy" />
          : candidateName.split(/\s+/u).slice(0, 2).map(part => part[0]).join('')}
      </span>
      <span className="applicant-main"><strong>{candidateName}</strong><small>{candidateRole || email}</small></span>
      <span className={`decision-badge decision-${decision ?? 'pending'}`}><i />{decision === 'advance' ? 'Следующий этап' : decision === 'reject' ? 'Отказ' : 'На рассмотрении'}</span>
      <ChevronDown className={open ? 'chevron-open' : ''} size={16} />
    </button>
    {open && <div className="application-details">
      <section className="applicant-profile">
        <h4>Кандидат</h4>
        <a href={'mailto:' + email}>{email}</a>
        {profileSummary && <p>{profileSummary}</p>}
        {!!profileLinks.length && <div className="applicant-links">{profileLinks.map(link => <a key={link.url} href={link.url} target="_blank" rel="noreferrer">{link.label} <ArrowUpRight size={12} /></a>)}</div>}
        {hasResumePdf && <details className="applicant-resume">
          <summary>Открыть оригинал PDF</summary>
          <p><a href={`/api/hiring/applications/${encodeURIComponent(id)}/resume.pdf`} target="_blank" rel="noreferrer">Открыть PDF в новой вкладке <ArrowUpRight size={12} /></a></p>
          <iframe
            src={`/api/hiring/applications/${encodeURIComponent(id)}/resume.pdf`}
            title={`Резюме в PDF: ${candidateName}`}
            loading="lazy"
          />
        </details>}
        {resumeText && <details className="applicant-resume"><summary>{hasResumePdf ? 'Показать распознанный текст' : 'Читать резюме'}</summary><pre className="resume-extract">{resumeText}</pre></details>}
      </section>
      <GitHubAnalysisView report={application.githubAnalysis} />
      <section className="evaluation-panel">
        <h4>Требования и подтверждения</h4>
        <p className="analysis-status"><ShieldCheck size={15} />{analysisStatus === 'pending' ? 'ИИ готовит разбор.' : analysisStatus === 'manual_review' ? 'Доступна ручная проверка резюме и ответов.' : 'ИИ подобрал цитаты для проверки.'}</p>
        <ul className="evidence-list">{requirementEvidence.map((item, index) => {
          const statusLabel = item.status === 'confirmed'
            ? item.source === 'github' ? 'Подтверждён сигнал GitHub' : 'Подтверждено'
            : item.answer?.trim() ? 'Ответ требует проверки' : 'Нет подтверждения';
          const structured = structuredRequirements[index];
          const requirementLabel = structured?.sourceText === item.criterion
            ? `${structured.technology}${structured.minimumYears === null ? '' : ` · от ${structured.minimumYears} лет`}`
            : item.criterion;
          const sourceLabel = item.source === 'github'
            ? `GitHub${item.sourceLabel ? ` · ${item.sourceLabel}` : ''}`
            : item.source === 'answer' ? 'Ответ кандидата'
              : item.source === 'resume' ? 'Резюме' : '';
          return <li key={item.criterion}>
            <div className="evidence-requirement-heading">
              <strong>{requirementLabel}</strong>
              <span className={`evidence-status ${item.status === 'confirmed' ? 'evidence-status-confirmed' : ''}`}>{statusLabel}</span>
            </div>
            {sourceLabel && <span className="evidence-source">Источник: {sourceLabel}</span>}
            {item.evidence && <p className="evidence-quote">«{item.evidence}»</p>}
            {item.question && <p className="evidence-question">Вопрос: {item.question}</p>}
            {item.answer?.trim()
              ? <p className="evidence-answer">Ответ: {item.answer}</p>
              : item.question && <p className="evidence-question">Вопрос пропущен</p>}
            {!item.evidence && !item.answer?.trim() && <p className="evidence-quote">Подтверждение не найдено.</p>}
          </li>;
        })}</ul>
      </section>
      <form className="review-form" onSubmit={review}>
        <h4>Решение работодателя</h4>
        <label>Статус<select required value={choice} onChange={event => { setChoice(event.target.value as HiringDecision | ''); setSaved(false); }}>
          <option value="">Выберите решение</option><option value="advance">Пригласить на следующий этап</option><option value="reject">Завершить отбор</option>
        </select></label>
        <label>Комментарий кандидату<textarea required maxLength={1200} rows={3} value={explanation} onChange={event => { setExplanation(event.target.value); setSaved(false); }} /></label>
        <Feedback error={error} />
        {saved && <p className="workspace-notice" role="status"><CheckCircle2 size={15} /> Решение доступно кандидату на странице отклика.</p>}
        <button className="button button-primary" type="submit" disabled={busy}>{busy ? 'Сохраняем…' : 'Сохранить решение'}</button>
      </form>
    </div>}
  </article>;
}
