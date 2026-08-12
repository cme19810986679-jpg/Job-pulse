import fs from "node:fs";
import path from "node:path";
import initSqlJs, { type Database, type SqlJsStatic } from "sql.js";
import { randomUUID } from "node:crypto";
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
import {
  assertValidJobStatus,
  materialFormatFromPath,
  normalizeCreateJobInput,
  normalizeCreateTagInput,
  normalizeUpdateJobInput,
  resumeFormatFromPath,
  validateCreateTagInput,
  validateImportMaterialInput,
  validateImportResumeInput,
  validateUpdateMaterialInput,
  validateUpdateResumeInput,
  validateBackupData,
  validateUpdateJobInput,
  validateCreateJobInput
} from "../../shared/validators.js";

const schema = `
CREATE TABLE IF NOT EXISTS jobs (
  id TEXT PRIMARY KEY,
  company TEXT NOT NULL,
  title TEXT NOT NULL,
  unit TEXT,
  url TEXT,
  location TEXT,
  type TEXT,
  status TEXT NOT NULL,
  jd_raw TEXT,
  application_date TEXT,
  assessment_time TEXT,
  interview_time TEXT,
  deadline_time TEXT,
  feedback TEXT,
  created_at TEXT NOT NULL,
  updated_at TEXT NOT NULL
);

CREATE TABLE IF NOT EXISTS tags (
  id TEXT PRIMARY KEY,
  name TEXT NOT NULL,
  kind TEXT NOT NULL,
  created_at TEXT NOT NULL,
  UNIQUE(name, kind)
);

CREATE TABLE IF NOT EXISTS job_tags (
  job_id TEXT NOT NULL,
  tag_id TEXT NOT NULL,
  PRIMARY KEY (job_id, tag_id)
);

CREATE TABLE IF NOT EXISTS materials (
  id TEXT PRIMARY KEY,
  category TEXT NOT NULL,
  name TEXT NOT NULL,
  display_name TEXT NOT NULL,
  note TEXT,
  original_path TEXT NOT NULL,
  stored_path TEXT NOT NULL,
  format TEXT NOT NULL,
  parse_mode TEXT NOT NULL,
  size_bytes INTEGER NOT NULL,
  created_at TEXT NOT NULL,
  updated_at TEXT NOT NULL
);

CREATE TABLE IF NOT EXISTS resumes (
  id TEXT PRIMARY KEY,
  name TEXT NOT NULL,
  version_name TEXT NOT NULL,
  target_role TEXT,
  note TEXT,
  original_path TEXT NOT NULL,
  stored_path TEXT NOT NULL,
  format TEXT NOT NULL,
  size_bytes INTEGER NOT NULL,
  created_at TEXT NOT NULL,
  updated_at TEXT NOT NULL
);

CREATE TABLE IF NOT EXISTS ai_reports (
  id TEXT PRIMARY KEY,
  job_id TEXT NOT NULL,
  resume_id TEXT NOT NULL,
  company TEXT NOT NULL,
  job_title TEXT NOT NULL,
  resume_version_name TEXT NOT NULL,
  report_json TEXT NOT NULL,
  created_at TEXT NOT NULL
);
`;

export class JobDatabase {
  private sql: SqlJsStatic | null = null;
  private db: Database | null = null;

  constructor(private readonly dbPath: string) {}

  get path(): string {
    return this.dbPath;
  }

  async init(): Promise<void> {
    const resourcesPath = (process as NodeJS.Process & { resourcesPath?: string }).resourcesPath;
    const bundledSqlJsDir = resourcesPath
      ? path.join(resourcesPath, "app", "node_modules", "sql.js", "dist")
      : "";
    const projectSqlJsDir = path.join(process.cwd(), "node_modules", "sql.js", "dist");

    this.sql = await initSqlJs({
      locateFile: (file: string) =>
        fs.existsSync(path.join(bundledSqlJsDir, file))
          ? path.join(bundledSqlJsDir, file)
          : path.join(projectSqlJsDir, file)
    });

    fs.mkdirSync(path.dirname(this.dbPath), { recursive: true });

    if (fs.existsSync(this.dbPath)) {
      const fileBuffer = fs.readFileSync(this.dbPath);
      this.db = new this.sql.Database(fileBuffer);
    } else {
      this.db = new this.sql.Database();
    }

    this.database.run(schema);
    this.migrateJobsTable();
    this.migrateMaterialsTable();
    this.migrateResumesTable();
    this.persist();
  }

  createJob(input: CreateJobInput): JobRecord {
    const errors = validateCreateJobInput(input);
    if (errors.length > 0) {
      throw new Error(errors.join("；"));
    }

    const normalized = normalizeCreateJobInput(input);
    const now = new Date().toISOString();
    const record: JobRecord = {
      id: randomUUID(),
      company: normalized.company,
      title: normalized.title,
      unit: normalized.unit ?? null,
      url: normalized.url ?? null,
      location: normalized.location ?? null,
      type: normalized.type ?? null,
      status: "已投递",
      jdRaw: normalized.jdRaw ?? null,
      applicationDate: normalized.applicationDate ?? null,
      assessmentTime: normalized.assessmentTime ?? null,
      interviewTime: normalized.interviewTime ?? null,
      deadlineTime: normalized.deadlineTime ?? null,
      feedback: normalized.feedback ?? null,
      tags: [],
      createdAt: now,
      updatedAt: now
    };

    this.database.run(
      `INSERT INTO jobs (
        id, company, title, unit, url, location, type, status, jd_raw,
        application_date, assessment_time, interview_time, deadline_time, feedback,
        created_at, updated_at
      )
       VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
      [
        record.id,
        record.company,
        record.title,
        record.unit,
        record.url,
        record.location,
        record.type,
        record.status,
        record.jdRaw,
        record.applicationDate,
        record.assessmentTime,
        record.interviewTime,
        record.deadlineTime,
        record.feedback,
        record.createdAt,
        record.updatedAt
      ]
    );

    this.setJobTags(record.id, normalized.tagIds ?? []);
    this.persist();
    console.log(`[jobs:create] ${record.id} ${record.company} - ${record.title}`);
    return this.findById(record.id) ?? record;
  }

  listJobs(filter: JobFilter = {}): JobRecord[] {
    const result = this.database.exec(
      `SELECT
         id, company, title, unit, url, location, type, status, jd_raw,
         application_date, assessment_time, interview_time, deadline_time, feedback,
         created_at, updated_at
       FROM jobs
       ORDER BY created_at DESC`
    );

    if (result.length === 0) return [];

    const records = result[0].values.map((row: Array<string | number | null>) => ({
      id: String(row[0]),
      company: String(row[1]),
      title: String(row[2]),
      unit: row[3] === null ? null : String(row[3]),
      url: row[4] === null ? null : String(row[4]),
      location: row[5] === null ? null : String(row[5]),
      type: row[6] === null ? null : String(row[6]),
      status: assertValidJobStatus(String(row[7])),
      jdRaw: row[8] === null ? null : String(row[8]),
      applicationDate: row[9] === null ? null : String(row[9]),
      assessmentTime: row[10] === null ? null : String(row[10]),
      interviewTime: row[11] === null ? null : String(row[11]),
      deadlineTime: row[12] === null ? null : String(row[12]),
      feedback: row[13] === null ? null : String(row[13]),
      tags: this.getTagsForJob(String(row[0])),
      createdAt: String(row[14]),
      updatedAt: String(row[15])
    }));

    const query = filter.query?.trim().toLowerCase();
    return records.filter((record) => {
      const matchesQuery =
        !query ||
        record.company.toLowerCase().includes(query) ||
        record.title.toLowerCase().includes(query);
      const matchesStatus = !filter.status || record.status === filter.status;
      const matchesTag = !filter.tagId || record.tags.some((tag) => tag.id === filter.tagId);
      return matchesQuery && matchesStatus && matchesTag;
    });
  }

  updateStatus(id: string, status: JobStatus): JobRecord {
    assertValidJobStatus(status);
    const now = new Date().toISOString();
    this.database.run("UPDATE jobs SET status = ?, updated_at = ? WHERE id = ?", [status, now, id]);

    const record = this.findById(id);
    if (!record) {
      throw new Error("岗位记录不存在");
    }

    this.persist();
    console.log(`[jobs:updateStatus] ${id} -> ${status}`);
    return record;
  }

  updateJob(input: UpdateJobInput): JobRecord {
    const errors = validateUpdateJobInput(input);
    if (errors.length > 0) {
      throw new Error(errors.join("；"));
    }

    const existing = this.findById(input.id);
    if (!existing) {
      throw new Error("岗位记录不存在");
    }

    const normalized = normalizeUpdateJobInput(input);
    const now = new Date().toISOString();
    this.database.run(
      `UPDATE jobs
       SET
         company = ?, title = ?, unit = ?, url = ?, location = ?, type = ?, jd_raw = ?,
         application_date = ?, assessment_time = ?, interview_time = ?, deadline_time = ?, feedback = ?,
         updated_at = ?
       WHERE id = ?`,
      [
        normalized.company,
        normalized.title,
        normalized.unit ?? null,
        normalized.url ?? null,
        normalized.location ?? null,
        normalized.type ?? null,
        normalized.jdRaw ?? null,
        normalized.applicationDate ?? null,
        normalized.assessmentTime ?? null,
        normalized.interviewTime ?? null,
        normalized.deadlineTime ?? null,
        normalized.feedback ?? null,
        now,
        normalized.id
      ]
    );

    this.setJobTags(normalized.id, normalized.tagIds ?? []);
    const record = this.findById(normalized.id);
    if (!record) {
      throw new Error("岗位记录不存在");
    }

    this.persist();
    console.log(`[jobs:update] ${record.id} ${record.company} - ${record.title}`);
    return record;
  }

  createTag(input: CreateTagInput): Tag {
    const errors = validateCreateTagInput(input);
    if (errors.length > 0) {
      throw new Error(errors.join("；"));
    }

    const normalized = normalizeCreateTagInput(input);
    const existing = this.listTags().find(
      (tag) => tag.name === normalized.name && tag.kind === normalized.kind
    );
    if (existing) return existing;

    const tag: Tag = {
      id: randomUUID(),
      name: normalized.name,
      kind: normalized.kind,
      createdAt: new Date().toISOString()
    };

    this.database.run("INSERT INTO tags (id, name, kind, created_at) VALUES (?, ?, ?, ?)", [
      tag.id,
      tag.name,
      tag.kind,
      tag.createdAt
    ]);
    this.persist();
    console.log(`[tags:create] ${tag.id} ${tag.kind}:${tag.name}`);
    return tag;
  }

  listTags(): Tag[] {
    const result = this.database.exec(
      "SELECT id, name, kind, created_at FROM tags ORDER BY CASE kind WHEN 'skill' THEN 0 ELSE 1 END, name ASC"
    );
    if (result.length === 0) return [];
    return result[0].values.map((row: Array<string | number | null>) => ({
      id: String(row[0]),
      name: String(row[1]),
      kind: row[2] === "preference" ? "preference" : "skill",
      createdAt: String(row[3])
    }));
  }

  importMaterial(input: ImportMaterialInput, materialsDir: string): Material {
    const errors = validateImportMaterialInput(input);
    if (errors.length > 0) {
      throw new Error(errors.join("；"));
    }

    const sourcePath = path.resolve(input.filePath);
    if (!fs.existsSync(sourcePath) || !fs.statSync(sourcePath).isFile()) {
      throw new Error("素材文件不存在");
    }

    const format = materialFormatFromPath(sourcePath);
    if (!format) {
      throw new Error("素材文件仅支持 Markdown 或 PDF");
    }

    fs.mkdirSync(materialsDir, { recursive: true });
    const id = randomUUID();
    const originalName = path.basename(sourcePath);
    const extension = path.extname(originalName);
    const storedName = `${id}${extension.toLowerCase()}`;
    const storedPath = path.join(materialsDir, storedName);
    fs.copyFileSync(sourcePath, storedPath);

    const now = new Date().toISOString();
    const material: Material = {
      id,
      category: input.category,
      name: originalName,
      displayName: path.basename(originalName, extension),
      note: null,
      originalPath: sourcePath,
      storedPath,
      format,
      parseMode: format === "pdf" ? "archive" : "qa",
      sizeBytes: fs.statSync(storedPath).size,
      createdAt: now,
      updatedAt: now
    };

    this.database.run(
      `INSERT INTO materials (
        id, category, name, display_name, note, original_path, stored_path, format,
        parse_mode, size_bytes, created_at, updated_at
      )
      VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
      [
        material.id,
        material.category,
        material.name,
        material.displayName,
        material.note,
        material.originalPath,
        material.storedPath,
        material.format,
        material.parseMode,
        material.sizeBytes,
        material.createdAt,
        material.updatedAt
      ]
    );
    this.persist();
    console.log(`[materials:import] ${material.id} ${material.category}:${material.name}`);
    return material;
  }

  listMaterials(): Material[] {
    const result = this.database.exec(
      `SELECT id, category, name, display_name, note, original_path, stored_path,
              format, parse_mode, size_bytes, created_at, updated_at
       FROM materials
       ORDER BY updated_at DESC, created_at DESC`
    );
    if (result.length === 0) return [];
    return result[0].values.map((row: Array<string | number | null>) => ({
      id: String(row[0]),
      category: this.toMaterialCategory(String(row[1])),
      name: String(row[2]),
      displayName: String(row[3]),
      note: row[4] === null ? null : String(row[4]),
      originalPath: String(row[5]),
      storedPath: String(row[6]),
      format: String(row[7]) === "pdf" ? "pdf" : "markdown",
      parseMode: String(row[8]) === "archive" ? "archive" : "qa",
      sizeBytes: Number(row[9]),
      createdAt: String(row[10]),
      updatedAt: String(row[11])
    }));
  }

  getMaterial(id: string): Material | null {
    return this.listMaterials().find((material) => material.id === id) ?? null;
  }

  updateMaterial(input: UpdateMaterialInput): Material {
    const existing = this.getMaterial(input.id);
    if (!existing) {
      throw new Error("素材不存在");
    }

    const errors = validateUpdateMaterialInput(input, existing.format);
    if (errors.length > 0) {
      throw new Error(errors.join("；"));
    }

    const now = new Date().toISOString();
    const note = input.note?.trim() || null;
    this.database.run(
      `UPDATE materials
       SET category = ?, display_name = ?, note = ?, updated_at = ?
       WHERE id = ?`,
      [input.category, input.displayName.trim(), note, now, input.id]
    );
    this.persist();
    console.log(`[materials:update] ${input.id} ${input.displayName.trim()}`);
    return this.getMaterial(input.id) ?? existing;
  }

  deleteMaterial(id: string): boolean {
    const material = this.getMaterial(id);
    if (!material) {
      throw new Error("素材不存在");
    }

    this.database.run("DELETE FROM materials WHERE id = ?", [id]);
    if (fs.existsSync(material.storedPath)) {
      fs.unlinkSync(material.storedPath);
    }
    this.persist();
    console.log(`[materials:delete] ${id}`);
    return true;
  }

  importResume(input: ImportResumeInput, resumesDir: string): ResumeVersion {
    const errors = validateImportResumeInput(input);
    if (errors.length > 0) {
      throw new Error(errors.join("；"));
    }

    const sourcePath = path.resolve(input.filePath);
    if (!fs.existsSync(sourcePath) || !fs.statSync(sourcePath).isFile()) {
      throw new Error("Resume file does not exist");
    }

    const format = resumeFormatFromPath(sourcePath);
    if (!format) {
      throw new Error("Resume only supports DOCX or PDF");
    }

    fs.mkdirSync(resumesDir, { recursive: true });
    const id = randomUUID();
    const originalName = path.basename(sourcePath);
    const extension = path.extname(originalName);
    const storedName = `${id}${extension.toLowerCase()}`;
    const storedPath = path.join(resumesDir, storedName);
    fs.copyFileSync(sourcePath, storedPath);

    const now = new Date().toISOString();
    const resume: ResumeVersion = {
      id,
      name: originalName,
      versionName: path.basename(originalName, extension),
      targetRole: null,
      note: null,
      originalPath: sourcePath,
      storedPath,
      format,
      sizeBytes: fs.statSync(storedPath).size,
      createdAt: now,
      updatedAt: now
    };

    this.database.run(
      `INSERT INTO resumes (
        id, name, version_name, target_role, note, original_path, stored_path, format,
        size_bytes, created_at, updated_at
      )
      VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
      [
        resume.id,
        resume.name,
        resume.versionName,
        resume.targetRole,
        resume.note,
        resume.originalPath,
        resume.storedPath,
        resume.format,
        resume.sizeBytes,
        resume.createdAt,
        resume.updatedAt
      ]
    );
    this.persist();
    console.log(`[resumes:import] ${resume.id} ${resume.format}:${resume.name}`);
    return resume;
  }

  listResumes(): ResumeVersion[] {
    const result = this.database.exec(
      `SELECT id, name, version_name, target_role, note, original_path, stored_path, format,
              size_bytes, created_at, updated_at
       FROM resumes
       ORDER BY updated_at DESC, created_at DESC`
    );
    if (result.length === 0) return [];
    return result[0].values.map((row: Array<string | number | null>) => ({
      id: String(row[0]),
      name: String(row[1]),
      versionName: String(row[2]),
      targetRole: row[3] === null ? null : String(row[3]),
      note: row[4] === null ? null : String(row[4]),
      originalPath: String(row[5]),
      storedPath: String(row[6]),
      format: String(row[7]) === "docx" ? "docx" : "pdf",
      sizeBytes: Number(row[8]),
      createdAt: String(row[9]),
      updatedAt: String(row[10])
    }));
  }

  getResume(id: string): ResumeVersion | null {
    return this.listResumes().find((resume) => resume.id === id) ?? null;
  }

  updateResume(input: UpdateResumeInput): ResumeVersion {
    const errors = validateUpdateResumeInput(input);
    if (errors.length > 0) {
      throw new Error(errors.join("；"));
    }

    const existing = this.getResume(input.id);
    if (!existing) {
      throw new Error("Resume does not exist");
    }

    const now = new Date().toISOString();
    const targetRole = input.targetRole?.trim() || null;
    const note = input.note?.trim() || null;
    this.database.run(
      `UPDATE resumes
       SET version_name = ?, target_role = ?, note = ?, updated_at = ?
       WHERE id = ?`,
      [input.versionName.trim(), targetRole, note, now, input.id]
    );
    this.persist();
    console.log(`[resumes:update] ${input.id} ${input.versionName.trim()}`);
    return this.getResume(input.id) ?? existing;
  }

  exportResume(id: string, destinationDir: string): string {
    const resume = this.getResume(id);
    if (!resume) {
      throw new Error("简历不存在");
    }
    if (!fs.existsSync(resume.storedPath)) {
      throw new Error("简历归档文件不存在");
    }

    const exportPath = path.join(destinationDir, `${resume.versionName}.${resume.format}`);
    if (fs.existsSync(exportPath)) {
      throw new Error("导出目录已存在同名简历，请选择其他目录或修改版本名称");
    }
    fs.copyFileSync(resume.storedPath, exportPath);
    console.log(`[resumes:export] ${id} -> ${exportPath}`);
    return exportPath;
  }

  deleteResume(id: string): boolean {
    const resume = this.getResume(id);
    if (!resume) {
      throw new Error("Resume does not exist");
    }

    this.database.run("DELETE FROM resumes WHERE id = ?", [id]);
    if (fs.existsSync(resume.storedPath)) {
      fs.unlinkSync(resume.storedPath);
    }
    this.persist();
    console.log(`[resumes:delete] ${id}`);
    return true;
  }

  saveAiReport(job: JobRecord, resume: ResumeVersion, report: AiAnalysisReport): AiAnalysisHistoryItem {
    const item: AiAnalysisHistoryItem = {
      id: randomUUID(),
      jobId: job.id,
      resumeId: resume.id,
      company: job.company,
      jobTitle: job.title,
      resumeVersionName: resume.versionName,
      report,
      createdAt: new Date().toISOString()
    };

    this.database.run(
      `INSERT INTO ai_reports (
        id, job_id, resume_id, company, job_title, resume_version_name, report_json, created_at
      )
      VALUES (?, ?, ?, ?, ?, ?, ?, ?)`,
      [
        item.id,
        item.jobId,
        item.resumeId,
        item.company,
        item.jobTitle,
        item.resumeVersionName,
        JSON.stringify(item.report),
        item.createdAt
      ]
    );
    this.persist();
    console.log(`[aiReports:create] ${item.id} ${item.company} - ${item.jobTitle}`);
    return item;
  }

  listAiReports(): AiAnalysisHistoryItem[] {
    const result = this.database.exec(
      `SELECT id, job_id, resume_id, company, job_title, resume_version_name, report_json, created_at
       FROM ai_reports
       ORDER BY created_at DESC`
    );
    if (result.length === 0) return [];
    return result[0].values.map((row: Array<string | number | null>) => ({
      id: String(row[0]),
      jobId: String(row[1]),
      resumeId: String(row[2]),
      company: String(row[3]),
      jobTitle: String(row[4]),
      resumeVersionName: String(row[5]),
      report: JSON.parse(String(row[6])) as AiAnalysisReport,
      createdAt: String(row[7])
    }));
  }

  deleteAiReport(id: string): boolean {
    const existing = this.listAiReports().find((report) => report.id === id);
    if (!existing) {
      throw new Error("AI report does not exist");
    }
    this.database.run("DELETE FROM ai_reports WHERE id = ?", [id]);
    this.persist();
    console.log(`[aiReports:delete] ${id}`);
    return true;
  }

  createBackup(): BackupData {
    return {
      version: 1,
      exportedAt: new Date().toISOString(),
      jobs: this.listJobs(),
      tags: this.listTags(),
      materials: this.listMaterials(),
      resumes: this.listResumes(),
      aiReports: this.listAiReports()
    };
  }

  importBackup(data: BackupData): BackupResult {
    const errors = validateBackupData(data);
    if (errors.length > 0) {
      throw new Error(errors.join("；"));
    }

    const materials = data.materials ?? [];
    const resumes = data.resumes ?? [];
    const aiReports = data.aiReports ?? [];

    this.database.run("BEGIN TRANSACTION");
    try {
      this.database.run("DELETE FROM ai_reports");
      this.database.run("DELETE FROM job_tags");
      this.database.run("DELETE FROM jobs");
      this.database.run("DELETE FROM tags");
      this.database.run("DELETE FROM materials");
      this.database.run("DELETE FROM resumes");

      for (const tag of data.tags) {
        const tagErrors = validateCreateTagInput({ name: tag.name, kind: tag.kind });
        if (tagErrors.length > 0 || !tag.id.trim()) {
          throw new Error("备份标签数据不正确");
        }
        this.database.run("INSERT INTO tags (id, name, kind, created_at) VALUES (?, ?, ?, ?)", [
          tag.id,
          tag.name,
          tag.kind,
          tag.createdAt || new Date().toISOString()
        ]);
      }

      const tagIds = new Set(data.tags.map((tag) => tag.id));
      for (const job of data.jobs) {
        assertValidJobStatus(job.status);
        const jobErrors = validateUpdateJobInput({
          id: job.id,
          company: job.company,
          title: job.title,
          unit: job.unit ?? undefined,
          url: job.url ?? undefined,
          location: job.location ?? undefined,
          type: job.type ?? undefined,
          jdRaw: job.jdRaw ?? undefined,
          applicationDate: job.applicationDate ?? undefined,
          assessmentTime: job.assessmentTime ?? undefined,
          interviewTime: job.interviewTime ?? undefined,
          deadlineTime: job.deadlineTime ?? undefined,
          feedback: job.feedback ?? undefined,
          tagIds: job.tags.map((tag) => tag.id)
        });
        if (jobErrors.length > 0) {
          throw new Error(jobErrors.join("；"));
        }

        this.database.run(
          `INSERT INTO jobs (
            id, company, title, unit, url, location, type, status, jd_raw,
            application_date, assessment_time, interview_time, deadline_time, feedback,
            created_at, updated_at
          )
          VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
          [
            job.id,
            job.company,
            job.title,
            job.unit,
            job.url,
            job.location,
            job.type,
            job.status,
            job.jdRaw,
            job.applicationDate,
            job.assessmentTime,
            job.interviewTime,
            job.deadlineTime,
            job.feedback,
            job.createdAt || new Date().toISOString(),
            job.updatedAt || new Date().toISOString()
          ]
        );

        for (const tag of job.tags) {
          if (!tagIds.has(tag.id)) {
            throw new Error("备份岗位标签关系不正确");
          }
          this.database.run("INSERT INTO job_tags (job_id, tag_id) VALUES (?, ?)", [job.id, tag.id]);
        }
      }

      for (const material of materials) {
        this.assertBackupMaterial(material);
        this.database.run(
          `INSERT INTO materials (
            id, category, name, display_name, note, original_path, stored_path, format,
            parse_mode, size_bytes, created_at, updated_at
          )
          VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
          [
            material.id,
            material.category,
            material.name,
            material.displayName,
            material.note,
            material.originalPath,
            material.storedPath,
            material.format,
            material.parseMode,
            material.sizeBytes,
            material.createdAt || new Date().toISOString(),
            material.updatedAt || material.createdAt || new Date().toISOString()
          ]
        );
      }

      for (const resume of resumes) {
        this.assertBackupResume(resume);
        this.database.run(
          `INSERT INTO resumes (
            id, name, version_name, target_role, note, original_path, stored_path, format,
            size_bytes, created_at, updated_at
          )
          VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
          [
            resume.id,
            resume.name,
            resume.versionName,
            resume.targetRole,
            resume.note,
            resume.originalPath,
            resume.storedPath,
            resume.format,
            resume.sizeBytes,
            resume.createdAt || new Date().toISOString(),
            resume.updatedAt || resume.createdAt || new Date().toISOString()
          ]
        );
      }

      const jobIds = new Set(data.jobs.map((job) => job.id));
      const resumeIds = new Set(resumes.map((resume) => resume.id));
      for (const report of aiReports) {
        this.assertBackupAiReport(report, jobIds, resumeIds);
        this.database.run(
          `INSERT INTO ai_reports (
            id, job_id, resume_id, company, job_title, resume_version_name, report_json, created_at
          )
          VALUES (?, ?, ?, ?, ?, ?, ?, ?)`,
          [
            report.id,
            report.jobId,
            report.resumeId,
            report.company,
            report.jobTitle,
            report.resumeVersionName,
            JSON.stringify(report.report),
            report.createdAt || new Date().toISOString()
          ]
        );
      }

      this.database.run("COMMIT");
      this.persist();
      console.log(
        `[backup:import] jobs=${data.jobs.length} tags=${data.tags.length} materials=${materials.length} resumes=${resumes.length} aiReports=${aiReports.length}`
      );
      return {
        canceled: false,
        jobCount: data.jobs.length,
        tagCount: data.tags.length,
        materialCount: materials.length,
        resumeCount: resumes.length,
        aiReportCount: aiReports.length,
        message: "导入完成"
      };
    } catch (error) {
      this.database.run("ROLLBACK");
      throw error;
    }
  }

  close(): void {
    this.persist();
    this.db?.close();
    this.db = null;
  }

  private findById(id: string): JobRecord | null {
    return this.listJobs().find((job) => job.id === id) ?? null;
  }

  private getTagsForJob(jobId: string): Tag[] {
    const result = this.database.exec(
      `SELECT tags.id, tags.name, tags.kind, tags.created_at
       FROM tags
       INNER JOIN job_tags ON job_tags.tag_id = tags.id
       WHERE job_tags.job_id = '${jobId.replaceAll("'", "''")}'
       ORDER BY CASE tags.kind WHEN 'skill' THEN 0 ELSE 1 END, tags.name ASC`
    );
    if (result.length === 0) return [];
    return result[0].values.map((row: Array<string | number | null>) => ({
      id: String(row[0]),
      name: String(row[1]),
      kind: row[2] === "preference" ? "preference" : "skill",
      createdAt: String(row[3])
    }));
  }

  private setJobTags(jobId: string, tagIds: string[]): void {
    const uniqueTagIds = [...new Set(tagIds.filter((tagId) => tagId.trim()))];
    const knownTagIds = new Set(this.listTags().map((tag) => tag.id));
    const invalidTagId = uniqueTagIds.find((tagId) => !knownTagIds.has(tagId));
    if (invalidTagId) {
      throw new Error("标签不存在");
    }

    this.database.run("DELETE FROM job_tags WHERE job_id = ?", [jobId]);
    for (const tagId of uniqueTagIds) {
      this.database.run("INSERT INTO job_tags (job_id, tag_id) VALUES (?, ?)", [jobId, tagId]);
    }
  }

  private migrateJobsTable(): void {
    const columns = this.database.exec("PRAGMA table_info(jobs)");
    const existing = new Set(columns[0]?.values.map((row) => String(row[1])) ?? []);
    const migrations: Array<[string, string]> = [
      ["application_date", "TEXT"],
      ["assessment_time", "TEXT"],
      ["interview_time", "TEXT"],
      ["deadline_time", "TEXT"],
      ["feedback", "TEXT"]
    ];

    for (const [name, type] of migrations) {
      if (!existing.has(name)) {
        this.database.run(`ALTER TABLE jobs ADD COLUMN ${name} ${type}`);
      }
    }
  }

  private migrateMaterialsTable(): void {
    const columns = this.database.exec("PRAGMA table_info(materials)");
    const existing = new Set(columns[0]?.values.map((row) => String(row[1])) ?? []);
    const migrations: Array<[string, string]> = [
      ["display_name", "TEXT"],
      ["note", "TEXT"],
      ["updated_at", "TEXT"]
    ];

    for (const [name, type] of migrations) {
      if (!existing.has(name)) {
        this.database.run(`ALTER TABLE materials ADD COLUMN ${name} ${type}`);
      }
    }

    const now = new Date().toISOString();
    this.database.run(
      "UPDATE materials SET display_name = name WHERE display_name IS NULL OR TRIM(display_name) = ''"
    );
    this.database.run(
      "UPDATE materials SET updated_at = COALESCE(created_at, ?) WHERE updated_at IS NULL OR TRIM(updated_at) = ''",
      [now]
    );
  }

  private migrateResumesTable(): void {
    const columns = this.database.exec("PRAGMA table_info(resumes)");
    const existing = new Set(columns[0]?.values.map((row) => String(row[1])) ?? []);
    const migrations: Array<[string, string]> = [
      ["version_name", "TEXT"],
      ["target_role", "TEXT"],
      ["note", "TEXT"],
      ["updated_at", "TEXT"]
    ];

    for (const [name, type] of migrations) {
      if (!existing.has(name)) {
        this.database.run(`ALTER TABLE resumes ADD COLUMN ${name} ${type}`);
      }
    }

    const now = new Date().toISOString();
    this.database.run(
      "UPDATE resumes SET version_name = name WHERE version_name IS NULL OR TRIM(version_name) = ''"
    );
    this.database.run(
      "UPDATE resumes SET updated_at = COALESCE(created_at, ?) WHERE updated_at IS NULL OR TRIM(updated_at) = ''",
      [now]
    );
  }

  private assertBackupMaterial(material: Material): void {
    if (!material.id.trim() || !material.name.trim() || !material.displayName.trim()) {
      throw new Error("备份素材数据不正确");
    }
    if (!["project", "internship", "paper", "interview"].includes(material.category)) {
      throw new Error("备份素材分类不正确");
    }
    if (!["markdown", "pdf"].includes(material.format)) {
      throw new Error("备份素材格式不正确");
    }
    if (!["qa", "archive"].includes(material.parseMode)) {
      throw new Error("备份素材解析方式不正确");
    }
    if (material.format === "pdf" && material.category !== "paper") {
      throw new Error("备份 PDF 素材分类不正确");
    }
    if (material.category === "paper" && material.format !== "pdf") {
      throw new Error("备份论文素材格式不正确");
    }
  }

  private assertBackupResume(resume: ResumeVersion): void {
    if (!resume.id.trim() || !resume.name.trim() || !resume.versionName.trim()) {
      throw new Error("备份简历数据不正确");
    }
    if (!["docx", "pdf"].includes(resume.format)) {
      throw new Error("备份简历格式不正确");
    }
  }

  private assertBackupAiReport(
    report: AiAnalysisHistoryItem,
    jobIds: Set<string>,
    resumeIds: Set<string>
  ): void {
    if (
      !report.id.trim() ||
      !report.jobId.trim() ||
      !report.resumeId.trim() ||
      !report.company.trim() ||
      !report.jobTitle.trim() ||
      !report.resumeVersionName.trim()
    ) {
      throw new Error("备份 AI 报告数据不正确");
    }
    if (!jobIds.has(report.jobId) || !resumeIds.has(report.resumeId)) {
      throw new Error("备份 AI 报告关系不正确");
    }
    if (
      !report.report ||
      typeof report.report.score !== "number" ||
      !Array.isArray(report.report.suggestions) ||
      !Array.isArray(report.report.missingSkills)
    ) {
      throw new Error("备份 AI 报告内容不正确");
    }
  }

  private toMaterialCategory(value: string): Material["category"] {
    if (value === "internship" || value === "paper" || value === "interview") {
      return value;
    }
    return "project";
  }

  private persist(): void {
    const data = this.database.export();
    fs.writeFileSync(this.dbPath, Buffer.from(data));
  }

  private get database(): Database {
    if (!this.db) {
      throw new Error("数据库尚未初始化");
    }
    return this.db;
  }
}
