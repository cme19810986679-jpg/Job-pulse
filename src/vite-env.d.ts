/// <reference types="vite/client" />

import type {
  AppInfo,
  AiAnalysisDeleteResult,
  AiAnalysisHistoryItem,
  BackupResult,
  CreateJobInput,
  CreateTagInput,
  ImportMaterialInput,
  ImportResumeInput,
  JobFilter,
  JobRecord,
  JobStatus,
  AiAnalysisReport,
  Material,
  MaterialCategory,
  MaterialDeleteResult,
  MaterialImportResult,
  MaterialOpenResult,
  ParseUrlInput,
  ParseProgress,
  ParseUrlResult,
  ResumeDeleteResult,
  ResumeExportResult,
  ResumeImportResult,
  ResumeOpenResult,
  ResumeVersion,
  RunAiAnalysisInput,
  Tag,
  UpdateJobInput,
  UpdateMaterialInput,
  UpdateResumeInput
} from "./shared/types";

declare global {
  interface Window {
    jobPulse: {
      getAppInfo: () => Promise<AppInfo>;
      createJob: (input: CreateJobInput) => Promise<JobRecord>;
      listJobs: (filter?: JobFilter) => Promise<JobRecord[]>;
      updateJob: (input: UpdateJobInput) => Promise<JobRecord>;
      updateJobStatus: (id: string, status: JobStatus) => Promise<JobRecord>;
      createTag: (input: CreateTagInput) => Promise<Tag>;
      listTags: () => Promise<Tag[]>;
      importMaterial: (category: MaterialCategory) => Promise<MaterialImportResult>;
      importMaterialFromPath: (input: ImportMaterialInput) => Promise<MaterialImportResult>;
      listMaterials: () => Promise<Material[]>;
      openMaterial: (id: string) => Promise<MaterialOpenResult>;
      updateMaterial: (input: UpdateMaterialInput) => Promise<Material>;
      deleteMaterial: (id: string) => Promise<MaterialDeleteResult>;
      importResume: () => Promise<ResumeImportResult>;
      importResumeFromPath: (input: ImportResumeInput) => Promise<ResumeImportResult>;
      listResumes: () => Promise<ResumeVersion[]>;
      updateResume: (input: UpdateResumeInput) => Promise<ResumeVersion>;
      openResume: (id: string) => Promise<ResumeOpenResult>;
      exportResume: (id: string) => Promise<ResumeExportResult>;
      exportResumeToDirectory: (id: string, destinationDir: string) => Promise<ResumeExportResult>;
      deleteResume: (id: string) => Promise<ResumeDeleteResult>;
      runAiAnalysis: (input: RunAiAnalysisInput) => Promise<AiAnalysisReport>;
      listAiReports: () => Promise<AiAnalysisHistoryItem[]>;
      deleteAiReport: (id: string) => Promise<AiAnalysisDeleteResult>;
      parseUrl: (input: ParseUrlInput) => Promise<ParseUrlResult>;
      onParseProgress: (listener: (progress: ParseProgress) => void) => () => void;
      exportBackup: () => Promise<BackupResult>;
      importBackup: () => Promise<BackupResult>;
      exportBackupToPath: (filePath: string) => Promise<BackupResult>;
      importBackupFromPath: (filePath: string) => Promise<BackupResult>;
    };
  }
}
