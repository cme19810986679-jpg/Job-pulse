import { contextBridge, ipcRenderer } from "electron";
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
} from "../src/shared/types.js";

contextBridge.exposeInMainWorld("jobPulse", {
  getAppInfo: (): Promise<AppInfo> => ipcRenderer.invoke("app:info"),
  createJob: (input: CreateJobInput): Promise<JobRecord> =>
    ipcRenderer.invoke("jobs:create", input),
  listJobs: (filter?: JobFilter): Promise<JobRecord[]> => ipcRenderer.invoke("jobs:list", filter),
  updateJob: (input: UpdateJobInput): Promise<JobRecord> =>
    ipcRenderer.invoke("jobs:update", input),
  updateJobStatus: (id: string, status: JobStatus): Promise<JobRecord> =>
    ipcRenderer.invoke("jobs:updateStatus", id, status),
  createTag: (input: CreateTagInput): Promise<Tag> => ipcRenderer.invoke("tags:create", input),
  listTags: (): Promise<Tag[]> => ipcRenderer.invoke("tags:list"),
  importMaterial: (category: MaterialCategory): Promise<MaterialImportResult> =>
    ipcRenderer.invoke("materials:importDialog", category),
  importMaterialFromPath: (input: ImportMaterialInput): Promise<MaterialImportResult> =>
    ipcRenderer.invoke("materials:importFromPath", input),
  listMaterials: (): Promise<Material[]> => ipcRenderer.invoke("materials:list"),
  openMaterial: (id: string): Promise<MaterialOpenResult> =>
    ipcRenderer.invoke("materials:open", id),
  updateMaterial: (input: UpdateMaterialInput): Promise<Material> =>
    ipcRenderer.invoke("materials:update", input),
  deleteMaterial: (id: string): Promise<MaterialDeleteResult> =>
    ipcRenderer.invoke("materials:delete", id),
  importResume: (): Promise<ResumeImportResult> =>
    ipcRenderer.invoke("resumes:importDialog"),
  importResumeFromPath: (input: ImportResumeInput): Promise<ResumeImportResult> =>
    ipcRenderer.invoke("resumes:importFromPath", input),
  listResumes: (): Promise<ResumeVersion[]> => ipcRenderer.invoke("resumes:list"),
  updateResume: (input: UpdateResumeInput): Promise<ResumeVersion> =>
    ipcRenderer.invoke("resumes:update", input),
  openResume: (id: string): Promise<ResumeOpenResult> => ipcRenderer.invoke("resumes:open", id),
  exportResume: (id: string): Promise<ResumeExportResult> =>
    ipcRenderer.invoke("resumes:exportDialog", id),
  exportResumeToDirectory: (id: string, destinationDir: string): Promise<ResumeExportResult> =>
    ipcRenderer.invoke("resumes:exportToDirectory", id, destinationDir),
  deleteResume: (id: string): Promise<ResumeDeleteResult> =>
    ipcRenderer.invoke("resumes:delete", id),
  runAiAnalysis: (input: RunAiAnalysisInput): Promise<AiAnalysisReport> =>
    ipcRenderer.invoke("ai:analyze", input),
  listAiReports: (): Promise<AiAnalysisHistoryItem[]> => ipcRenderer.invoke("aiReports:list"),
  deleteAiReport: (id: string): Promise<AiAnalysisDeleteResult> =>
    ipcRenderer.invoke("aiReports:delete", id),
  parseUrl: (input: ParseUrlInput): Promise<ParseUrlResult> =>
    ipcRenderer.invoke("parser:parseUrl", input),
  onParseProgress: (listener: (progress: ParseProgress) => void): (() => void) => {
    const handler = (_event: Electron.IpcRendererEvent, progress: ParseProgress) => listener(progress);
    ipcRenderer.on("parser:progress", handler);
    return () => ipcRenderer.removeListener("parser:progress", handler);
  },
  exportBackup: (): Promise<BackupResult> => ipcRenderer.invoke("backup:exportDialog"),
  importBackup: (): Promise<BackupResult> => ipcRenderer.invoke("backup:importDialog"),
  exportBackupToPath: (filePath: string): Promise<BackupResult> =>
    ipcRenderer.invoke("backup:exportToPath", filePath),
  importBackupFromPath: (filePath: string): Promise<BackupResult> =>
    ipcRenderer.invoke("backup:importFromPath", filePath)
});
