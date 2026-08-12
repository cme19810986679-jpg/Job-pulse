import type {
  AiAnalysisHistoryItem,
  AiAnalysisReport,
  CreateJobInput,
  CreateTagInput,
  ImportMaterialInput,
  ImportResumeInput,
  BackupData,
  BackupResult,
  JobFilter,
  JobRecord,
  JobStatus,
  Material,
  ResumeVersion,
  Tag,
  UpdateJobInput,
  UpdateMaterialInput,
  UpdateResumeInput
} from "../../shared/types.js";
import type { JobDatabase } from "../db/jobDatabase.js";

export class JobsService {
  constructor(private readonly db: JobDatabase) {}

  create(input: CreateJobInput): JobRecord {
    return this.db.createJob(input);
  }

  list(filter: JobFilter = {}): JobRecord[] {
    return this.db.listJobs(filter);
  }

  update(input: UpdateJobInput): JobRecord {
    return this.db.updateJob(input);
  }

  updateStatus(id: string, status: JobStatus): JobRecord {
    return this.db.updateStatus(id, status);
  }

  createTag(input: CreateTagInput): Tag {
    return this.db.createTag(input);
  }

  listTags(): Tag[] {
    return this.db.listTags();
  }

  importMaterial(input: ImportMaterialInput, materialsDir: string): Material {
    return this.db.importMaterial(input, materialsDir);
  }

  listMaterials(): Material[] {
    return this.db.listMaterials();
  }

  getMaterial(id: string): Material | null {
    return this.db.getMaterial(id);
  }

  updateMaterial(input: UpdateMaterialInput): Material {
    return this.db.updateMaterial(input);
  }

  deleteMaterial(id: string): boolean {
    return this.db.deleteMaterial(id);
  }

  importResume(input: ImportResumeInput, resumesDir: string): ResumeVersion {
    return this.db.importResume(input, resumesDir);
  }

  listResumes(): ResumeVersion[] {
    return this.db.listResumes();
  }

  getResume(id: string): ResumeVersion | null {
    return this.db.getResume(id);
  }

  updateResume(input: UpdateResumeInput): ResumeVersion {
    return this.db.updateResume(input);
  }

  exportResume(id: string, destinationDir: string): string {
    return this.db.exportResume(id, destinationDir);
  }

  deleteResume(id: string): boolean {
    return this.db.deleteResume(id);
  }

  saveAiReport(job: JobRecord, resume: ResumeVersion, report: AiAnalysisReport): AiAnalysisHistoryItem {
    return this.db.saveAiReport(job, resume, report);
  }

  listAiReports(): AiAnalysisHistoryItem[] {
    return this.db.listAiReports();
  }

  deleteAiReport(id: string): boolean {
    return this.db.deleteAiReport(id);
  }

  createBackup(): BackupData {
    return this.db.createBackup();
  }

  importBackup(data: BackupData): BackupResult {
    return this.db.importBackup(data);
  }
}
