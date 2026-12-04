import { ArrowUpRight, Github } from 'lucide-react';
import type { GitHubAnalysis, GitHubPractice, GitHubSkillLevel } from '../../server/hiring/github-analysis.ts';

const skillLabels: Record<GitHubSkillLevel, string> = {
  foundational: 'Начальный сигнал',
  working: 'Рабочий сигнал',
  advanced: 'Продвинутый сигнал',
  insufficient_evidence: 'Недостаточно данных',
};

function EvidenceGroup({ title, items }: { title: string; items: GitHubPractice[] }) {
  if (!items.length) return null;
  return <div className="github-practices">
    <strong>{title}</strong>
    <ul>{items.map((item, index) => <li key={`${item.name}-${index}`}>{item.name}<q>{item.evidence}</q></li>)}</ul>
  </div>;
}

export function GitHubAnalysisView({ report }: { report: GitHubAnalysis }) {
  if (report.status === 'not_found') return null;

  return <section className="github-analysis" aria-label="Анализ GitHub">
    <h3><Github size={16} /> Анализ публичных GitHub-проектов</h3>
    {report.summary && <p className="github-analysis-summary">{report.summary}</p>}
    {report.message && <p className="github-analysis-message">{report.message}</p>}
    {!!report.repositories.length && <div className="github-repositories">
      {report.repositories.map(repository => <article className="github-repository" key={repository.url}>
            <h4><a href={repository.url} target="_blank" rel="noreferrer">{repository.name} <ArrowUpRight size={12} /></a></h4>
            {repository.summary && <p>{repository.summary}</p>}
            {repository.distinction && <p className="github-repository-distinction"><strong>Интересное решение:</strong> {repository.distinction}{repository.distinctionEvidence && <q>{repository.distinctionEvidence}</q>}</p>}
            <div className="github-repo-meta">
              {repository.languages?.map(language => <span key={language.name}>{language.name} · {language.share}%</span>)}
              {repository.stars > 0 && <span>{repository.stars} ★</span>}
              {repository.defaultBranch && <span>Ветка: {repository.defaultBranch}</span>}
              {Number.isFinite(Date.parse(repository.updatedAt)) && <span>Обновлён: {new Date(repository.updatedAt).toLocaleDateString('ru-RU')}</span>}
            </div>
            {!!repository.skills?.length && <div className="github-skill-list">
              <strong>Стек и предварительная оценка по реализации</strong>
              {repository.skills?.map((skill, index) => <div className="github-skill" key={`${skill.technology}-${index}`}>
                <span><b>{skill.technology}</b><small>{skillLabels[skill.level]}</small></span>
                {skill.evidence && <q>{skill.evidence}</q>}
              </div>)}
            </div>}
            <EvidenceGroup title="Архитектура" items={repository.architecture ?? []} />
            <EvidenceGroup title="Практики разработки" items={repository.practices ?? []} />
            <EvidenceGroup title="Найденные сигналы качества и поставки" items={repository.engineeringSignals ?? []} />
            {!!repository.verificationQuestions?.length && <div className="github-followups">
              <strong>Что уточнить у кандидата</strong>
              <ol>{repository.verificationQuestions?.map((question, index) => <li key={index}>{question}</li>)}</ol>
            </div>}
      </article>)}
    </div>}
    {report.status === 'analyzed' && <p className="github-analysis-disclaimer">Отчёт основан на ограниченном наборе публичных файлов. Он не подтверждает авторство или фактический уровень навыка кандидата.</p>}
  </section>;
}
