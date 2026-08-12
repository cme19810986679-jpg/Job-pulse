import {
  JOB_STATUSES,
  AI_PROVIDER_MODES,
  MATERIAL_CATEGORIES,
  RESUME_FORMATS,
  TAG_KINDS,
  type AiProviderMode,
  type BackupData,
  type CreateJobInput,
  type CreateTagInput,
  type ImportMaterialInput,
  type ImportResumeInput,
  type MaterialCategory,
  type MaterialFormat,
  type ParseUrlInput,
  type ResumeFormat,
  type RunAiAnalysisInput,
  type JobStatus,
  type TagKind,
  type UpdateMaterialInput,
  type UpdateJobInput,
  type UpdateResumeInput
} from "./types.js";

export const isJobStatus = (value: string): value is JobStatus =>
  JOB_STATUSES.includes(value as JobStatus);

export const isTagKind = (value: string): value is TagKind =>
  TAG_KINDS.includes(value as TagKind);

export const isMaterialCategory = (value: string): value is MaterialCategory =>
  MATERIAL_CATEGORIES.includes(value as MaterialCategory);

export const isAiProviderMode = (value: string): value is AiProviderMode =>
  AI_PROVIDER_MODES.includes(value as AiProviderMode);

const trimOptional = (value?: string): string | null => {
  const trimmed = value?.trim() ?? "";
  return trimmed.length > 0 ? trimmed : null;
};

const normalizeAssessmentDate = (value?: string): string | null => {
  const trimmed = trimOptional(value);
  return trimmed?.replace(/^(\d{4}-\d{2}-\d{2})T\d{2}:\d{2}$/, "$1") ?? null;
};

export const normalizeCreateJobInput = (input: CreateJobInput): CreateJobInput => ({
  company: input.company.trim(),
  title: input.title.trim(),
  unit: trimOptional(input.unit) ?? undefined,
  url: trimOptional(input.url) ?? undefined,
  location: trimOptional(input.location) ?? undefined,
  type: trimOptional(input.type) ?? undefined,
  jdRaw: trimOptional(input.jdRaw) ?? undefined,
  applicationDate: trimOptional(input.applicationDate) ?? undefined,
  assessmentTime: normalizeAssessmentDate(input.assessmentTime) ?? undefined,
  interviewTime: trimOptional(input.interviewTime) ?? undefined,
  deadlineTime: trimOptional(input.deadlineTime) ?? undefined,
  feedback: trimOptional(input.feedback) ?? undefined,
  tagIds: input.tagIds ?? []
});

export const normalizeUpdateJobInput = (input: UpdateJobInput): UpdateJobInput => ({
  id: input.id,
  ...normalizeCreateJobInput(input)
});

export const validateCreateJobInput = (input: CreateJobInput): string[] => {
const errors: string[] = [];
  const normalized = normalizeCreateJobInput(input);

  if (!normalized.company) errors.push("公司名称不能为空");
  if (!normalized.title) errors.push("岗位名称不能为空");

  if (normalized.url) {
    try {
      const url = new URL(normalized.url);
      if (!["http:", "https:"].includes(url.protocol)) {
        errors.push("岗位链接必须是 http 或 https");
      }
    } catch {
      errors.push("岗位链接格式不正确");
    }
  }

  if (normalized.applicationDate && !/^\d{4}-\d{2}-\d{2}$/.test(normalized.applicationDate)) {
    errors.push("投递日期格式不正确");
  }

  if (normalized.assessmentTime && !/^\d{4}-\d{2}-\d{2}$/.test(normalized.assessmentTime)) {
    errors.push("测评日期格式不正确");
  }

  const dateTimeFields = [
    ["面试时间", normalized.interviewTime],
    ["截止时间", normalized.deadlineTime]
  ] as const;
  for (const [label, value] of dateTimeFields) {
    if (value && !/^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}$/.test(value)) {
      errors.push(`${label}格式不正确`);
    }
  }

  return errors;
};

export const validateUpdateJobInput = (input: UpdateJobInput): string[] => {
  const errors = validateCreateJobInput(input);
  if (!input.id.trim()) errors.push("岗位记录 ID 不能为空");
  return errors;
};

export const normalizeCreateTagInput = (input: CreateTagInput): CreateTagInput => ({
  name: input.name.trim(),
  kind: input.kind
});

export const validateCreateTagInput = (input: CreateTagInput): string[] => {
  const errors: string[] = [];
  const normalized = normalizeCreateTagInput(input);

  if (!normalized.name) errors.push("标签名称不能为空");
  if (!isTagKind(normalized.kind)) errors.push("标签类型不正确");

  return errors;
};

export const validateBackupData = (data: BackupData): string[] => {
  const errors: string[] = [];
  if (data.version !== 1) errors.push("备份版本不支持");
  if (!Array.isArray(data.jobs)) errors.push("备份岗位数据不正确");
  if (!Array.isArray(data.tags)) errors.push("备份标签数据不正确");
  if (data.materials !== undefined && !Array.isArray(data.materials)) {
    errors.push("备份素材数据不正确");
  }
  if (data.resumes !== undefined && !Array.isArray(data.resumes)) {
    errors.push("备份简历数据不正确");
  }
  if (data.aiReports !== undefined && !Array.isArray(data.aiReports)) {
    errors.push("备份 AI 报告数据不正确");
  }
  return errors;
};

export const materialFormatFromPath = (filePath: string): MaterialFormat | null => {
  const lowerPath = filePath.toLowerCase();
  if (lowerPath.endsWith(".md") || lowerPath.endsWith(".markdown")) return "markdown";
  if (lowerPath.endsWith(".pdf")) return "pdf";
  return null;
};

export const validateImportMaterialInput = (input: ImportMaterialInput): string[] => {
  const errors: string[] = [];
  const filePath = input.filePath.trim();
  const format = materialFormatFromPath(filePath);

  if (!isMaterialCategory(input.category)) errors.push("素材分类不正确");
  if (!filePath) errors.push("素材文件路径不能为空");
  if (!format) errors.push("素材文件仅支持 Markdown 或 PDF");
  if (input.category === "paper" && format && format !== "pdf") {
    errors.push("论文材料仅支持 PDF");
  }
  if (format === "pdf" && input.category !== "paper") {
    errors.push("PDF 仅作为论文材料存档");
  }

  return errors;
};

export const validateUpdateMaterialInput = (
  input: UpdateMaterialInput,
  format: MaterialFormat
): string[] => {
  const errors: string[] = [];
  if (!input.id.trim()) errors.push("素材 ID 不能为空");
  if (!input.displayName.trim()) errors.push("素材显示名称不能为空");
  if (!isMaterialCategory(input.category)) errors.push("素材分类不正确");
  if (input.category === "paper" && format !== "pdf") {
    errors.push("论文材料仅支持 PDF");
  }
  if (format === "pdf" && input.category !== "paper") {
    errors.push("PDF 仅作为论文材料存档");
  }
  return errors;
};

export const resumeFormatFromPath = (filePath: string): ResumeFormat | null => {
  const lowerPath = filePath.toLowerCase();
  if (lowerPath.endsWith(".docx")) return "docx";
  if (lowerPath.endsWith(".pdf")) return "pdf";
  return null;
};

export const validateImportResumeInput = (input: ImportResumeInput): string[] => {
  const errors: string[] = [];
  const filePath = input.filePath.trim();
  const format = resumeFormatFromPath(filePath);

  if (!filePath) errors.push("Resume file path is required");
  if (!format || !RESUME_FORMATS.includes(format)) errors.push("Resume only supports DOCX or PDF");

  return errors;
};

export const validateUpdateResumeInput = (input: UpdateResumeInput): string[] => {
  const errors: string[] = [];
  if (!input.id.trim()) errors.push("Resume id is required");
  if (!input.versionName.trim()) errors.push("Resume version name is required");
  if (/[<>:"/\\|?*\u0000-\u001F]/.test(input.versionName)) {
    errors.push("简历版本名称不能包含文件名特殊字符");
  }
  return errors;
};

export const validateRunAiAnalysisInput = (input: RunAiAnalysisInput): string[] => {
  const errors: string[] = [];

  if (!input.jobId.trim()) errors.push("请选择岗位");
  if (!input.resumeId.trim()) errors.push("请选择简历");

  return errors;
};

export const validateParseUrlInput = (input: ParseUrlInput): string[] => {
  const errors: string[] = [];
  const urlText = input.url.trim();
  if (!urlText) {
    errors.push("岗位链接不能为空");
    return errors;
  }

  try {
    const url = new URL(urlText);
    if (!["http:", "https:"].includes(url.protocol)) {
      errors.push("岗位链接必须是 http 或 https");
    }
  } catch {
    errors.push("岗位链接格式不正确");
  }

  return errors;
};

export const assertValidJobStatus = (status: string): JobStatus => {
  if (!isJobStatus(status)) {
    throw new Error(`非法岗位状态：${status}`);
  }
  return status;
};
