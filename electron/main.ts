import {
  app,
  BrowserWindow,
  dialog,
  ipcMain,
  shell,
  type OpenDialogOptions,
  type SaveDialogOptions
} from "electron";
import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { JobDatabase } from "../src/main/db/jobDatabase.js";
import { runAiAnalysis } from "../src/main/services/aiAnalysis.js";
import { JobsService } from "../src/main/services/jobs.js";
import { buildResumeAnalysisText } from "../src/main/services/resumeText.js";
import { parseJobUrl } from "../src/main/services/urlParser.js";
import { readRenderedPage } from "../src/main/services/browserPageReader.js";
import type {
  CreateJobInput,
  CreateTagInput,
  ImportMaterialInput,
  ImportResumeInput,
  BackupData,
  JobFilter,
  AiConfig,
  MaterialCategory,
  JobStatus,
  ParseUrlInput,
  RunAiAnalysisInput,
  UpdateJobInput,
  UpdateMaterialInput,
  UpdateResumeInput
} from "../src/shared/types.js";
import { validateParseUrlInput, validateRunAiAnalysisInput } from "../src/shared/validators.js";

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const projectRoot = path.resolve(__dirname, "../..");

const loadProjectEnv = (): void => {
  const envPath = path.join(projectRoot, ".env");
  if (!fs.existsSync(envPath)) return;
  for (const line of fs.readFileSync(envPath, "utf8").split(/\r?\n/)) {
    const trimmed = line.trim();
    if (!trimmed || trimmed.startsWith("#")) continue;
    const delimiter = trimmed.indexOf("=");
    if (delimiter < 1) continue;
    const key = trimmed.slice(0, delimiter).trim();
    const value = trimmed.slice(delimiter + 1).trim().replace(/^(["'])(.*)\1$/, "$2");
    if (process.env[key] === undefined) process.env[key] = value;
  }
};

loadProjectEnv();

const getAiConfig = (): AiConfig => ({
  mode: "http",
  endpoint: process.env.JOB_PULSE_AI_ENDPOINT?.trim() ?? "",
  apiKey: process.env.JOB_PULSE_AI_API_KEY?.trim() ?? "",
  model: process.env.JOB_PULSE_AI_MODEL?.trim() ?? ""
});

const customUserDataPath = process.env.JOB_PULSE_USER_DATA_DIR;
if (customUserDataPath) {
  app.setPath("userData", customUserDataPath);
}

const remoteDebuggingPort = process.env.JOB_PULSE_REMOTE_DEBUGGING_PORT;
if (remoteDebuggingPort) {
  app.commandLine.appendSwitch("remote-debugging-port", remoteDebuggingPort);
}

let mainWindow: BrowserWindow | null = null;
let jobsService: JobsService | null = null;
let jobDatabase: JobDatabase | null = null;

const getJobsService = (): JobsService => {
  if (!jobsService) {
    throw new Error("岗位服务尚未初始化");
  }
  return jobsService;
};

const getMaterialsDir = (): string => path.join(app.getPath("userData"), "materials");
const getResumesDir = (): string => path.join(app.getPath("userData"), "resumes");

const createMainWindow = (): void => {
  mainWindow = new BrowserWindow({
    width: 1180,
    height: 760,
    minWidth: 900,
    minHeight: 620,
    title: "Job-Pulse",
    webPreferences: {
      preload: path.join(__dirname, "preload.js"),
      nodeIntegration: false,
      contextIsolation: true,
      sandbox: false
    }
  });

  const devServerUrl = process.env.VITE_DEV_SERVER_URL;
  if (devServerUrl) {
    void mainWindow.loadURL(devServerUrl);
  } else {
    void mainWindow.loadFile(path.join(projectRoot, "dist", "index.html"));
  }
};

const registerIpc = (): void => {
  ipcMain.handle("app:info", () => ({
    dbPath: jobDatabase?.path ?? ""
  }));

  ipcMain.handle("jobs:create", (_event, input: CreateJobInput) =>
    getJobsService().create(input)
  );

  ipcMain.handle("jobs:list", (_event, filter?: JobFilter) => getJobsService().list(filter ?? {}));

  ipcMain.handle("jobs:update", (_event, input: UpdateJobInput) =>
    getJobsService().update(input)
  );

  ipcMain.handle("jobs:updateStatus", (_event, id: string, status: JobStatus) =>
    getJobsService().updateStatus(id, status)
  );

  ipcMain.handle("tags:create", (_event, input: CreateTagInput) =>
    getJobsService().createTag(input)
  );

  ipcMain.handle("tags:list", () => getJobsService().listTags());

  ipcMain.handle("materials:list", () => getJobsService().listMaterials());

  ipcMain.handle("materials:importDialog", async (_event, category: MaterialCategory) => {
    const options: OpenDialogOptions = {
      title: "导入求职素材",
      filters: [
        { name: "Markdown / PDF", extensions: ["md", "markdown", "pdf"] }
      ],
      properties: ["openFile"]
    };
    const result = mainWindow
      ? await dialog.showOpenDialog(mainWindow, options)
      : await dialog.showOpenDialog(options);
    if (result.canceled || result.filePaths.length === 0) {
      return { canceled: true, message: "已取消导入" };
    }

    const material = getJobsService().importMaterial(
      { category, filePath: result.filePaths[0] },
      getMaterialsDir()
    );
    return { canceled: false, material, message: "导入完成" };
  });

  ipcMain.handle("materials:importFromPath", (_event, input: ImportMaterialInput) => {
    if (process.env.JOB_PULSE_TEST_MODE !== "1") {
      throw new Error("仅测试环境允许指定素材路径");
    }
    const material = getJobsService().importMaterial(input, getMaterialsDir());
    return { canceled: false, material, message: "导入完成" };
  });

  ipcMain.handle("materials:open", async (_event, id: string) => {
    const material = getJobsService().getMaterial(id);
    if (!material) {
      throw new Error("素材不存在");
    }
    if (!fs.existsSync(material.storedPath)) {
      throw new Error("素材归档文件不存在");
    }

    const openError = await shell.openPath(material.storedPath);
    return openError
      ? { ok: false, path: material.storedPath, message: openError }
      : { ok: true, path: material.storedPath, message: "已打开预览" };
  });

  ipcMain.handle("materials:update", (_event, input: UpdateMaterialInput) =>
    getJobsService().updateMaterial(input)
  );

  ipcMain.handle("materials:delete", (_event, id: string) => {
    getJobsService().deleteMaterial(id);
    return { deleted: true, id, message: "素材已删除" };
  });

  ipcMain.handle("resumes:list", () => getJobsService().listResumes());

  ipcMain.handle("resumes:importDialog", async () => {
    const options: OpenDialogOptions = {
      title: "导入简历",
      filters: [{ name: "DOCX / PDF", extensions: ["docx", "pdf"] }],
      properties: ["openFile"]
    };
    const result = mainWindow
      ? await dialog.showOpenDialog(mainWindow, options)
      : await dialog.showOpenDialog(options);
    if (result.canceled || result.filePaths.length === 0) {
      return { canceled: true, message: "已取消导入" };
    }

    const resume = getJobsService().importResume(
      { filePath: result.filePaths[0] },
      getResumesDir()
    );
    return { canceled: false, resume, message: "导入完成" };
  });

  ipcMain.handle("resumes:importFromPath", (_event, input: ImportResumeInput) => {
    if (process.env.JOB_PULSE_TEST_MODE !== "1") {
      throw new Error("仅测试环境允许指定简历路径");
    }
    const resume = getJobsService().importResume(input, getResumesDir());
    return { canceled: false, resume, message: "导入完成" };
  });

  ipcMain.handle("resumes:update", (_event, input: UpdateResumeInput) =>
    getJobsService().updateResume(input)
  );

  ipcMain.handle("resumes:open", async (_event, id: string) => {
    const resume = getJobsService().getResume(id);
    if (!resume) {
      throw new Error("简历不存在");
    }
    if (!fs.existsSync(resume.storedPath)) {
      throw new Error("简历归档文件不存在");
    }

    const openError = await shell.openPath(resume.storedPath);
    return openError
      ? { ok: false, path: resume.storedPath, message: openError }
      : { ok: true, path: resume.storedPath, message: "已打开简历预览" };
  });

  ipcMain.handle("resumes:exportDialog", async (_event, id: string) => {
    const resume = getJobsService().getResume(id);
    if (!resume) {
      throw new Error("简历不存在");
    }
    const options: OpenDialogOptions = {
      title: "选择简历导出目录",
      properties: ["openDirectory", "createDirectory"]
    };
    const result = mainWindow
      ? await dialog.showOpenDialog(mainWindow, options)
      : await dialog.showOpenDialog(options);
    if (result.canceled || result.filePaths.length === 0) {
      return { canceled: true, message: "已取消导出" };
    }

    const exportPath = getJobsService().exportResume(id, result.filePaths[0]);
    return { canceled: false, path: exportPath, message: `简历已导出：${path.basename(exportPath)}` };
  });

  ipcMain.handle("resumes:exportToDirectory", (_event, id: string, destinationDir: string) => {
    if (process.env.JOB_PULSE_TEST_MODE !== "1") {
      throw new Error("仅测试环境允许指定简历导出目录");
    }
    const exportPath = getJobsService().exportResume(id, destinationDir);
    return { canceled: false, path: exportPath, message: `简历已导出：${path.basename(exportPath)}` };
  });

  ipcMain.handle("resumes:delete", (_event, id: string) => {
    getJobsService().deleteResume(id);
    return { deleted: true, id, message: "简历版本已删除" };
  });

  ipcMain.handle("aiReports:list", () => getJobsService().listAiReports());

  ipcMain.handle("aiReports:delete", (_event, id: string) => {
    getJobsService().deleteAiReport(id);
    return { deleted: true, id, message: "AI 分析报告已删除" };
  });

  ipcMain.handle("ai:analyze", async (_event, input: RunAiAnalysisInput) => {
    const errors = validateRunAiAnalysisInput(input);
    if (errors.length > 0) {
      throw new Error(errors.join("；"));
    }

    const job = getJobsService().list().find((record) => record.id === input.jobId);
    if (!job) {
      throw new Error("岗位记录不存在");
    }

    const resume = getJobsService().getResume(input.resumeId);
    if (!resume) {
      throw new Error("简历不存在");
    }
    if (!fs.existsSync(resume.storedPath)) {
      throw new Error("简历归档文件不存在");
    }

    const resumeSummary = buildResumeAnalysisText(resume);
    const report = await runAiAnalysis({
      job,
      resume,
      resumeSummary,
      config: getAiConfig()
    });
    getJobsService().saveAiReport(job, resume, report);
    return report;
  });

  ipcMain.handle("parser:parseUrl", async (event, input: ParseUrlInput) => {
    const errors = validateParseUrlInput(input);
    if (errors.length > 0) {
      throw new Error(errors.join("；"));
    }
    return parseJobUrl(input.url.trim(), getAiConfig(), (progress) => {
      event.sender.send("parser:progress", progress);
    }, { renderPage: readRenderedPage });
  });

  ipcMain.handle("backup:exportDialog", async () => {
    const options: SaveDialogOptions = {
      title: "导出 Job-Pulse 备份",
      defaultPath: `job-pulse-backup-${new Date().toISOString().slice(0, 10)}.json`,
      filters: [{ name: "JSON Backup", extensions: ["json"] }]
    };
    const result = mainWindow
      ? await dialog.showSaveDialog(mainWindow, options)
      : await dialog.showSaveDialog(options);
    if (result.canceled || !result.filePath) {
      return {
        canceled: true,
        jobCount: 0,
        tagCount: 0,
        materialCount: 0,
        resumeCount: 0,
        aiReportCount: 0,
        message: "已取消导出"
      };
    }

    const backup = getJobsService().createBackup();
    fs.writeFileSync(result.filePath, JSON.stringify(backup, null, 2), "utf8");
    return {
      canceled: false,
      path: result.filePath,
      jobCount: backup.jobs.length,
      tagCount: backup.tags.length,
      materialCount: backup.materials?.length ?? 0,
      resumeCount: backup.resumes?.length ?? 0,
      aiReportCount: backup.aiReports?.length ?? 0,
      message: "导出完成"
    };
  });

  ipcMain.handle("backup:importDialog", async () => {
    const options: OpenDialogOptions = {
      title: "导入 Job-Pulse 备份",
      filters: [{ name: "JSON Backup", extensions: ["json"] }],
      properties: ["openFile"]
    };
    const result = mainWindow
      ? await dialog.showOpenDialog(mainWindow, options)
      : await dialog.showOpenDialog(options);
    if (result.canceled || result.filePaths.length === 0) {
      return {
        canceled: true,
        jobCount: 0,
        tagCount: 0,
        materialCount: 0,
        resumeCount: 0,
        aiReportCount: 0,
        message: "已取消导入"
      };
    }

    const backup = JSON.parse(fs.readFileSync(result.filePaths[0], "utf8")) as BackupData;
    const importResult = getJobsService().importBackup(backup);
    return { ...importResult, path: result.filePaths[0] };
  });

  ipcMain.handle("backup:exportToPath", (_event, filePath: string) => {
    if (process.env.JOB_PULSE_TEST_MODE !== "1") {
      throw new Error("仅测试环境允许指定备份路径");
    }
    const backup = getJobsService().createBackup();
    fs.writeFileSync(filePath, JSON.stringify(backup, null, 2), "utf8");
    return {
      canceled: false,
      path: filePath,
      jobCount: backup.jobs.length,
      tagCount: backup.tags.length,
      materialCount: backup.materials?.length ?? 0,
      resumeCount: backup.resumes?.length ?? 0,
      aiReportCount: backup.aiReports?.length ?? 0,
      message: "导出完成"
    };
  });

  ipcMain.handle("backup:importFromPath", (_event, filePath: string) => {
    if (process.env.JOB_PULSE_TEST_MODE !== "1") {
      throw new Error("仅测试环境允许指定备份路径");
    }
    const backup = JSON.parse(fs.readFileSync(filePath, "utf8")) as BackupData;
    const importResult = getJobsService().importBackup(backup);
    return { ...importResult, path: filePath };
  });
};

app.whenReady().then(async () => {
  const dbPath = path.join(app.getPath("userData"), "job-pulse.sqlite");
  jobDatabase = new JobDatabase(dbPath);
  await jobDatabase.init();
  jobsService = new JobsService(jobDatabase);
  registerIpc();
  createMainWindow();
});

app.on("window-all-closed", () => {
  jobDatabase?.close();
  if (process.platform !== "darwin") {
    app.quit();
  }
});

app.on("activate", () => {
  if (BrowserWindow.getAllWindows().length === 0) {
    createMainWindow();
  }
});
