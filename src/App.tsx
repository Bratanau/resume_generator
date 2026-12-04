import { useCallback, useEffect, useState, type FormEvent } from 'react';
import { ArrowRight, LockKeyhole } from 'lucide-react';
import { Brand, errorMessage, Feedback, Loading } from './components/HiringCommon.tsx';
import { HiringWorkspace } from './components/HiringWorkspace.tsx';
import { CandidateApplication } from './components/CandidateApplication.tsx';
import { RoleEntry } from './components/RoleEntry.tsx';
import { hiringRequest, type Session } from './hiring-client.ts';

type TelegramWebApp = {
  ready: () => void;
  expand: () => void;
  setHeaderColor?: (color: string) => void;
  setBackgroundColor?: (color: string) => void;
};

declare global {
  interface Window {
    Telegram?: { WebApp?: TelegramWebApp };
  }
}

function App() {
  const query = new URLSearchParams(window.location.search);
  const vacancyId = query.get('vacancy') ?? '';
  const [view, setView] = useState(() => query.get('view') ?? (vacancyId ? 'candidate' : ''));
  const [candidateInvitationCode, setCandidateInvitationCode] = useState('');
  const [session, setSession] = useState<Session | null>(null);
  const [error, setError] = useState('');
  const onSignOut = useCallback(() => setSession(current => current && ({ ...current, authenticated: false })), []);

  useEffect(() => {
    const webApp = window.Telegram?.WebApp;
    if (!webApp) return;
    webApp.ready();
    webApp.expand();
    webApp.setHeaderColor?.('#f7f8f5');
    webApp.setBackgroundColor?.('#f7f8f5');
    document.documentElement.classList.add('telegram-mini-app');
    return () => document.documentElement.classList.remove('telegram-mini-app');
  }, []);

  useEffect(() => {
    const controller = new AbortController();
    hiringRequest<Session>('/session', { signal: controller.signal })
      .then(setSession)
      .catch(error => { if (!controller.signal.aborted) setError(errorMessage(error)); });
    return () => controller.abort();
  }, []);

  if (!session) return <main className="login-shell"><Brand />
    {error ? <Feedback error={error} /> : <Loading label="Загружаем приложение…" />}
  </main>;

  function navigateTo(targetView: string, targetVacancyId = '') {
    const url = new URL(window.location.href);
    if (targetView) url.searchParams.set('view', targetView);
    else url.searchParams.delete('view');
    if (targetVacancyId) url.searchParams.set('vacancy', targetVacancyId);
    else url.searchParams.delete('vacancy');
    window.history.pushState(null, '', url);
    setView(targetView);
  }

  if (view === 'candidate' && vacancyId) {
    return <CandidateApplication
      vacancyId={vacancyId}
      invitationCode={candidateInvitationCode}
      session={session}
    />;
  }

  if (view === 'candidate' || !view) {
    return <RoleEntry
      onRecruiter={() => navigateTo('recruiter')}
      onCandidate={(code, vacancy) => {
        setCandidateInvitationCode(code);
        try { window.sessionStorage.setItem('cvision.invitation.' + vacancy.id, code); } catch { /* Optional recovery for page refreshes. */ }
        navigateTo('candidate', vacancy.id);
      }}
    />;
  }

  if (!session.authenticated) {
    return <EmployerLogin demoMode={session.demoMode} onLogin={() => setSession({ ...session, authenticated: true })} />;
  }

  return <HiringWorkspace
    demoMode={session.demoMode}
    initialVacancyId={query.get('vacancy') ?? ''}
    onSignOut={onSignOut}
  />;
}

function EmployerLogin({ demoMode, onLogin }: { demoMode: boolean; onLogin: () => void }) {
  const [password, setPassword] = useState('');
  const [error, setError] = useState('');
  const [busy, setBusy] = useState(false);

  async function signIn(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    setError('');
    setBusy(true);
    try {
      await hiringRequest('/session', { method: 'POST', body: { password } });
      onLogin();
    } catch (error) {
      setError(errorMessage(error));
    } finally {
      setBusy(false);
    }
  }

  return <main className="login-shell">
    <Brand />
    <form className="candidate-card login-card" onSubmit={signIn}>
      <div className="card-title"><span className="step-kicker"><LockKeyhole size={13} /> КАБИНЕТ HR</span><h1>Вход для работодателя</h1></div>
      <label>Пароль<input type="password" autoComplete="current-password" required maxLength={256} value={password} onChange={event => setPassword(event.target.value)} /></label>
      {demoMode && <p className="demo-warning">Локальная демонстрация. Пароль <strong>demo</strong>. Используйте вымышленные данные.</p>}
      <Feedback error={error} />
      <button type="submit" className="button button-primary candidate-submit" disabled={busy}>{busy ? 'Входим…' : 'Войти'} <ArrowRight size={15} /></button>
    </form>
  </main>;
}

export default App;
