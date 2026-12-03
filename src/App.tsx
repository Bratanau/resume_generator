import { useCallback, useEffect, useState, type FormEvent } from 'react';
import { ArrowRight, LockKeyhole } from 'lucide-react';
import { Brand, errorMessage, Feedback, Loading } from './components/HiringCommon.tsx';
import { HiringWorkspace } from './components/HiringWorkspace.tsx';
import { CandidateApplication } from './components/CandidateApplication.tsx';
import { hiringRequest, type Session } from './hiring-client.ts';

function App() {
  const query = new URLSearchParams(window.location.search);
  const isCandidate = query.get('view') === 'candidate';
  const [session, setSession] = useState<Session | null>(null);
  const [error, setError] = useState('');
  const onSignOut = useCallback(() => setSession(current => current && ({ ...current, authenticated: false })), []);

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

  if (isCandidate) {
    return <CandidateApplication vacancyId={query.get('vacancy') ?? ''} session={session} />;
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
