export const JOB_STATUSES = [
  "已投递",
  "测评",
  "简历初筛",
  "一面",
  "二面",
  "offer",
  "拒绝",
  "失联"
] as const;

export type JobStatus = (typeof JOB_STATUSES)[number];

export const TAG_KINDS = ["skill", "preference"] as const;

export type TagKind = (typeof TAG_KINDS)[number];

export const MATERIAL_CATEGORIES = ["project", "internship", "paper", "interview"] as const;

export type MaterialCategory = (typeof MATERIAL_CATEGORIES)[number];

export const MATERIAL_FORMATS = ["markdown", "pdf"] as const;

export type MaterialFormat = (typeof MATERIAL_FORMATS)[number];

export const MATERIAL_PARSE_MODES = ["qa", "archive"] as const;

export type MaterialParseMode = (typeof MATERIAL_PARSE_MODES)[number];

export const RESUME_FORMATS = ["docx", "pdf"] as const;

export type ResumeFormat = (typeof RESUME_FORMATS)[number];

export const AI_PROVIDER_MODES = ["http"] as const;

export type AiProviderMode = (typeof AI_PROVIDER_MODES)[number];

export const PARSE_STATUSES = ["READY", "NEEDS_USER_ACTION", "FAILED"] as const;

export type ParseStatus = (typeof PARSE_STATUSES)[number];

export const REMINDER_TYPES = ["assessment", "interview", "deadline"] as const;

export type ReminderType = (typeof REMINDER_TYPES)[number];

export const REMINDER_URGENCIES = ["overdue", "today", "upcoming"] as const;

export type ReminderUrgency = (typeof REMINDER_URGENCIES)[number];

export interface Tag {
  id: string;
  name: string;
  kind: TagKind;
  createdAt: string;
}

export interface JobRecord {
  id: string;
  company: string;
  title: string;
  unit: string | null;
  url: string | null;
  location: string | null;
  type: string | null;
  status: JobStatus;
  jdRaw: string | null;
  applicationDate: string | null;
  assessmentTime: string | null;
  interviewTime: string | null;
  deadlineTime: string | null;
  feedback: string | null;
  tags: Tag[];
  createdAt: string;
  updatedAt: string;
}

export interface CreateJobInput {
  company: string;
  title: string;
  unit?: string;
  url?: string;
  location?: string;
  type?: string;
  jdRaw?: string;
  applicationDate?: string;
  assessmentTime?: string;
  interviewTime?: string;
  deadlineTime?: string;
  feedback?: string;
  tagIds?: string[];
}

export interface UpdateJobInput extends CreateJobInput {
  id: string;
}

export interface CreateTagInput {
  name: string;
  kind: TagKind;
}

export interface JobFilter {
  query?: string;
  status?: JobStatus | "";
  tagId?: string;
}

export interface BackupData {
  version: 1;
  exportedAt: string;
  jobs: JobRecord[];
  tags: Tag[];
  materials?: Material[];
  resumes?: ResumeVersion[];
  aiReports?: AiAnalysisHistoryItem[];
}

export interface BackupResult {
  canceled: boolean;
  path?: string;
  jobCount: number;
  tagCount: number;
  materialCount: number;
  resumeCount: number;
  aiReportCount: number;
  message: string;
}

export interface Material {
  id: string;
  category: MaterialCategory;
  name: string;
  displayName: string;
  note: string | null;
  originalPath: string;
  storedPath: string;
  format: MaterialFormat;
  parseMode: MaterialParseMode;
  sizeBytes: number;
  createdAt: string;
  updatedAt: string;
}

export interface ImportMaterialInput {
  category: MaterialCategory;
  filePath: string;
}

export interface UpdateMaterialInput {
  id: string;
  category: MaterialCategory;
  displayName: string;
  note?: string;
}

export interface MaterialImportResult {
  canceled: boolean;
  material?: Material;
  message: string;
}

export interface MaterialOpenResult {
  ok: boolean;
  path?: string;
  message: string;
}

export interface MaterialDeleteResult {
  deleted: boolean;
  id: string;
  message: string;
}

export interface ResumeVersion {
  id: string;
  name: string;
  versionName: string;
  targetRole: string | null;
  note: string | null;
  originalPath: string;
  storedPath: string;
  format: ResumeFormat;
  sizeBytes: number;
  createdAt: string;
  updatedAt: string;
}

export interface ImportResumeInput {
  filePath: string;
}

export interface UpdateResumeInput {
  id: string;
  versionName: string;
  targetRole?: string;
  note?: string;
}

export interface ResumeImportResult {
  canceled: boolean;
  resume?: ResumeVersion;
  message: string;
}

export interface ResumeOpenResult {
  ok: boolean;
  path?: string;
  message: string;
}

export interface ResumeExportResult {
  canceled: boolean;
  path?: string;
  message: string;
}

export interface ResumeDeleteResult {
  deleted: boolean;
  id: string;
  message: string;
}

export interface JobReminder {
  id: string;
  jobId: string;
  company: string;
  title: string;
  type: ReminderType;
  label: string;
  dueAt: string;
  urgency: ReminderUrgency;
  daysUntil: number;
}

export interface JobStatistics {
  totalJobs: number;
  activeJobs: number;
  offerJobs: number;
  rejectedJobs: number;
  lostJobs: number;
  offerRate: number;
  statusCounts: Record<JobStatus, number>;
  monthlyApplications: Array<{
    month: string;
    count: number;
  }>;
  typeCounts: Array<{
    type: string;
    count: number;
  }>;
}

export interface AiConfig {
  mode: AiProviderMode;
  endpoint: string;
  apiKey: string;
  model: string;
}

export interface RunAiAnalysisInput {
  jobId: string;
  resumeId: string;
}

export interface AiAnalysisReport {
  score: number;
  businessProjectScore: number;
  skillsScore: number;
  backgroundScore: number;
  educationScore: number;
  parsingQualityScore: number;
  missingSkills: string[];
  suggestions: string[];
  jdHighlights: string[];
  interviewQuestions: string[];
  generatedAt: string;
  provider: "http";
}

export interface AiAnalysisHistoryItem {
  id: string;
  jobId: string;
  resumeId: string;
  company: string;
  jobTitle: string;
  resumeVersionName: string;
  report: AiAnalysisReport;
  createdAt: string;
}

export interface AiAnalysisDeleteResult {
  deleted: boolean;
  id: string;
  message: string;
}

export interface JobDraft {
  company: string;
  title: string;
  url: string;
  location?: string;
  type?: string;
  jdRaw?: string;
}

export interface ParseUrlInput {
  url: string;
}

export type ParseProgressStage = "fetching" | "checking" | "extracting" | "completed" | "failed";

export interface ParseProgress {
  stage: ParseProgressStage;
  message: string;
}

export interface ParseUrlResult {
  status: ParseStatus;
  draft: JobDraft;
  message: string;
  evidence: {
    finalUrl: string;
    title?: string;
    bodySample?: string;
  };
}

export interface UpdateJobStatusInput {
  id: string;
  status: JobStatus;
}

export interface AppInfo {
  dbPath: string;
}
