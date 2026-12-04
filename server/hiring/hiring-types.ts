import type { CandidateLink } from './candidate-profile.ts';
import type { GitHubAnalysis } from './github-analysis.ts';

export type StructuredRequirement = {
  sourceText: string;
  normalizedText?: string;
  technology: string;
  minimumYears: number | null;
  question: string;
  needsReview: boolean;
};

export type CandidateFeedback = {
  summary: string;
  strengths: string[];
  missingInformation: string[];
  resumeSuggestions: string[];
  githubSuggestions: string[];
};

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
  structuredRequirements: StructuredRequirement[];
  createdAt: string;
  acceptingApplications: boolean;
};

export type HiringEvidence = {
  criterion: string;
  status: 'confirmed' | 'not_confirmed';
  evidence: string;
  source?: 'resume' | 'github' | 'answer';
  sourceLabel?: string;
  question?: string;
  answer?: string;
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
  githubAnalysis: GitHubAnalysis;
  candidateFeedback: CandidateFeedback | null;
  profilePhoto?: string;
  hasProfilePhoto: boolean;
  hasResumePdf: boolean;
  resumePdfBase64?: string;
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
  structuredRequirements?: StructuredRequirement[];
  questionCriteriaIndices?: number[];
  assisted: boolean;
  githubAnalysis: GitHubAnalysis;
};

export type DraftPayload = {
  vacancy: HiringVacancy;
  candidateName: string;
  email: string;
  resumeText: string;
  resumePdfBase64?: string;
  profilePhoto?: string;
  consentAt: string;
  analysis: ResumeAnalysis;
  answers: string[];
  skippedQuestions?: boolean[];
  candidateFeedback?: CandidateFeedback | null;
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
  candidateFeedback?: CandidateFeedback | null;
};
