import { CircleHelp, LoaderCircle } from 'lucide-react';

export function Brand({ small = false }: { small?: boolean }) {
  return <a className={`brand ${small ? 'brand-small' : ''}`} href="/" aria-label="Люди — кабинет работодателя">
    <span className="brand-symbol"><i /><i /><i /><i /></span><span>люди<span className="brand-dot">.</span></span>
  </a>;
}

export function Feedback({ error }: { error: string }) {
  return error ? <div className="form-alert" role="alert"><CircleHelp size={15} />{error}</div> : null;
}

export function Loading({ label }: { label: string }) {
  return <div className="loading-line" role="status"><LoaderCircle className="spin" size={18} />{label}</div>;
}

export function errorMessage(error: unknown): string {
  return error instanceof Error ? error.message : 'Не удалось выполнить действие.';
}
