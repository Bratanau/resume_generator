import type { CandidateLink } from './candidate-profile.ts';

export type HiringVacancy = {
  id: string;
  title: string;
  companyName: string;
  companyWebsite: string;
  description: string;
  location: string;
  employmentType: string;
  salaryRange: string;
  requiredCriteria: string[];
  preferredCriteria: string[];
  createdAt: string;
  acceptingApplications: boolean;
};

export type HiringEvidence = {
  criterion: string;
  status: 'confirmed' | 'not_confirmed';
  evidence: string;
};

export type HiringDecision = 'advance' | 'reject';
export type AnalysisStatus = 'pending' | 'ready' | 'manual_review';

export type HiringApplication = {
  id: string;
  vacancyId: string;
  candidateName: string;
  email: string;
  candidateRole: string;
  profileSummary: string;
  resumeText: string;
  profileLinks: CandidateLink[];
  profilePhoto: string;
  questions: string[];
  answers: string[];
  decision: HiringDecision | null;
  explanation: string;
  evidence: HiringEvidence[];
  analysisStatus: AnalysisStatus;
  reviewedAt: string;
  submittedAt: string;
  consentAt: string;
  durationSeconds: number;
};

export type ResumeAnalysis = {
  candidateRole: string;
  summary: string;
  criteria: HiringEvidence[];
  questions: string[];
  assisted: boolean;
};

export type DraftPayload = {
  vacancy: HiringVacancy;
  candidateName: string;
  email: string;
  resumeText: string;
  consentAt: string;
  analysis: ResumeAnalysis;
  answers: string[];
};

export type CandidateDraft = {
  id: string;
  tokenHash: string;
  vacancyId: string;
  expiresAt: string;
  payload: DraftPayload | null;
};

export type CandidateReceipt = {
  id: string;
  decision: HiringDecision | null;
  explanation: string;
};
