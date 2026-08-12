import { FormEvent, useEffect, useMemo, useState } from "react";
import { createRoot } from "react-dom/client";
import "./styles.css";
import { buildJobReminders } from "./shared/reminders";
import { buildJobStatistics } from "./shared/statistics";
import {
  JOB_STATUSES,
  MATERIAL_CATEGORIES,
  type AiAnalysisReport,
  type AiAnalysisHistoryItem,
  type AppInfo,
  type CreateJobInput,
  type CreateTagInput,
  type JobFilter,
  type JobRecord,
  type JobStatus,
  type Material,
  type MaterialCategory,
  type ParseUrlResult,
  type ParseProgress,
  type ResumeVersion,
  type ReminderType,
  type Tag
} from "./shared/types";
import {
  validateCreateJobInput,
  validateCreateTagInput,
  validateUpdateJobInput
} from "./shared/validators";

const emptyForm: CreateJobInput = {
  company: "",
  title: "",
  unit: "",
  url: "",
  location: "",
  type: "",
  jdRaw: "",
  applicationDate: "",
  assessmentTime: "",
  interviewTime: "",
  deadlineTime: "",
  feedback: "",
  tagIds: []
};

const emptyTagForm: CreateTagInput = {
  name: "",
  kind: "skill"
};

const emptyFilter: JobFilter = {
  query: "",
  status: "",
  tagId: ""
};

const materialCategoryLabels: Record<MaterialCategory, string> = {
  project: "项目经历",
  internship: "实习经历",
  paper: "论文材料",
  interview: "面试问答"
};

const workspaceTabs = [
  { id: "jobs", label: "岗位追踪" },
  { id: "reminders", label: "时间提醒" },
  { id: "stats", label: "统计" },
  { id: "resumes", label: "简历" },
  { id: "materials", label: "素材库" },
  { id: "ai", label: "AI 分析" },
  { id: "backup", label: "备份" }
] as const;

type WorkspaceTab = (typeof workspaceTabs)[number]["id"];

const formatReminderDue = (dueAt: string, type: ReminderType): string =>
  new Intl.DateTimeFormat("zh-CN", {
    year: "numeric",
    month: "2-digit",
    day: "2-digit",
    ...(type === "assessment" ? {} : { hour: "2-digit", minute: "2-digit" })
  }).format(new Date(dueAt));

const toDateInputValue = (value: string | null): string => value?.slice(0, 10) ?? "";

const parseStages = [
  { stage: "fetching", label: "读取岗位页面" },
  { stage: "checking", label: "检查登录或验证状态" },
  { stage: "extracting", label: "调用 AI 提取岗位信息" },
  { stage: "completed", label: "整理可编辑岗位草稿" }
] as const;

const reminderDistanceText = (daysUntil: number): string => {
  if (daysUntil < 0) return `已逾期 ${Math.abs(daysUntil)} 天`;
  if (daysUntil === 0) return "今天";
  return `还有 ${daysUntil} 天`;
};

const formatBackupCounts = (result: {
  jobCount: number;
  tagCount: number;
  materialCount: number;
  resumeCount: number;
  aiReportCount: number;
}): string =>
  `${result.jobCount} 条岗位，${result.tagCount} 个标签，${result.materialCount} 份素材，${result.resumeCount} 份简历，${result.aiReportCount} 份 AI 报告`;

function App() {
  const [appInfo, setAppInfo] = useState<AppInfo>({ dbPath: "" });
  const [jobs, setJobs] = useState<JobRecord[]>([]);
  const [tags, setTags] = useState<Tag[]>([]);
  const [materials, setMaterials] = useState<Material[]>([]);
  const [resumes, setResumes] = useState<ResumeVersion[]>([]);
  const [form, setForm] = useState<CreateJobInput>(emptyForm);
  const [selectedJobId, setSelectedJobId] = useState("");
  const [editForm, setEditForm] = useState<CreateJobInput>(emptyForm);
  const [tagForm, setTagForm] = useState<CreateTagInput>(emptyTagForm);
  const [filter, setFilter] = useState<JobFilter>(emptyFilter);
  const [materialCategory, setMaterialCategory] = useState<MaterialCategory>("project");
  const [selectedMaterialId, setSelectedMaterialId] = useState("");
  const [materialForm, setMaterialForm] = useState({
    displayName: "",
    category: "project" as MaterialCategory,
    note: ""
  });
  const [materialFilter, setMaterialFilter] = useState({
    query: "",
    category: "" as MaterialCategory | ""
  });
  const [activeTab, setActiveTab] = useState<WorkspaceTab>("jobs");
  const [jobEntryMode, setJobEntryMode] = useState<"parser" | "manual">("parser");
  const [parseUrl, setParseUrl] = useState("");
  const [parseResult, setParseResult] = useState<ParseUrlResult | null>(null);
  const [parseProgress, setParseProgress] = useState<ParseProgress | null>(null);
  const [parseBusy, setParseBusy] = useState(false);
  const [saveDraftBusy, setSaveDraftBusy] = useState(false);
  const [draftForm, setDraftForm] = useState<CreateJobInput>(emptyForm);
  const [selectedResumeId, setSelectedResumeId] = useState("");
  const [resumeForm, setResumeForm] = useState({ versionName: "", targetRole: "", note: "" });
  const [aiJobId, setAiJobId] = useState("");
  const [aiResumeId, setAiResumeId] = useState("");
  const [aiReport, setAiReport] = useState<AiAnalysisReport | null>(null);
  const [aiHistory, setAiHistory] = useState<AiAnalysisHistoryItem[]>([]);
  const [error, setError] = useState("");
  const [backupMessage, setBackupMessage] = useState("尚未执行备份操作");
  const [materialMessage, setMaterialMessage] = useState("素材只保存在本地归档目录");
  const [resumeMessage, setResumeMessage] = useState("简历只保存在本地归档目录，支持 DOCX/PDF");
  const [aiMessage, setAiMessage] = useState("选择岗位和简历后可生成本地 ATS 分析结果");
  const [statusMessage, setStatusMessage] = useState("正在连接本地服务...");

  const jobCountText = useMemo(() => `当前本地记录：${jobs.length} 条`, [jobs.length]);
  const selectedJob = useMemo(
    () => jobs.find((job) => job.id === selectedJobId) ?? null,
    [jobs, selectedJobId]
  );
  const reminders = useMemo(() => buildJobReminders(jobs), [jobs]);
  const statistics = useMemo(() => buildJobStatistics(jobs), [jobs]);
  const selectedResume = useMemo(
    () => resumes.find((resume) => resume.id === selectedResumeId) ?? null,
    [resumes, selectedResumeId]
  );
  const selectedMaterial = useMemo(
    () => materials.find((material) => material.id === selectedMaterialId) ?? null,
    [materials, selectedMaterialId]
  );
  const filteredMaterials = useMemo(() => {
    const query = materialFilter.query.trim().toLowerCase();
    return materials.filter((material) => {
      const matchesCategory = !materialFilter.category || material.category === materialFilter.category;
      const haystack = `${material.displayName} ${material.name} ${material.note ?? ""}`.toLowerCase();
      const matchesQuery = !query || haystack.includes(query);
      return matchesCategory && matchesQuery;
    });
  }, [materials, materialFilter]);
  const reminderCountText = useMemo(() => {
    const overdueCount = reminders.filter((reminder) => reminder.urgency === "overdue").length;
    const todayCount = reminders.filter((reminder) => reminder.urgency === "today").length;
    return `提醒 ${reminders.length} 条，逾期 ${overdueCount} 条，今日 ${todayCount} 条`;
  }, [reminders]);
  const loadJobs = async (nextFilter: JobFilter = filter) => {
    const [info, records] = await Promise.all([
      window.jobPulse.getAppInfo(),
      window.jobPulse.listJobs(nextFilter)
    ]);
    setAppInfo(info);
    setJobs(records);
    setStatusMessage("本地服务已连接，数据来自 SQLite 文件");
  };

  const loadTags = async () => {
    setTags(await window.jobPulse.listTags());
  };

  const loadMaterials = async () => {
    setMaterials(await window.jobPulse.listMaterials());
  };

  const loadResumes = async () => {
    setResumes(await window.jobPulse.listResumes());
  };

  const loadAiHistory = async () => {
    setAiHistory(await window.jobPulse.listAiReports());
  };

  useEffect(() => {
    Promise.all([loadJobs(emptyFilter), loadTags(), loadMaterials(), loadResumes(), loadAiHistory()]).catch((loadError: unknown) => {
      setStatusMessage("本地服务连接失败");
      setError(loadError instanceof Error ? loadError.message : "未知错误");
    });
  }, []);

  useEffect(() => window.jobPulse.onParseProgress(setParseProgress), []);

  const updateField = (key: keyof CreateJobInput, value: string) => {
    setForm((current) => ({ ...current, [key]: value }));
  };

  const updateEditField = (key: keyof CreateJobInput, value: string) => {
    setEditForm((current) => ({ ...current, [key]: value }));
  };

  const selectJob = (job: JobRecord) => {
    setSelectedJobId(job.id);
    setEditForm({
      company: job.company,
      title: job.title,
      unit: job.unit ?? "",
      url: job.url ?? "",
      location: job.location ?? "",
      type: job.type ?? "",
      jdRaw: job.jdRaw ?? "",
      applicationDate: job.applicationDate ?? "",
      assessmentTime: toDateInputValue(job.assessmentTime),
      interviewTime: job.interviewTime ?? "",
      deadlineTime: job.deadlineTime ?? "",
      feedback: job.feedback ?? "",
      tagIds: job.tags.map((tag) => tag.id)
    });
    setStatusMessage(`正在编辑：${job.company} - ${job.title}`);
  };

  const openReminderJob = (jobId: string) => {
    const job = jobs.find((record) => record.id === jobId);
    if (!job) return;
    selectJob(job);
    setActiveTab("jobs");
  };

  const updateFilter = (key: keyof JobFilter, value: string) => {
    setFilter((current) => ({ ...current, [key]: value }));
  };

  const applyFilter = async (event: FormEvent) => {
    event.preventDefault();
    await loadJobs(filter);
    setStatusMessage("筛选已应用");
  };

  const clearFilter = async () => {
    setFilter(emptyFilter);
    await loadJobs(emptyFilter);
    setStatusMessage("筛选已清空");
  };

  const createTag = async (event: FormEvent) => {
    event.preventDefault();
    setError("");

    const errors = validateCreateTagInput(tagForm);
    if (errors.length > 0) {
      setError(errors.join("；"));
      return;
    }

    try {
      const tag = await window.jobPulse.createTag(tagForm);
      setTagForm(emptyTagForm);
      await loadTags();
      setStatusMessage(`标签已创建：${tag.name}`);
    } catch (tagError) {
      setError(tagError instanceof Error ? tagError.message : "标签创建失败");
    }
  };

  const toggleEditTag = (tagId: string) => {
    setEditForm((current) => {
      const selected = new Set(current.tagIds ?? []);
      if (selected.has(tagId)) {
        selected.delete(tagId);
      } else {
        selected.add(tagId);
      }
      return { ...current, tagIds: [...selected] };
    });
  };

  const exportBackup = async () => {
    setError("");
    try {
      const result = await window.jobPulse.exportBackup();
      setBackupMessage(
        result.canceled
          ? result.message
          : `${result.message}：${formatBackupCounts(result)}`
      );
      if (!result.canceled) {
        setStatusMessage("本地备份已导出");
      }
    } catch (backupError) {
      setError(backupError instanceof Error ? backupError.message : "导出失败");
    }
  };

  const importBackup = async () => {
    setError("");
    try {
      const result = await window.jobPulse.importBackup();
      setBackupMessage(
        result.canceled
          ? result.message
          : `${result.message}：恢复 ${formatBackupCounts(result)}`
      );
      if (!result.canceled) {
        setSelectedJobId("");
        setSelectedMaterialId("");
        setSelectedResumeId("");
        setAiReport(null);
        setEditForm(emptyForm);
        setFilter(emptyFilter);
        setMaterialForm({ displayName: "", category: "project", note: "" });
        setResumeForm({ versionName: "", targetRole: "", note: "" });
        await Promise.all([
          loadTags(),
          loadJobs(emptyFilter),
          loadMaterials(),
          loadResumes(),
          loadAiHistory()
        ]);
        setStatusMessage("本地备份已导入并刷新");
      }
    } catch (backupError) {
      setError(backupError instanceof Error ? backupError.message : "导入失败");
    }
  };

  const importMaterial = async () => {
    setError("");
    try {
      const result = await window.jobPulse.importMaterial(materialCategory);
      setMaterialMessage(result.material ? `${result.message}：${result.material.name}` : result.message);
      if (result.material) {
        await loadMaterials();
        setSelectedMaterialId(result.material.id);
        setMaterialForm({
          displayName: result.material.displayName,
          category: result.material.category,
          note: result.material.note ?? ""
        });
        setStatusMessage(`素材已导入：${result.material.name}`);
      }
    } catch (materialError) {
      setError(materialError instanceof Error ? materialError.message : "素材导入失败");
    }
  };

  const selectMaterial = (material: Material) => {
    setSelectedMaterialId(material.id);
    setMaterialForm({
      displayName: material.displayName,
      category: material.category,
      note: material.note ?? ""
    });
    setMaterialMessage(`正在编辑素材：${material.displayName}`);
  };

  const openMaterial = async (id: string) => {
    setError("");
    try {
      const result = await window.jobPulse.openMaterial(id);
      setMaterialMessage(result.message);
    } catch (materialError) {
      setError(materialError instanceof Error ? materialError.message : "素材预览失败");
    }
  };

  const updateMaterial = async (event: FormEvent) => {
    event.preventDefault();
    setError("");
    if (!selectedMaterialId) {
      setError("请先选择一份素材");
      return;
    }

    try {
      const updated = await window.jobPulse.updateMaterial({
        id: selectedMaterialId,
        displayName: materialForm.displayName,
        category: materialForm.category,
        note: materialForm.note
      });
      await loadMaterials();
      setMaterialMessage(`素材已更新：${updated.displayName}`);
    } catch (materialError) {
      setError(materialError instanceof Error ? materialError.message : "素材更新失败");
    }
  };

  const deleteMaterial = async (id: string) => {
    setError("");
    try {
      const result = await window.jobPulse.deleteMaterial(id);
      await loadMaterials();
      if (selectedMaterialId === id) {
        setSelectedMaterialId("");
        setMaterialForm({ displayName: "", category: "project", note: "" });
      }
      setMaterialMessage(result.message);
    } catch (materialError) {
      setError(materialError instanceof Error ? materialError.message : "素材删除失败");
    }
  };

  const importResume = async () => {
    setError("");
    try {
      const result = await window.jobPulse.importResume();
      setResumeMessage(result.resume ? `${result.message}：${result.resume.name}` : result.message);
      if (result.resume) {
        await loadResumes();
        setSelectedResumeId(result.resume.id);
        setResumeForm({
          versionName: result.resume.versionName,
          targetRole: result.resume.targetRole ?? "",
          note: result.resume.note ?? ""
        });
        setAiResumeId(result.resume.id);
        setStatusMessage(`简历已导入：${result.resume.name}`);
      }
    } catch (resumeError) {
      setError(resumeError instanceof Error ? resumeError.message : "简历导入失败");
    }
  };

  const selectResume = (resume: ResumeVersion) => {
    setSelectedResumeId(resume.id);
    setResumeForm({
      versionName: resume.versionName,
      targetRole: resume.targetRole ?? "",
      note: resume.note ?? ""
    });
    setResumeMessage(`正在编辑简历版本：${resume.versionName}`);
  };

  const updateResume = async (event: FormEvent) => {
    event.preventDefault();
    setError("");
    if (!selectedResumeId) {
      setError("请先选择一份简历");
      return;
    }

    try {
      const updated = await window.jobPulse.updateResume({
        id: selectedResumeId,
        versionName: resumeForm.versionName,
        targetRole: resumeForm.targetRole,
        note: resumeForm.note
      });
      await loadResumes();
      setResumeMessage(`简历版本已更新：${updated.versionName}`);
    } catch (resumeError) {
      setError(resumeError instanceof Error ? resumeError.message : "简历版本更新失败");
    }
  };

  const openResume = async (id: string) => {
    setError("");
    try {
      const result = await window.jobPulse.openResume(id);
      setResumeMessage(result.message);
    } catch (resumeError) {
      setError(resumeError instanceof Error ? resumeError.message : "简历预览失败");
    }
  };

  const exportResume = async (id: string) => {
    setError("");
    try {
      const result = await window.jobPulse.exportResume(id);
      setResumeMessage(result.message);
    } catch (resumeError) {
      setError(resumeError instanceof Error ? resumeError.message : "简历导出失败");
    }
  };

  const deleteResume = async (id: string) => {
    setError("");
    try {
      const result = await window.jobPulse.deleteResume(id);
      await loadResumes();
      if (selectedResumeId === id) {
        setSelectedResumeId("");
        setResumeForm({ versionName: "", targetRole: "", note: "" });
      }
      if (aiResumeId === id) setAiResumeId("");
      setResumeMessage(result.message);
    } catch (resumeError) {
      setError(resumeError instanceof Error ? resumeError.message : "简历删除失败");
    }
  };

  const parseJobUrl = async () => {
    setError("");
    setParseResult(null);
    setParseBusy(true);
    setParseProgress({ stage: "fetching", message: "正在读取岗位页面…" });
    setStatusMessage("已开始解析岗位");
    try {
      const result = await window.jobPulse.parseUrl({ url: parseUrl });
      setParseResult(result);
      setDraftForm({
        ...emptyForm,
        company: result.draft.company,
        title: result.draft.title,
        url: result.draft.url,
        location: result.draft.location ?? "",
        type: result.draft.type ?? "",
        jdRaw: result.draft.jdRaw ?? ""
      });
      setStatusMessage(result.message);
    } catch (parseError) {
      const message = parseError instanceof Error ? parseError.message : "URL 解析失败";
      setParseProgress({ stage: "failed", message });
      setError(message);
      setStatusMessage("岗位解析失败，可检查配置后重试");
    } finally {
      setParseBusy(false);
    }
  };

  const updateDraftField = (key: keyof CreateJobInput, value: string) => {
    setDraftForm((current) => ({ ...current, [key]: value }));
  };

  const saveDraftJob = async () => {
    setError("");
    const errors = validateCreateJobInput(draftForm);
    if (errors.length > 0) {
      setError(errors.join("；"));
      return;
    }

    setSaveDraftBusy(true);
    setStatusMessage("正在保存岗位草稿…");
    try {
      await window.jobPulse.createJob(draftForm);
      setParseResult(null);
      setDraftForm(emptyForm);
      setParseUrl("");
      await loadJobs(emptyFilter);
      setActiveTab("jobs");
      setStatusMessage("岗位解析结果已保存为岗位");
    } catch (saveError) {
      setError(saveError instanceof Error ? saveError.message : "草稿保存失败");
      setStatusMessage("岗位草稿保存失败");
    } finally {
      setSaveDraftBusy(false);
    }
  };

  const runAnalysis = async () => {
    setError("");
    setAiReport(null);
    try {
      const report = await window.jobPulse.runAiAnalysis({
        jobId: aiJobId,
        resumeId: aiResumeId
      });
      setAiReport(report);
      await loadAiHistory();
      setAiMessage(`分析完成：ATS ${report.score} 分`);
      setStatusMessage("AI 分析已生成");
    } catch (analysisError) {
      setAiMessage("分析失败，岗位记录未被修改");
      setError(analysisError instanceof Error ? analysisError.message : "AI 分析失败");
    }
  };

  const deleteAiReport = async (id: string) => {
    setError("");
    try {
      const result = await window.jobPulse.deleteAiReport(id);
      await loadAiHistory();
      setAiMessage(result.message);
    } catch (analysisError) {
      setError(analysisError instanceof Error ? analysisError.message : "AI 报告删除失败");
    }
  };

  const createJob = async (event: FormEvent) => {
    event.preventDefault();
    setError("");

    const errors = validateCreateJobInput(form);
    if (errors.length > 0) {
      setError(errors.join("；"));
      return;
    }

    try {
      await window.jobPulse.createJob(form);
      setForm(emptyForm);
      await loadJobs();
      setStatusMessage("岗位已保存并重新读取");
    } catch (createError) {
      setError(createError instanceof Error ? createError.message : "保存失败");
    }
  };

  const saveJobEdit = async (event: FormEvent) => {
    event.preventDefault();
    setError("");

    if (!selectedJobId) {
      setError("请先选择一条岗位记录");
      return;
    }

    const payload = { id: selectedJobId, ...editForm };
    const errors = validateUpdateJobInput(payload);
    if (errors.length > 0) {
      setError(errors.join("；"));
      return;
    }

    try {
      const updated = await window.jobPulse.updateJob(payload);
      await loadJobs();
      setStatusMessage(`岗位已更新：${updated.company} - ${updated.title}`);
    } catch (updateError) {
      setError(updateError instanceof Error ? updateError.message : "岗位更新失败");
    }
  };

  const updateStatus = async (id: string, status: JobStatus) => {
    setError("");
    try {
      await window.jobPulse.updateJobStatus(id, status);
      await loadJobs();
      setStatusMessage(`状态已更新为：${status}`);
    } catch (updateError) {
      setError(updateError instanceof Error ? updateError.message : "状态更新失败");
    }
  };

  return (
    <main className="app-shell">
      <section className="header-band">
        <div>
          <h1>Job-Pulse</h1>
        </div>
        <div className="status-panel">
          <strong>{statusMessage}</strong>
          <span>{jobCountText}</span>
        </div>
      </section>

      <section className="workspace">
        <aside className="sidebar module-card">
          <div className="module-title">
            <span>工作区</span>
            <h2>功能</h2>
          </div>
          <nav className="sidebar-nav" aria-label="工作区">
            {workspaceTabs.map((tab) => (
              <button
                className={activeTab === tab.id ? "nav-button active" : "nav-button"}
                data-testid={`tab-${tab.id}`}
                key={tab.id}
                onClick={() => setActiveTab(tab.id)}
                type="button"
              >
                {tab.label}
              </button>
            ))}
          </nav>
        </aside>

        <section className="workspace-panel module-card">
          <section className="content-stack">
          {activeTab === "jobs" && (
          <section className="controls-panel">
            <section className="job-entry-panel">
              <div className="entry-mode-bar" data-testid="entry-mode-bar">
                <button
                  className={jobEntryMode === "parser" ? "mode-button active" : "mode-button"}
                  data-testid="entry-mode-parser"
                  onClick={() => setJobEntryMode("parser")}
                  type="button"
                >
                  岗位解析
                </button>
                <button
                  className={jobEntryMode === "manual" ? "mode-button active" : "mode-button"}
                  data-testid="entry-mode-manual"
                  onClick={() => setJobEntryMode("manual")}
                  type="button"
                >
                  手动录入
                </button>
              </div>

              {jobEntryMode === "parser" && (
              <section className="parser-panel">
                <div className="module-title">
                  <span>岗位解析</span>
                  <h2>链接生成草稿</h2>
                </div>
                <div className="parser-row">
                  <label>
                    岗位链接
                    <input
                      data-testid="parse-url"
                      value={parseUrl}
                      disabled={parseBusy}
                      onChange={(event) => setParseUrl(event.target.value)}
                      placeholder="https://..."
                    />
                  </label>
                  <button
                    className={parseBusy ? "loading-button" : ""}
                    data-testid="parse-submit"
                    disabled={parseBusy}
                    onClick={parseJobUrl}
                    type="button"
                  >
                    {parseBusy ? <><span className="button-spinner" aria-hidden="true" />正在生成…</> : parseProgress?.stage === "completed" ? "重新生成" : "生成草稿"}
                  </button>
                </div>
                <p className="backup-note">解析会读取 Job-Pulse/.env 中的接口配置，并将公开页面正文发送至该接口，用于提取岗位名称、工作地点、岗位类型和 JD。</p>
                {(parseBusy || parseProgress) && (
                  <section className={`parse-progress ${parseProgress?.stage === "failed" ? "has-error" : ""}`} data-testid="parse-progress" aria-live="polite">
                    <div className="parse-progress-header">
                      <strong>{parseProgress?.message ?? "正在准备解析…"}</strong>
                      {parseBusy && <span className="progress-live">处理中</span>}
                    </div>
                    <div className="parse-step-list">
                      {parseStages.map((item) => {
                        const currentIndex = parseProgress ? parseStages.findIndex((step) => step.stage === parseProgress.stage) : 0;
                        const itemIndex = parseStages.findIndex((step) => step.stage === item.stage);
                        const done = parseProgress?.stage === "completed" || (currentIndex >= 0 && itemIndex < currentIndex);
                        const active = parseProgress?.stage === item.stage && parseProgress.stage !== "completed";
                        return (
                          <div className={`parse-step ${done ? "done" : ""} ${active ? "active" : ""}`} key={item.stage}>
                            <span className="parse-step-mark">{done ? "✓" : active ? "…" : "○"}</span>
                            <span>{item.label}</span>
                          </div>
                        );
                      })}
                    </div>
                  </section>
                )}
                {parseResult && (
                  <section className="draft-panel" data-testid="parse-result">
                    <div className={`parse-status parse-${parseResult.status.toLowerCase()}`}>
                      {parseResult.status === "READY" ? "可保存" : parseResult.status === "NEEDS_USER_ACTION" ? "需人工处理" : "解析失败"}
                    </div>
                    <p className="backup-message">{parseResult.message}</p>
                    <div className="draft-grid">
                      <label>
                        公司名称
                        <input
                          data-testid="draft-company"
                          value={draftForm.company}
                          onChange={(event) => updateDraftField("company", event.target.value)}
                        />
                      </label>
                      <label>
                        岗位名称
                        <input
                          data-testid="draft-title"
                          value={draftForm.title}
                          onChange={(event) => updateDraftField("title", event.target.value)}
                        />
                      </label>
                      <label>
                        工作地点
                        <input
                          data-testid="draft-location"
                          value={draftForm.location}
                          onChange={(event) => updateDraftField("location", event.target.value)}
                        />
                      </label>
                      <label>
                        岗位类型
                        <input
                          data-testid="draft-type"
                          value={draftForm.type}
                          onChange={(event) => updateDraftField("type", event.target.value)}
                        />
                      </label>
                    </div>
                    <label>
                      岗位链接
                      <input
                        data-testid="draft-url"
                        value={draftForm.url}
                        onChange={(event) => updateDraftField("url", event.target.value)}
                      />
                    </label>
                    <label>
                      JD 草稿
                      <textarea
                        data-testid="draft-jd"
                        value={draftForm.jdRaw}
                        onChange={(event) => updateDraftField("jdRaw", event.target.value)}
                      />
                    </label>
                    <button data-testid="draft-save" disabled={saveDraftBusy} onClick={saveDraftJob} type="button">
                      {saveDraftBusy ? <><span className="button-spinner" aria-hidden="true" />正在保存…</> : "确认并保存岗位"}
                    </button>
                  </section>
                )}
              </section>
              )}

              {jobEntryMode === "manual" && (
              <form className="job-form" onSubmit={createJob}>
                <div className="module-title">
                  <span>手动录入</span>
                  <h2>新增岗位</h2>
                </div>
                <div className="entry-grid">
                  <label>
                    公司名称
                    <input
                      data-testid="create-company"
                      value={form.company}
                      onChange={(event) => updateField("company", event.target.value)}
                      placeholder="例如：XX科技"
                    />
                  </label>
                  <label>
                    岗位名称
                    <input
                      data-testid="create-title"
                      value={form.title}
                      onChange={(event) => updateField("title", event.target.value)}
                      placeholder="例如：前端开发实习生"
                    />
                  </label>
                  <label>
                    岗位链接
                    <input
                      data-testid="create-url"
                      value={form.url}
                      onChange={(event) => updateField("url", event.target.value)}
                      placeholder="https://..."
                    />
                  </label>
                  <label>
                    工作地点
                    <input
                      data-testid="create-location"
                      value={form.location}
                      onChange={(event) => updateField("location", event.target.value)}
                      placeholder="上海"
                    />
                  </label>
                  <label>
                    岗位类型
                    <input
                      data-testid="create-type"
                      value={form.type}
                      onChange={(event) => updateField("type", event.target.value)}
                      placeholder="实习 / 校招 / 社招"
                    />
                  </label>
                  <label>
                    投递日期
                    <input
                      data-testid="create-application-date"
                      type="date"
                      value={form.applicationDate}
                      onChange={(event) => updateField("applicationDate", event.target.value)}
                    />
                  </label>
                  <label>
                    测评日期
                    <input
                      data-testid="create-assessment-time"
                      type="date"
                      value={form.assessmentTime}
                      onChange={(event) => updateField("assessmentTime", event.target.value)}
                    />
                  </label>
                  <label>
                    面试时间
                    <input
                      data-testid="create-interview-time"
                      type="datetime-local"
                      value={form.interviewTime}
                      onChange={(event) => updateField("interviewTime", event.target.value)}
                    />
                  </label>
                  <label>
                    截止时间
                    <input
                      data-testid="create-deadline-time"
                      type="datetime-local"
                      value={form.deadlineTime}
                      onChange={(event) => updateField("deadlineTime", event.target.value)}
                    />
                  </label>
                </div>
                <label>
                  反馈内容
                  <textarea
                    data-testid="create-feedback"
                    value={form.feedback}
                    onChange={(event) => updateField("feedback", event.target.value)}
                    placeholder="记录 HR 或面试官反馈"
                  />
                </label>
                <label>
                  原始 JD
                  <textarea
                    data-testid="create-jd"
                    value={form.jdRaw}
                    onChange={(event) => updateField("jdRaw", event.target.value)}
                    placeholder="可手动粘贴，也可以先用右侧岗位解析生成草稿"
                  />
                </label>
                {error && <p className="error-message">{error}</p>}
                <button data-testid="create-submit" type="submit">保存岗位</button>
              </form>
              )}
            </section>

            <form className="filter-panel" data-testid="filter-form" onSubmit={applyFilter}>
              <div className="module-title">
                <span>筛选与标签</span>
                <h2>管理视图</h2>
              </div>
              <div className="filter-grid">
                <label>
                  公司/岗位搜索
                  <input
                    data-testid="filter-query"
                    value={filter.query}
                    onChange={(event) => updateFilter("query", event.target.value)}
                    placeholder="输入公司或岗位关键词"
                  />
                </label>
                <label>
                  状态
                  <select
                    data-testid="filter-status"
                    value={filter.status}
                    onChange={(event) => updateFilter("status", event.target.value)}
                  >
                    <option value="">全部状态</option>
                    {JOB_STATUSES.map((status) => (
                      <option key={status} value={status}>
                        {status}
                      </option>
                    ))}
                  </select>
                </label>
                <label>
                  标签
                  <select
                    data-testid="filter-tag"
                    value={filter.tagId}
                    onChange={(event) => updateFilter("tagId", event.target.value)}
                  >
                    <option value="">全部标签</option>
                    {tags.map((tag) => (
                      <option key={tag.id} value={tag.id}>
                        {tag.kind === "skill" ? "特长" : "偏好"} / {tag.name}
                      </option>
                    ))}
                  </select>
                </label>
              </div>
              <div className="button-row">
                <button data-testid="filter-submit" type="submit">应用筛选</button>
                <button className="secondary-button" onClick={clearFilter} type="button">清空</button>
              </div>
            </form>

            <form className="tag-panel" data-testid="tag-form" onSubmit={createTag}>
              <div className="tag-inputs">
                <label>
                  新标签
                  <input
                    data-testid="tag-name"
                    value={tagForm.name}
                    onChange={(event) => setTagForm((current) => ({ ...current, name: event.target.value }))}
                    placeholder="例如：Python / 远程"
                  />
                </label>
                <label>
                  类型
                  <select
                    data-testid="tag-kind"
                    value={tagForm.kind}
                    onChange={(event) =>
                      setTagForm((current) => ({
                        ...current,
                        kind: event.target.value === "preference" ? "preference" : "skill"
                      }))
                    }
                  >
                    <option value="skill">个人特长</option>
                    <option value="preference">求职偏好</option>
                  </select>
                </label>
                <button data-testid="tag-submit" type="submit">创建标签</button>
              </div>
              {tags.length > 0 && (
                <div className="tag-list" data-testid="tag-list">
                  {tags.map((tag) => (
                    <span className="tag-chip" key={tag.id}>
                      {tag.kind === "skill" ? "特长" : "偏好"} / {tag.name}
                    </span>
                  ))}
                </div>
              )}
            </form>
          </section>
          )}

          {activeTab === "reminders" && (
          <section className="reminders-panel">
            <div className="module-title">
              <span>时间提醒</span>
              <h2>待办时间线</h2>
            </div>
            <div className="reminder-summary" data-testid="reminder-count">
              <strong>{reminders.length}</strong>
              <span>{reminderCountText}</span>
            </div>
            {reminders.length === 0 ? (
              <p className="empty-state">未来 14 天内没有测评、面试或截止提醒。</p>
            ) : (
              <div className="reminder-list" data-testid="reminder-list">
                {reminders.map((reminder) => (
                  <article className={`reminder-item ${reminder.urgency}`} data-testid="reminder-item" key={reminder.id}>
                    <div className="reminder-main">
                      <span className="reminder-badge">{reminderDistanceText(reminder.daysUntil)}</span>
                      <div>
                        <strong>{reminder.company} / {reminder.title}</strong>
                        <p>{reminder.label}：{formatReminderDue(reminder.dueAt, reminder.type)}</p>
                      </div>
                    </div>
                    <button
                      className="secondary-button compact-action"
                      onClick={() => openReminderJob(reminder.jobId)}
                      type="button"
                    >
                      查看岗位
                    </button>
                  </article>
                ))}
              </div>
            )}
          </section>
          )}

          {activeTab === "stats" && (
          <section className="stats-panel">
            <div className="module-title">
              <span>统计</span>
              <h2>投递概览</h2>
            </div>
            <div className="stats-grid" data-testid="stats-summary">
              <article className="stat-card">
                <span>总岗位</span>
                <strong>{statistics.totalJobs}</strong>
              </article>
              <article className="stat-card">
                <span>活跃推进</span>
                <strong>{statistics.activeJobs}</strong>
              </article>
              <article className="stat-card">
                <span>Offer</span>
                <strong>{statistics.offerJobs}</strong>
              </article>
              <article className="stat-card">
                <span>Offer 率</span>
                <strong>{statistics.offerRate}%</strong>
              </article>
            </div>
            <section className="stats-section">
              <h3>状态分布</h3>
              <div className="stat-bars" data-testid="stats-status">
                {JOB_STATUSES.map((status) => {
                  const count = statistics.statusCounts[status];
                  const width = statistics.totalJobs === 0 ? 0 : Math.max(8, Math.round((count / statistics.totalJobs) * 100));
                  return (
                    <div className="stat-bar-row" key={status}>
                      <span>{status}</span>
                      <div className="stat-bar-track">
                        <div className="stat-bar-fill" style={{ width: `${width}%` }} />
                      </div>
                      <strong>{count}</strong>
                    </div>
                  );
                })}
              </div>
            </section>
            <div className="stats-two-column">
              <section className="stats-section">
                <h3>投递月份</h3>
                {statistics.monthlyApplications.length === 0 ? (
                  <p className="empty-state">还没有投递日期数据。</p>
                ) : (
                  <div className="mini-list" data-testid="stats-months">
                    {statistics.monthlyApplications.map((item) => (
                      <span key={item.month}>{item.month} · {item.count} 条</span>
                    ))}
                  </div>
                )}
              </section>
              <section className="stats-section">
                <h3>岗位类型</h3>
                {statistics.typeCounts.length === 0 ? (
                  <p className="empty-state">还没有岗位类型数据。</p>
                ) : (
                  <div className="mini-list" data-testid="stats-types">
                    {statistics.typeCounts.map((item) => (
                      <span key={item.type}>{item.type} · {item.count} 条</span>
                    ))}
                  </div>
                )}
              </section>
            </div>
          </section>
          )}

          {activeTab === "resumes" && (
          <section className="resumes-panel">
            <div className="module-title">
              <span>多版本简历</span>
              <h2>简历版本管理</h2>
            </div>
            <div className="resume-import-row">
              <button data-testid="resume-import" onClick={importResume} type="button">
                导入 DOCX/PDF 简历
              </button>
              <p className="backup-message" data-testid="resume-message">{resumeMessage}</p>
            </div>
            {resumes.length === 0 ? (
              <p className="empty-state">还没有简历版本。先导入一份 DOCX 或 PDF。</p>
            ) : (
              <div className="resume-version-list" data-testid="resume-list">
                {resumes.map((resume) => (
                  <article
                    className={selectedResumeId === resume.id ? "resume-version selected-row" : "resume-version"}
                    data-testid="resume-row"
                    key={resume.id}
                    onClick={() => selectResume(resume)}
                  >
                    <div>
                      <strong>{resume.versionName}</strong>
                      <span>
                        {resume.name} · {resume.format.toUpperCase()}
                        {resume.targetRole ? ` · ${resume.targetRole}` : ""}
                      </span>
                      {resume.note && <p>{resume.note}</p>}
                    </div>
                    <div className="resume-actions">
                      <button
                        className="secondary-button compact-action"
                        data-testid="resume-open"
                        onClick={(event) => {
                          event.stopPropagation();
                          openResume(resume.id);
                        }}
                        type="button"
                      >
                        预览
                      </button>
                      <button
                        className="secondary-button compact-action"
                        data-testid="resume-export"
                        onClick={(event) => {
                          event.stopPropagation();
                          exportResume(resume.id);
                        }}
                        type="button"
                      >
                        导出
                      </button>
                      <button
                        className="secondary-button compact-action"
                        data-testid="resume-delete"
                        onClick={(event) => {
                          event.stopPropagation();
                          deleteResume(resume.id);
                        }}
                        type="button"
                      >
                        删除
                      </button>
                    </div>
                  </article>
                ))}
              </div>
            )}
            {selectedResume && (
              <form className="resume-edit-panel" data-testid="resume-edit-form" onSubmit={updateResume}>
                <div className="module-title">
                  <span>版本信息</span>
                  <h2>{selectedResume.name}</h2>
                </div>
                <label>
                  版本名称
                  <input
                    data-testid="resume-version-name"
                    value={resumeForm.versionName}
                    onChange={(event) =>
                      setResumeForm((current) => ({ ...current, versionName: event.target.value }))
                    }
                  />
                </label>
                <label>
                  目标岗位
                  <input
                    data-testid="resume-target-role"
                    value={resumeForm.targetRole}
                    onChange={(event) =>
                      setResumeForm((current) => ({ ...current, targetRole: event.target.value }))
                    }
                    placeholder="例如：前端实习 / 算法校招"
                  />
                </label>
                <label>
                  备注
                  <textarea
                    data-testid="resume-note"
                    value={resumeForm.note}
                    onChange={(event) =>
                      setResumeForm((current) => ({ ...current, note: event.target.value }))
                    }
                    placeholder="记录这版简历适配的方向、修改点或投递场景"
                  />
                </label>
                <button data-testid="resume-save" type="submit">保存版本信息</button>
              </form>
            )}
          </section>
          )}

          {activeTab === "backup" && (
          <section className="backup-panel">
            <div className="module-title">
              <span>本地备份</span>
              <h2>完整数据导入导出</h2>
            </div>
            <div className="backup-scope" data-testid="backup-scope">
              <span>岗位 {jobs.length}</span>
              <span>标签 {tags.length}</span>
              <span>素材 {materials.length}</span>
              <span>简历 {resumes.length}</span>
              <span>AI 报告 {aiHistory.length}</span>
            </div>
            <div className="backup-actions">
              <button data-testid="backup-export" onClick={exportBackup} type="button">
                导出 JSON
              </button>
              <button
                className="secondary-button"
                data-testid="backup-import"
                onClick={importBackup}
                type="button"
              >
                导入 JSON
              </button>
            </div>
            <p className="backup-note">
              JSON 会保存岗位、标签、素材/简历元数据和 AI 报告历史；本轮暂不打包素材与简历的实际文件。
            </p>
            <p className="backup-message" data-testid="backup-message">{backupMessage}</p>
          </section>
          )}

          {activeTab === "materials" && (
          <section className="materials-panel">
            <div className="module-title">
              <span>求职素材库</span>
              <h2>本地素材管理</h2>
            </div>
            <div className="material-import-row">
              <label>
                素材分类
                <select
                  data-testid="material-category"
                  value={materialCategory}
                  onChange={(event) => setMaterialCategory(event.target.value as MaterialCategory)}
                >
                  {MATERIAL_CATEGORIES.map((category) => (
                    <option key={category} value={category}>
                      {materialCategoryLabels[category]}
                    </option>
                  ))}
                </select>
              </label>
              <button data-testid="material-import" onClick={importMaterial} type="button">
                导入 Markdown/PDF
              </button>
            </div>
            <div className="material-filter-row">
              <label>
                搜索素材
                <input
                  data-testid="material-filter-query"
                  value={materialFilter.query}
                  onChange={(event) =>
                    setMaterialFilter((current) => ({ ...current, query: event.target.value }))
                  }
                  placeholder="按名称或备注搜索"
                />
              </label>
              <label>
                分类筛选
                <select
                  data-testid="material-filter-category"
                  value={materialFilter.category}
                  onChange={(event) =>
                    setMaterialFilter((current) => ({
                      ...current,
                      category: event.target.value as MaterialCategory | ""
                    }))
                  }
                >
                  <option value="">全部素材</option>
                  {MATERIAL_CATEGORIES.map((category) => (
                    <option key={category} value={category}>
                      {materialCategoryLabels[category]}
                    </option>
                  ))}
                </select>
              </label>
            </div>
            <p className="backup-message" data-testid="material-message">{materialMessage}</p>
            {filteredMaterials.length === 0 ? (
              <p className="empty-state">还没有素材。先导入一份 Markdown 问答或 PDF 论文。</p>
            ) : (
              <div className="material-list" data-testid="material-list">
                {filteredMaterials.map((material) => (
                  <article
                    className={selectedMaterialId === material.id ? "material-item selected-row" : "material-item"}
                    data-testid="material-row"
                    key={material.id}
                    onClick={() => selectMaterial(material)}
                  >
                    <div>
                      <strong>{material.displayName}</strong>
                      <span>
                        {materialCategoryLabels[material.category]} · {material.format === "pdf" ? "PDF" : "Markdown"} · {material.parseMode === "archive" ? "仅存档" : "问答素材"}
                      </span>
                      {material.note && <p>{material.note}</p>}
                    </div>
                    <div className="material-actions">
                      <button
                        className="secondary-button"
                        data-testid="material-open"
                        onClick={(event) => {
                          event.stopPropagation();
                          openMaterial(material.id);
                        }}
                        type="button"
                      >
                        预览
                      </button>
                      <button
                        className="secondary-button"
                        data-testid="material-delete"
                        onClick={(event) => {
                          event.stopPropagation();
                          deleteMaterial(material.id);
                        }}
                        type="button"
                      >
                        删除
                      </button>
                    </div>
                  </article>
                ))}
              </div>
            )}
            {selectedMaterial && (
              <form className="material-edit-panel" data-testid="material-edit-form" onSubmit={updateMaterial}>
                <div className="module-title">
                  <span>素材信息</span>
                  <h2>{selectedMaterial.name}</h2>
                </div>
                <label>
                  显示名称
                  <input
                    data-testid="material-display-name"
                    value={materialForm.displayName}
                    onChange={(event) =>
                      setMaterialForm((current) => ({ ...current, displayName: event.target.value }))
                    }
                  />
                </label>
                <label>
                  素材分类
                  <select
                    data-testid="material-edit-category"
                    value={materialForm.category}
                    onChange={(event) =>
                      setMaterialForm((current) => ({
                        ...current,
                        category: event.target.value as MaterialCategory
                      }))
                    }
                  >
                    {MATERIAL_CATEGORIES.map((category) => (
                      <option key={category} value={category}>
                        {materialCategoryLabels[category]}
                      </option>
                    ))}
                  </select>
                </label>
                <label>
                  备注
                  <textarea
                    data-testid="material-note"
                    value={materialForm.note}
                    onChange={(event) =>
                      setMaterialForm((current) => ({ ...current, note: event.target.value }))
                    }
                    placeholder="记录素材用途、亮点或适合回答的问题"
                  />
                </label>
                <button data-testid="material-save" type="submit">保存素材信息</button>
              </form>
            )}
          </section>
          )}

          {activeTab === "ai" && (
          <section className="ai-panel">
            <div className="module-title">
              <span>AI 分析</span>
              <h2>JD 与简历 ATS 匹配</h2>
            </div>
            <div className="ai-grid">
              <label>
                岗位
                <select
                  data-testid="ai-job"
                  value={aiJobId}
                  onChange={(event) => setAiJobId(event.target.value)}
                >
                  <option value="">选择岗位</option>
                  {jobs.map((job) => (
                    <option key={job.id} value={job.id}>
                      {job.company} / {job.title}
                    </option>
                  ))}
                </select>
              </label>
              <label>
                简历
                <select
                  data-testid="ai-resume"
                  value={aiResumeId}
                  onChange={(event) => setAiResumeId(event.target.value)}
                >
                  <option value="">选择 DOCX/PDF 简历</option>
                  {resumes.map((resume) => (
                    <option key={resume.id} value={resume.id}>
                      {resume.versionName} / {resume.format.toUpperCase()}
                    </option>
                  ))}
                </select>
              </label>
            </div>
            <p className="backup-note">接口地址、API Key 和模型名称均从 Job-Pulse/.env 读取，密钥不会进入界面。</p>
            <div className="button-row">
              <button data-testid="ai-run" onClick={runAnalysis} type="button">
                生成分析
              </button>
            </div>
            <p className="backup-message" data-testid="ai-message">{aiMessage}</p>
            {aiReport && (
              <section className="analysis-result" data-testid="ai-result">
                <div className="score-card">
                  <strong>{aiReport.score}</strong>
                  <span>ATS 总分</span>
                </div>
                <div className="score-grid">
                  <span>业务与项目 {aiReport.businessProjectScore}</span>
                  <span>硬性技能栈 {aiReport.skillsScore}</span>
                  <span>工作/实习背景 {aiReport.backgroundScore}</span>
                  <span>学历背景 {aiReport.educationScore}</span>
                  <span>简历解析质量 {aiReport.parsingQualityScore}</span>
                </div>
                <div className="analysis-columns">
                  <section>
                    <h3>缺失技能</h3>
                    <ul>
                      {aiReport.missingSkills.map((item) => (
                        <li key={item}>{item}</li>
                      ))}
                    </ul>
                  </section>
                  <section>
                    <h3>优化建议</h3>
                    <ul>
                      {aiReport.suggestions.map((item) => (
                        <li key={item}>{item}</li>
                      ))}
                    </ul>
                  </section>
                  <section>
                    <h3>面试准备</h3>
                    <ul>
                      {aiReport.interviewQuestions.map((item) => (
                        <li key={item}>{item}</li>
                      ))}
                    </ul>
                  </section>
                </div>
              </section>
            )}
            <section className="ai-history-panel" data-testid="ai-history">
              <div className="module-title">
                <span>本地历史</span>
                <h2>分析报告</h2>
              </div>
              {aiHistory.length === 0 ? (
                <p className="empty-state">还没有保存的 AI 分析报告。</p>
              ) : (
                <div className="ai-history-list">
                  {aiHistory.map((item) => (
                    <article className="ai-history-item" data-testid="ai-history-item" key={item.id}>
                      <div>
                        <strong>{item.company} / {item.jobTitle}</strong>
                        <span>{item.resumeVersionName} · ATS {item.report.score} · {new Date(item.createdAt).toLocaleString("zh-CN")}</span>
                      </div>
                      <button
                        className="secondary-button compact-action"
                        data-testid="ai-history-delete"
                        onClick={() => deleteAiReport(item.id)}
                        type="button"
                      >
                        删除
                      </button>
                    </article>
                  ))}
                </div>
              )}
            </section>
          </section>
          )}

          {activeTab === "jobs" && (
          <section className="job-list" aria-live="polite">
          <div className="list-header">
            <h2>本地岗位记录</h2>
            <span title={appInfo.dbPath}>{appInfo.dbPath || "等待数据库路径"}</span>
          </div>

          {jobs.length === 0 ? (
            <p className="empty-state">还没有岗位记录。新增一条后会在这里出现。</p>
          ) : (
            <div className="job-card-list">
              {jobs.map((job) => (
                <article
                  className={selectedJobId === job.id ? "job-card selected-row" : "job-card"}
                  data-testid="job-row"
                  key={job.id}
                  onClick={() => selectJob(job)}
                >
                  <div className="job-card-main">
                    <div className="job-title-line">
                      <div>
                        <strong>{job.company}</strong>
                        <h3>{job.title}</h3>
                      </div>
                      <select
                        data-testid="job-status"
                        value={job.status}
                        onClick={(event) => event.stopPropagation()}
                        onChange={(event) => updateStatus(job.id, event.target.value as JobStatus)}
                      >
                        {JOB_STATUSES.map((status) => (
                          <option key={status} value={status}>
                            {status}
                          </option>
                        ))}
                      </select>
                    </div>
                    <div className="job-meta">
                      <span>{job.location ?? "地点未填"}</span>
                      <span>{job.type ?? "类型未填"}</span>
                      <span>{job.applicationDate ? `投递 ${job.applicationDate}` : "投递日期未填"}</span>
                    </div>
                    {job.tags.length > 0 && (
                      <div className="row-tags">
                        {job.tags.map((tag) => (
                          <span className="tag-chip compact" key={tag.id}>
                            {tag.name}
                          </span>
                        ))}
                      </div>
                    )}
                    {job.url && <a href={job.url}>{job.url}</a>}
                  </div>
                  <button
                    className="secondary-button compact-action"
                    data-testid="edit-open"
                    onClick={(event) => {
                      event.stopPropagation();
                      selectJob(job);
                    }}
                    type="button"
                  >
                    编辑
                  </button>
                </article>
              ))}
            </div>
          )}
          </section>
          )}

          {activeTab === "jobs" && selectedJob && (
            <form className="edit-panel" data-testid="edit-form" onSubmit={saveJobEdit}>
              <div className="edit-header">
                <h2>岗位详情</h2>
                <button
                  className="link-button"
                  onClick={() => {
                    setSelectedJobId("");
                    setEditForm(emptyForm);
                  }}
                  type="button"
                >
                  关闭
                </button>
              </div>
              <label>
                公司名称
                <input
                  data-testid="edit-company"
                  value={editForm.company}
                  onChange={(event) => updateEditField("company", event.target.value)}
                />
              </label>
              <label>
                岗位名称
                <input
                  data-testid="edit-title"
                  value={editForm.title}
                  onChange={(event) => updateEditField("title", event.target.value)}
                />
              </label>
              <label>
                岗位链接
                <input
                  data-testid="edit-url"
                  value={editForm.url}
                  onChange={(event) => updateEditField("url", event.target.value)}
                />
              </label>
              <label>
                工作地点
                <input
                  data-testid="edit-location"
                  value={editForm.location}
                  onChange={(event) => updateEditField("location", event.target.value)}
                />
              </label>
              <label>
                岗位类型
                <input
                  data-testid="edit-type"
                  value={editForm.type}
                  onChange={(event) => updateEditField("type", event.target.value)}
                />
              </label>
              <fieldset className="tag-checkboxes">
                <legend>绑定标签</legend>
                {tags.length === 0 ? (
                  <p className="empty-state">先在“筛选与标签”中创建标签。</p>
                ) : (
                  tags.map((tag) => (
                    <label className="checkbox-label" key={tag.id}>
                      <input
                        checked={(editForm.tagIds ?? []).includes(tag.id)}
                        data-testid={`edit-tag-${tag.name}`}
                        onChange={() => toggleEditTag(tag.id)}
                        type="checkbox"
                      />
                      {tag.kind === "skill" ? "特长" : "偏好"} / {tag.name}
                    </label>
                  ))
                )}
              </fieldset>
              <label>
                投递日期
                <input
                  data-testid="edit-application-date"
                  type="date"
                  value={editForm.applicationDate}
                  onChange={(event) => updateEditField("applicationDate", event.target.value)}
                />
              </label>
              <label>
                测评日期
                <input
                  data-testid="edit-assessment-time"
                  type="date"
                  value={editForm.assessmentTime}
                  onChange={(event) => updateEditField("assessmentTime", event.target.value)}
                />
              </label>
              <label>
                面试时间
                <input
                  data-testid="edit-interview-time"
                  type="datetime-local"
                  value={editForm.interviewTime}
                  onChange={(event) => updateEditField("interviewTime", event.target.value)}
                />
              </label>
              <label>
                截止时间
                <input
                  data-testid="edit-deadline-time"
                  type="datetime-local"
                  value={editForm.deadlineTime}
                  onChange={(event) => updateEditField("deadlineTime", event.target.value)}
                />
              </label>
              <label>
                反馈内容
                <textarea
                  data-testid="edit-feedback"
                  value={editForm.feedback}
                  onChange={(event) => updateEditField("feedback", event.target.value)}
                />
              </label>
              <label>
                原始 JD
                <textarea
                  data-testid="edit-jd"
                  value={editForm.jdRaw}
                  onChange={(event) => updateEditField("jdRaw", event.target.value)}
                />
              </label>
              <button data-testid="edit-submit" type="submit">保存修改</button>
            </form>
          )}
          </section>
        </section>
      </section>
    </main>
  );
}

createRoot(document.getElementById("root")!).render(<App />);
