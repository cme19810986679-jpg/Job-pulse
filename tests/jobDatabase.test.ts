import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { afterEach, describe, expect, it } from "vitest";
import { JobDatabase } from "../src/main/db/jobDatabase.js";
import type { JobStatus } from "../src/shared/types.js";
import initSqlJs from "sql.js";

const tempDirs: string[] = [];

const createTempDb = async () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "job-pulse-"));
  tempDirs.push(dir);
  const db = new JobDatabase(path.join(dir, "test.sqlite"));
  await db.init();
  return db;
};

afterEach(() => {
  for (const dir of tempDirs.splice(0)) {
    fs.rmSync(dir, { recursive: true, force: true });
  }
});

describe("JobDatabase", () => {
  it("creates and lists a job record", async () => {
    const db = await createTempDb();

    const created = db.createJob({
      company: "示例科技",
      title: "前端开发实习生",
      url: "https://example.com/jobs/1",
      applicationDate: "2026-08-11",
      assessmentTime: "2026-08-12"
    });
    const jobs = db.listJobs();

    expect(jobs).toHaveLength(1);
    expect(jobs[0]).toMatchObject({
      id: created.id,
      company: "示例科技",
      title: "前端开发实习生",
      status: "已投递",
      url: "https://example.com/jobs/1",
      applicationDate: "2026-08-11",
      assessmentTime: "2026-08-12"
    });

    db.close();
  });

  it("persists jobs after reopening the sqlite file", async () => {
    const dir = fs.mkdtempSync(path.join(os.tmpdir(), "job-pulse-"));
    tempDirs.push(dir);
    const dbPath = path.join(dir, "test.sqlite");

    const firstDb = new JobDatabase(dbPath);
    await firstDb.init();
    firstDb.createJob({ company: "本地公司", title: "数据分析师" });
    firstDb.close();

    const secondDb = new JobDatabase(dbPath);
    await secondDb.init();
    expect(secondDb.listJobs()).toHaveLength(1);
    expect(secondDb.listJobs()[0].company).toBe("本地公司");
    secondDb.close();
  });

  it("updates status and rejects invalid status values", async () => {
    const db = await createTempDb();
    const created = db.createJob({ company: "状态公司", title: "产品经理" });

    const updated = db.updateStatus(created.id, "测评");
    expect(updated.status).toBe("测评");
    expect(() => db.updateStatus(created.id, "自动投递中" as JobStatus)).toThrow("非法岗位状态");

    db.close();
  });

  it("updates editable job fields and persists the changes", async () => {
    const db = await createTempDb();
    const created = db.createJob({
      company: "修改前公司",
      title: "修改前岗位",
      location: "北京",
      type: "校招",
      applicationDate: "2026-08-11",
      assessmentTime: "2026-08-12",
      interviewTime: "2026-08-13T14:30",
      deadlineTime: "2026-08-20T23:59",
      feedback: "等待 HR 反馈",
      jdRaw: "旧 JD"
    });

    const updated = db.updateJob({
      id: created.id,
      company: "修改后公司",
      title: "修改后岗位",
      url: "https://example.com/jobs/updated",
      location: "上海",
      type: "社招",
      applicationDate: "2026-08-15",
      assessmentTime: "2026-08-16",
      interviewTime: "2026-08-17T15:00",
      deadlineTime: "2026-08-25T18:00",
      feedback: "通过测评，等待面试",
      jdRaw: "新 JD"
    });

    expect(updated).toMatchObject({
      id: created.id,
      company: "修改后公司",
      title: "修改后岗位",
      url: "https://example.com/jobs/updated",
      location: "上海",
      type: "社招",
      applicationDate: "2026-08-15",
      assessmentTime: "2026-08-16",
      interviewTime: "2026-08-17T15:00",
      deadlineTime: "2026-08-25T18:00",
      feedback: "通过测评，等待面试",
      jdRaw: "新 JD",
      status: "已投递"
    });
    expect(db.listJobs()[0].company).toBe("修改后公司");

    db.close();
  });

  it("rejects invalid job updates", async () => {
    const db = await createTempDb();
    const created = db.createJob({ company: "校验公司", title: "工程师" });

    expect(() => db.updateJob({ id: created.id, company: "", title: "" })).toThrow(
      "公司名称不能为空"
    );
    expect(() =>
      db.updateJob({ id: created.id, company: "校验公司", title: "工程师", url: "mailto:a@b.com" })
    ).toThrow("岗位链接必须是 http 或 https");
    expect(() =>
      db.updateJob({ id: created.id, company: "校验公司", title: "工程师", applicationDate: "2026/08/11" })
    ).toThrow("投递日期格式不正确");
    expect(() =>
      db.updateJob({ id: created.id, company: "校验公司", title: "工程师", assessmentTime: "2026/08/11" })
    ).toThrow("测评日期格式不正确");
    expect(() =>
      db.updateJob({ id: created.id, company: "校验公司", title: "工程师", interviewTime: "2026-08-11" })
    ).toThrow("面试时间格式不正确");
    expect(() => db.updateJob({ id: "missing", company: "不存在", title: "岗位" })).toThrow(
      "岗位记录不存在"
    );

    db.close();
  });

  it("validates required fields and url protocol", async () => {
    const db = await createTempDb();

    expect(() => db.createJob({ company: "", title: "" })).toThrow("公司名称不能为空");
    expect(() =>
      db.createJob({ company: "链接公司", title: "工程师", url: "ftp://example.com/job" })
    ).toThrow("岗位链接必须是 http 或 https");

    db.close();
  });

  it("migrates older jobs tables by adding timeline columns", async () => {
    const dir = fs.mkdtempSync(path.join(os.tmpdir(), "job-pulse-"));
    tempDirs.push(dir);
    const dbPath = path.join(dir, "legacy.sqlite");
    const SQL = await initSqlJs({
      locateFile: (file: string) => path.join(process.cwd(), "node_modules", "sql.js", "dist", file)
    });
    const legacyDb = new SQL.Database();
    legacyDb.run(`
      CREATE TABLE jobs (
        id TEXT PRIMARY KEY,
        company TEXT NOT NULL,
        title TEXT NOT NULL,
        unit TEXT,
        url TEXT,
        location TEXT,
        type TEXT,
        status TEXT NOT NULL,
        jd_raw TEXT,
        created_at TEXT NOT NULL,
        updated_at TEXT NOT NULL
      );
    `);
    legacyDb.run(
      `INSERT INTO jobs (id, company, title, status, created_at, updated_at)
       VALUES (?, ?, ?, ?, ?, ?)`,
      ["legacy-1", "旧库公司", "旧库岗位", "已投递", "2026-08-11T00:00:00.000Z", "2026-08-11T00:00:00.000Z"]
    );
    fs.writeFileSync(dbPath, Buffer.from(legacyDb.export()));
    legacyDb.close();

    const migratedDb = new JobDatabase(dbPath);
    await migratedDb.init();
    const legacyRecord = migratedDb.listJobs()[0];
    expect(legacyRecord.company).toBe("旧库公司");
    expect(legacyRecord.applicationDate).toBeNull();

    const updated = migratedDb.updateJob({
      id: "legacy-1",
      company: "旧库公司",
      title: "旧库岗位",
      applicationDate: "2026-08-11"
    });
    expect(updated.applicationDate).toBe("2026-08-11");
    migratedDb.close();
  });

  it("creates tags, binds them to jobs, and filters jobs", async () => {
    const db = await createTempDb();
    const skillTag = db.createTag({ name: "Python", kind: "skill" });
    const preferenceTag = db.createTag({ name: "远程", kind: "preference" });
    const sameSkillTag = db.createTag({ name: "Python", kind: "skill" });
    expect(sameSkillTag.id).toBe(skillTag.id);
    expect(db.listTags()).toHaveLength(2);

    const first = db.createJob({
      company: "测评标签公司",
      title: "数据分析师",
      tagIds: [skillTag.id, preferenceTag.id]
    });
    const second = db.createJob({
      company: "普通公司",
      title: "前端工程师"
    });
    db.updateStatus(first.id, "测评");

    const taggedJobs = db.listJobs({ tagId: skillTag.id });
    expect(taggedJobs).toHaveLength(1);
    expect(taggedJobs[0].tags.map((tag) => tag.name)).toEqual(["Python", "远程"]);

    expect(db.listJobs({ status: "测评" })).toHaveLength(1);
    expect(db.listJobs({ query: "测评标签" })[0].id).toBe(first.id);
    expect(db.listJobs({ query: "前端" })[0].id).toBe(second.id);

    const updated = db.updateJob({
      id: second.id,
      company: "普通公司",
      title: "前端工程师",
      tagIds: [preferenceTag.id]
    });
    expect(updated.tags.map((tag) => tag.name)).toEqual(["远程"]);
    expect(db.listJobs({ tagId: preferenceTag.id })).toHaveLength(2);

    expect(() =>
      db.updateJob({ id: first.id, company: "测评标签公司", title: "数据分析师", tagIds: ["missing"] })
    ).toThrow("标签不存在");

    db.close();
  });

  it("exports and imports jobs, tags, materials, resumes, and AI reports", async () => {
    const sourceDb = await createTempDb();
    const sourceDir = fs.mkdtempSync(path.join(os.tmpdir(), "job-pulse-backup-source-"));
    const materialsDir = fs.mkdtempSync(path.join(os.tmpdir(), "job-pulse-backup-materials-"));
    const resumesDir = fs.mkdtempSync(path.join(os.tmpdir(), "job-pulse-backup-resumes-"));
    tempDirs.push(sourceDir, materialsDir, resumesDir);
    const skillTag = sourceDb.createTag({ name: "Python", kind: "skill" });
    const preferenceTag = sourceDb.createTag({ name: "远程", kind: "preference" });
    const sourceJob = sourceDb.createJob({
      company: "备份公司",
      title: "算法工程师",
      location: "杭州",
      type: "社招",
      applicationDate: "2026-08-11",
      assessmentTime: "2026-08-12",
      interviewTime: "2026-08-13T15:30",
      deadlineTime: "2026-08-20T18:00",
      feedback: "备份测试反馈",
      tagIds: [skillTag.id, preferenceTag.id]
    });
    sourceDb.updateStatus(sourceJob.id, "测评");
    const materialPath = path.join(sourceDir, "backup-material.md");
    const resumePath = path.join(sourceDir, "backup-resume.docx");
    fs.writeFileSync(materialPath, "# 备份素材\n", "utf8");
    fs.writeFileSync(resumePath, "resume placeholder", "utf8");
    const material = sourceDb.importMaterial({ category: "project", filePath: materialPath }, materialsDir);
    const updatedMaterial = sourceDb.updateMaterial({
      id: material.id,
      category: "interview",
      displayName: "备份素材",
      note: "用于验证完整备份"
    });
    const resume = sourceDb.importResume({ filePath: resumePath }, resumesDir);
    const updatedResume = sourceDb.updateResume({
      id: resume.id,
      versionName: "备份简历版本",
      targetRole: "算法工程师",
      note: "用于 ATS"
    });
    const report = sourceDb.saveAiReport(sourceDb.listJobs()[0], updatedResume, {
      score: 91,
      businessProjectScore: 90,
      skillsScore: 92,
      backgroundScore: 88,
      educationScore: 94,
      parsingQualityScore: 85,
      missingSkills: ["特征工程"],
      suggestions: ["补充指标"],
      jdHighlights: ["Python"],
      interviewQuestions: ["讲一个算法项目"],
      generatedAt: "2026-08-11T00:00:00.000Z",
      provider: "http"
    });
    const backup = sourceDb.createBackup();

    const targetDb = await createTempDb();
    targetDb.createJob({ company: "会被替换", title: "旧岗位" });
    const result = targetDb.importBackup(backup);

    expect(result).toMatchObject({
      canceled: false,
      jobCount: 1,
      tagCount: 2,
      materialCount: 1,
      resumeCount: 1,
      aiReportCount: 1,
      message: "导入完成"
    });
    expect(targetDb.listJobs()).toHaveLength(1);
    expect(targetDb.listTags()).toHaveLength(2);
    expect(targetDb.listMaterials()).toHaveLength(1);
    expect(targetDb.listResumes()).toHaveLength(1);
    expect(targetDb.listAiReports()).toHaveLength(1);
    expect(targetDb.listJobs()[0]).toMatchObject({
      company: "备份公司",
      title: "算法工程师",
      status: "测评",
      applicationDate: "2026-08-11",
      assessmentTime: "2026-08-12",
      interviewTime: "2026-08-13T15:30",
      deadlineTime: "2026-08-20T18:00",
      feedback: "备份测试反馈"
    });
    expect(targetDb.listJobs()[0].tags.map((tag) => tag.name)).toEqual(["Python", "远程"]);
    expect(targetDb.listMaterials()[0]).toMatchObject({
      id: updatedMaterial.id,
      displayName: "备份素材",
      category: "interview",
      note: "用于验证完整备份"
    });
    expect(targetDb.listResumes()[0]).toMatchObject({
      id: updatedResume.id,
      versionName: "备份简历版本",
      targetRole: "算法工程师"
    });
    expect(targetDb.listAiReports()[0]).toMatchObject({
      id: report.id,
      company: "备份公司",
      resumeVersionName: "备份简历版本",
      report: {
        score: 91,
        suggestions: ["补充指标"]
      }
    });

    sourceDb.close();
    targetDb.close();
  });

  it("rejects unsupported backup data", async () => {
    const db = await createTempDb();

    expect(() =>
      db.importBackup({
        version: 2,
        exportedAt: new Date().toISOString(),
        jobs: [],
        tags: []
      } as never)
    ).toThrow("备份版本不支持");

    db.close();
  });

  it("imports markdown and pdf materials with validated categories", async () => {
    const db = await createTempDb();
    const sourceDir = fs.mkdtempSync(path.join(os.tmpdir(), "job-pulse-material-source-"));
    const archiveDir = fs.mkdtempSync(path.join(os.tmpdir(), "job-pulse-material-archive-"));
    tempDirs.push(sourceDir, archiveDir);
    const markdownPath = path.join(sourceDir, "project-notes.md");
    const pdfPath = path.join(sourceDir, "paper.pdf");
    fs.writeFileSync(markdownPath, "# 项目问答\n", "utf8");
    fs.writeFileSync(pdfPath, "%PDF-1.4\n% test pdf\n", "utf8");

    const markdown = db.importMaterial(
      { category: "project", filePath: markdownPath },
      archiveDir
    );
    const pdf = db.importMaterial(
      { category: "paper", filePath: pdfPath },
      archiveDir
    );

    expect(markdown).toMatchObject({
      category: "project",
      name: "project-notes.md",
      format: "markdown",
      parseMode: "qa"
    });
    expect(pdf).toMatchObject({
      category: "paper",
      name: "paper.pdf",
      format: "pdf",
      parseMode: "archive"
    });
    expect(fs.existsSync(markdown.storedPath)).toBe(true);
    expect(fs.existsSync(pdf.storedPath)).toBe(true);
    expect(db.listMaterials()).toHaveLength(2);

    db.close();
  });

  it("rejects invalid material imports", async () => {
    const db = await createTempDb();
    const sourceDir = fs.mkdtempSync(path.join(os.tmpdir(), "job-pulse-material-invalid-"));
    tempDirs.push(sourceDir);
    const markdownPath = path.join(sourceDir, "paper-notes.md");
    const pdfPath = path.join(sourceDir, "project.pdf");
    const docxPath = path.join(sourceDir, "resume.docx");
    fs.writeFileSync(markdownPath, "# 论文笔记\n", "utf8");
    fs.writeFileSync(pdfPath, "%PDF-1.4\n% test pdf\n", "utf8");
    fs.writeFileSync(docxPath, "docx", "utf8");

    expect(() =>
      db.importMaterial({ category: "paper", filePath: markdownPath }, sourceDir)
    ).toThrow("论文材料仅支持 PDF");
    expect(() =>
      db.importMaterial({ category: "project", filePath: pdfPath }, sourceDir)
    ).toThrow("PDF 仅作为论文材料存档");
    expect(() =>
      db.importMaterial({ category: "project", filePath: docxPath }, sourceDir)
    ).toThrow("素材文件仅支持 Markdown 或 PDF");

    db.close();
  });

  it("updates, filters metadata, and deletes material records", async () => {
    const db = await createTempDb();
    const sourceDir = fs.mkdtempSync(path.join(os.tmpdir(), "job-pulse-material-manage-source-"));
    const archiveDir = fs.mkdtempSync(path.join(os.tmpdir(), "job-pulse-material-manage-archive-"));
    tempDirs.push(sourceDir, archiveDir);
    const markdownPath = path.join(sourceDir, "project-story.md");
    fs.writeFileSync(markdownPath, "# project story\n", "utf8");

    const imported = db.importMaterial({ category: "project", filePath: markdownPath }, archiveDir);
    const updated = db.updateMaterial({
      id: imported.id,
      category: "interview",
      displayName: "项目复盘问答",
      note: "适合准备行为面试"
    });

    expect(updated).toMatchObject({
      id: imported.id,
      name: "project-story.md",
      displayName: "项目复盘问答",
      category: "interview",
      note: "适合准备行为面试",
      format: "markdown",
      parseMode: "qa"
    });
    expect(() =>
      db.updateMaterial({
        id: imported.id,
        category: "paper",
        displayName: "错误分类"
      })
    ).toThrow("论文材料仅支持 PDF");

    const storedPath = updated.storedPath;
    expect(fs.existsSync(storedPath)).toBe(true);
    expect(db.deleteMaterial(imported.id)).toBe(true);
    expect(db.listMaterials()).toHaveLength(0);
    expect(fs.existsSync(storedPath)).toBe(false);

    db.close();
  });

  it("imports docx and pdf resumes and rejects unsupported resume files", async () => {
    const db = await createTempDb();
    const sourceDir = fs.mkdtempSync(path.join(os.tmpdir(), "job-pulse-resume-source-"));
    const archiveDir = fs.mkdtempSync(path.join(os.tmpdir(), "job-pulse-resume-archive-"));
    tempDirs.push(sourceDir, archiveDir);
    const docxPath = path.join(sourceDir, "resume.docx");
    const pdfPath = path.join(sourceDir, "resume.pdf");
    const txtPath = path.join(sourceDir, "resume.txt");
    fs.writeFileSync(docxPath, "docx resume placeholder", "utf8");
    fs.writeFileSync(pdfPath, "%PDF-1.4\n% resume pdf\n", "utf8");
    fs.writeFileSync(txtPath, "plain text resume", "utf8");

    const docx = db.importResume({ filePath: docxPath }, archiveDir);
    const pdf = db.importResume({ filePath: pdfPath }, archiveDir);

    expect(docx).toMatchObject({
      name: "resume.docx",
      format: "docx"
    });
    expect(pdf).toMatchObject({
      name: "resume.pdf",
      format: "pdf"
    });
    expect(fs.existsSync(docx.storedPath)).toBe(true);
    expect(fs.existsSync(pdf.storedPath)).toBe(true);
    expect(db.listResumes()).toHaveLength(2);
    expect(() => db.importResume({ filePath: txtPath }, archiveDir)).toThrow(
      "Resume only supports DOCX or PDF"
    );

    db.close();
  });

  it("updates and deletes resume versions", async () => {
    const db = await createTempDb();
    const sourceDir = fs.mkdtempSync(path.join(os.tmpdir(), "job-pulse-resume-version-source-"));
    const archiveDir = fs.mkdtempSync(path.join(os.tmpdir(), "job-pulse-resume-version-archive-"));
    tempDirs.push(sourceDir, archiveDir);
    const resumePath = path.join(sourceDir, "frontend-resume.docx");
    fs.writeFileSync(resumePath, "docx resume placeholder", "utf8");

    const imported = db.importResume({ filePath: resumePath }, archiveDir);
    const updated = db.updateResume({
      id: imported.id,
      versionName: "前端实习版",
      targetRole: "前端开发实习生",
      note: "突出 React 项目"
    });

    expect(updated).toMatchObject({
      id: imported.id,
      name: "frontend-resume.docx",
      versionName: "前端实习版",
      targetRole: "前端开发实习生",
      note: "突出 React 项目",
      format: "docx"
    });
    expect(() => db.updateResume({ id: imported.id, versionName: "" })).toThrow(
      "Resume version name is required"
    );

    const storedPath = updated.storedPath;
    expect(fs.existsSync(storedPath)).toBe(true);
    expect(db.deleteResume(imported.id)).toBe(true);
    expect(db.listResumes()).toHaveLength(0);
    expect(fs.existsSync(storedPath)).toBe(false);

    db.close();
  });

  it("exports a resume with its edited version name", async () => {
    const db = await createTempDb();
    const sourceDir = fs.mkdtempSync(path.join(os.tmpdir(), "job-pulse-resume-export-source-"));
    const archiveDir = fs.mkdtempSync(path.join(os.tmpdir(), "job-pulse-resume-export-archive-"));
    const exportDir = fs.mkdtempSync(path.join(os.tmpdir(), "job-pulse-resume-export-output-"));
    tempDirs.push(sourceDir, archiveDir, exportDir);
    const resumePath = path.join(sourceDir, "source.docx");
    fs.writeFileSync(resumePath, "resume export content", "utf8");

    const imported = db.importResume({ filePath: resumePath }, archiveDir);
    const updated = db.updateResume({ id: imported.id, versionName: "frontend-export" });
    const exportPath = db.exportResume(updated.id, exportDir);

    expect(path.basename(exportPath)).toBe("frontend-export.docx");
    expect(fs.readFileSync(exportPath, "utf8")).toBe("resume export content");
    expect(() => db.exportResume(updated.id, exportDir)).toThrow("导出目录已存在同名简历");
    db.close();
  });

  it("saves, lists, and deletes AI analysis reports", async () => {
    const db = await createTempDb();
    const sourceDir = fs.mkdtempSync(path.join(os.tmpdir(), "job-pulse-ai-report-source-"));
    const archiveDir = fs.mkdtempSync(path.join(os.tmpdir(), "job-pulse-ai-report-archive-"));
    tempDirs.push(sourceDir, archiveDir);
    const resumePath = path.join(sourceDir, "resume.docx");
    fs.writeFileSync(resumePath, "resume placeholder", "utf8");
    const resume = db.importResume({ filePath: resumePath }, archiveDir);
    const updatedResume = db.updateResume({
      id: resume.id,
      versionName: "前端版",
      targetRole: "前端工程师"
    });
    const job = db.createJob({
      company: "AI 报告公司",
      title: "前端工程师",
      jdRaw: "React TypeScript"
    });

    const saved = db.saveAiReport(job, updatedResume, {
      score: 88,
      businessProjectScore: 90,
      skillsScore: 80,
      backgroundScore: 86,
      educationScore: 89,
      parsingQualityScore: 84,
      missingSkills: ["性能优化"],
      suggestions: ["补充量化结果"],
      jdHighlights: ["React"],
      interviewQuestions: ["介绍项目"],
      generatedAt: "2026-08-11T00:00:00.000Z",
      provider: "http"
    });

    expect(db.listAiReports()).toHaveLength(1);
    expect(db.listAiReports()[0]).toMatchObject({
      id: saved.id,
      company: "AI 报告公司",
      jobTitle: "前端工程师",
      resumeVersionName: "前端版",
      report: {
        score: 88,
        suggestions: ["补充量化结果"]
      }
    });
    expect(db.listJobs()).toHaveLength(1);
    expect(db.deleteAiReport(saved.id)).toBe(true);
    expect(db.listAiReports()).toHaveLength(0);

    db.close();
  });
});
