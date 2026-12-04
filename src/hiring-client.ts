import type { CandidateFeedback, CandidateReceipt, ResumeAnalysis } from '../server/hiring/hiring-types.ts';

export type Session = { authenticated: boolean; demoMode: boolean; githubAnalysisEnabled: boolean; retentionDays: number };
export type PublicDraft = {
  candidateName: string;
  analysis: ResumeAnalysis;
  answers: string[];
  skippedQuestions?: boolean[];
  candidateFeedback?: CandidateFeedback | null;
};
export type CandidateState = { draft: PublicDraft; receipt?: never } | { receipt: CandidateReceipt; draft?: never };

export class HttpError extends Error {
  constructor(readonly status: number, message: string) {
    super(message);
  }
}

export async function hiringRequest<T>(
  route: string,
  options: { method?: string; body?: unknown; token?: string; signal?: AbortSignal } = {},
): Promise<T> {
  const { method, body, token, signal } = options;
  let response: Response;
  try {
    response = await fetch('/api/hiring' + route, {
      method,
      signal,
      headers: {
        ...(body !== undefined ? { 'Content-Type': 'application/json' } : {}),
        ...(token ? { Authorization: 'Bearer ' + token } : {}),
      },
      body: body === undefined ? undefined : JSON.stringify(body),
    });
  } catch (error) {
    if (signal?.aborted) throw error;
    throw new Error('Не удалось связаться с сервером. Проверьте соединение и попробуйте ещё раз.');
  }
  let payload: T & { error?: string };
  try {
    payload = await response.json();
  } catch {
    throw new HttpError(response.status, 'Сервер временно недоступен. Попробуйте ещё раз.');
  }
  if (!response.ok) throw new HttpError(response.status, payload.error ?? 'Не удалось выполнить запрос.');
  return payload;
}

export function candidateLink(vacancyId: string): string {
  const url = new URL('/', window.location.origin);
  url.searchParams.set('view', 'candidate');
  url.searchParams.set('vacancy', vacancyId);
  return url.toString();
}
