import { useState, type FormEvent } from 'react';
import { ArrowLeft, ArrowRight, BriefcaseBusiness, CheckCircle2, Hash, UsersRound } from 'lucide-react';
import type { HiringVacancy } from '../../server/hiring/hiring-types.ts';
import { hiringRequest } from '../hiring-client.ts';
import { Brand, errorMessage, Feedback } from './HiringCommon.tsx';

export function RoleEntry({ onRecruiter, onCandidate }: {
  onRecruiter: () => void;
  onCandidate: (code: string, vacancy: HiringVacancy) => void;
}) {
  const [enteringCode, setEnteringCode] = useState(false);
  const [code, setCode] = useState('');
  const [error, setError] = useState('');
  const [busy, setBusy] = useState(false);

  async function continueWithCode(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    setError('');
    setBusy(true);
    try {
      const result = await hiringRequest<{ vacancy: HiringVacancy }>('/public/invitations/lookup', {
        method: 'POST',
        body: { code },
      });
      onCandidate(code, result.vacancy);
    } catch (requestError) {
      setError(errorMessage(requestError));
    } finally {
      setBusy(false);
    }
  }

  return <main className="entry-shell">
    <header className="entry-header"><Brand /><span className="entry-status"><i /> Подбор без лишнего шума</span></header>
    <section className="entry-content">
      <div className="entry-eyebrow"><span /> CVISION · ПЛАТФОРМА НАЙМА</div>
      <h1>Люди.<br /><span>Работа начинается</span><br />с диалога.</h1>
      <p className="entry-lead">Рекрутер и кандидат встречаются здесь, чтобы обсудить опыт по делу — спокойно и без лишних этапов.</p>
      {!enteringCode ? <div className="entry-roles" aria-label="Выберите роль">
        <button className="entry-role-card entry-role-recruiter" type="button" onClick={onRecruiter}>
          <span className="entry-role-icon"><BriefcaseBusiness size={21} /></span>
          <span className="entry-role-copy"><strong>Я рекрутер</strong><small>Создать вакансию и посмотреть отклики</small></span>
          <ArrowRight size={18} />
        </button>
        <button className="entry-role-card" type="button" onClick={() => { setEnteringCode(true); setError(''); }}>
          <span className="entry-role-icon entry-role-icon-candidate"><UsersRound size={21} /></span>
          <span className="entry-role-copy"><strong>Я кандидат</strong><small>Продолжить по коду приглашения</small></span>
          <ArrowRight size={18} />
        </button>
      </div> : <form className="entry-code-card" onSubmit={continueWithCode}>
        <button type="button" className="entry-back" onClick={() => { setEnteringCode(false); setError(''); }}><ArrowLeft size={15} /> Выбрать роль</button>
        <div className="entry-code-title"><span><Hash size={18} /></span><div><h2>Код приглашения</h2><p>Введите 8 цифр, которые прислал рекрутер.</p></div></div>
        <label htmlFor="candidate-invitation-code">Ваш код</label>
        <input
          id="candidate-invitation-code"
          className="entry-code-input"
          inputMode="numeric"
          autoComplete="one-time-code"
          pattern="[0-9]{8}"
          maxLength={8}
          required
          value={code}
          onChange={event => setCode(event.target.value.replace(/\D/gu, '').slice(0, 8))}
          placeholder="••••••••"
        />
        <Feedback error={error} />
        <button className="button button-primary entry-continue" type="submit" disabled={busy || code.length !== 8}>
          {busy ? 'Проверяем код…' : 'Продолжить'} {!busy && <ArrowRight size={16} />}
        </button>
        <p className="entry-code-note"><CheckCircle2 size={14} /> Код действует 30 дней и используется один раз.</p>
      </form>}
      <div className="entry-trust"><span><CheckCircle2 size={15} /> Решение всегда принимает человек</span><span><CheckCircle2 size={15} /> Вопросы только по требованиям вакансии</span></div>
      <footer className="entry-footer">Люди · CVision <span>Понятный найм начинается с разговора</span></footer>
    </section>
  </main>;
}
