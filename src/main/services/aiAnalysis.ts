import type {
  AiAnalysisReport,
  AiConfig,
  JobRecord,
  ResumeVersion
} from "../../shared/types.js";

interface RawAiAnalysis {
  score?: unknown;
  businessProjectScore?: unknown;
  skillsScore?: unknown;
  backgroundScore?: unknown;
  educationScore?: unknown;
  parsingQualityScore?: unknown;
  missingSkills?: unknown;
  suggestions?: unknown;
  jdHighlights?: unknown;
  interviewQuestions?: unknown;
}

interface AnalyzeInput {
  job: JobRecord;
  resume: ResumeVersion;
  resumeSummary: string;
  config: AiConfig;
}

const clampScore = (value: unknown): number => {
  const numericValue = typeof value === "string" ? Number(value) : value;
  const score = typeof numericValue === "number" && Number.isFinite(numericValue) ? numericValue : 0;
  return Math.max(0, Math.min(100, Math.round(score)));
};

const toStringArray = (value: unknown): string[] => {
  if (!Array.isArray(value)) return [];
  return value
    .filter((item): item is string => typeof item === "string")
    .map((item) => item.trim())
    .filter(Boolean);
};

export const parseAiAnalysisResponse = (responseText: string): AiAnalysisReport => {
  let parsed: RawAiAnalysis;
  try {
    parsed = JSON.parse(extractAiJsonObject(responseText)) as RawAiAnalysis;
  } catch {
    throw new Error("AI 返回内容不是合法 JSON");
  }

  const businessProjectScore = clampScore(parsed.businessProjectScore);
  const skillsScore = clampScore(parsed.skillsScore);
  const backgroundScore = clampScore(parsed.backgroundScore);
  const educationScore = clampScore(parsed.educationScore);
  const parsingQualityScore = clampScore(parsed.parsingQualityScore);
  const score = Math.round(
    businessProjectScore * 0.4 +
      skillsScore * 0.25 +
      backgroundScore * 0.2 +
      educationScore * 0.1 +
      parsingQualityScore * 0.05
  );

  const report: AiAnalysisReport = {
    score,
    businessProjectScore,
    skillsScore,
    backgroundScore,
    educationScore,
    parsingQualityScore,
    missingSkills: toStringArray(parsed.missingSkills),
    suggestions: toStringArray(parsed.suggestions),
    jdHighlights: toStringArray(parsed.jdHighlights),
    interviewQuestions: toStringArray(parsed.interviewQuestions),
    generatedAt: new Date().toISOString(),
    provider: "http"
  };

  if (report.suggestions.length === 0) {
    throw new Error("AI 返回内容缺少优化建议");
  }

  return report;
};

export const extractAiJsonObject = (responseText: string): string => {
  const trimmed = responseText.trim();
  const fenced = trimmed.match(/```(?:json)?\s*([\s\S]*?)\s*```/i);
  if (fenced) return fenced[1].trim();

  const start = trimmed.indexOf("{");
  const end = trimmed.lastIndexOf("}");
  if (start >= 0 && end > start) {
    return trimmed.slice(start, end + 1);
  }

  return trimmed;
};

const buildPrompt = (input: AnalyzeInput): string =>
  [
    "请基于岗位 JD 和用户简历正文输出 ATS 分析 JSON。只返回 JSON，不要 Markdown，不要解释。",
    "JSON 字段必须包含：businessProjectScore, skillsScore, backgroundScore, educationScore, parsingQualityScore, missingSkills, suggestions, jdHighlights, interviewQuestions。所有分项分数都是 0-100 整数。",
    "应用会按以下权重计算总分：业务与项目语义匹配 40%，硬性技能栈匹配 25%，工作/实习背景 20%，学历背景 10%，简历解析质量 5%。",
    "业务与项目语义匹配：优先看近期项目与岗位业务域的上下文语义，例如推荐、短视频、AB 实验、大规模数据；不能只做关键词匹配，越新的经历权重越高。",
    "硬性技能栈匹配：JD 必选技术栈权重大于加分栈；项目描述中的技术证据大于技能列表；无项目证据的关键词堆砌应降权。",
    "工作/实习背景：头部公司或独角兽经历可加分；校招场景中实习经历权重更高；频繁跳槽应扣分。",
    "学历背景：校招权重更高，社招可降低；海外院校按 S/A/B 标签评估；强项目可部分抵消学历短板。",
    "简历解析质量：解析乱码、正文缺失应大幅扣分；单栏 PDF 更优。",
    `岗位：${input.job.company} - ${input.job.title}`,
    `JD：${input.job.jdRaw ?? ""}`,
    `简历文件：${input.resume.name}`,
    input.resumeSummary
  ].join("\n\n");

const normalizeEndpoint = (endpoint: string): string => {
  const url = new URL(endpoint);
  const path = url.pathname.replace(/\/+$/, "");
  if (path === "" || path === "/v1") {
    url.pathname = `${path}/chat/completions`;
  }
  return url.toString();
};

const buildRequestBody = (config: AiConfig, prompt: string, endpoint: string): unknown => {
  if (new URL(endpoint).pathname.endsWith("/responses")) {
    return {
      model: config.model?.trim(),
      input: prompt,
      temperature: 0.2
    };
  }

  return {
    model: config.model?.trim(),
    messages: [{ role: "user", content: prompt }],
    temperature: 0.2
  };
};

const readAiContent = (data: unknown): string | null => {
  if (!data || typeof data !== "object") return null;
  const record = data as {
    output_text?: unknown;
    choices?: Array<{ message?: { content?: unknown } }>;
    output?: Array<{ content?: Array<{ text?: unknown; type?: unknown }> }>;
  };

  if (typeof record.output_text === "string") return record.output_text;

  const chatContent = record.choices?.[0]?.message?.content;
  if (typeof chatContent === "string") return chatContent;
  if (Array.isArray(chatContent)) {
    return chatContent
      .map((item) => (typeof item?.text === "string" ? item.text : ""))
      .filter(Boolean)
      .join("\n");
  }

  if (Array.isArray(record.output)) {
    return record.output
      .flatMap((item) => item.content ?? [])
      .map((item) => (typeof item.text === "string" ? item.text : ""))
      .filter(Boolean)
      .join("\n");
  }

  return null;
};

export const requestAiText = async (config: AiConfig, prompt: string): Promise<string> => {
  const endpoint = config.endpoint?.trim();
  const apiKey = config.apiKey?.trim();
  const model = config.model?.trim();
  if (!endpoint || !apiKey || !model) {
    throw new Error("AI 配置不完整");
  }

  const targetEndpoint = normalizeEndpoint(endpoint);
  const response = await fetch(targetEndpoint, {
    method: "POST",
    headers: {
      "content-type": "application/json",
      authorization: `Bearer ${apiKey}`
    },
    body: JSON.stringify(buildRequestBody(config, prompt, targetEndpoint))
  });

  if (!response.ok) {
    const body = await response.text();
    const detail = body.trim().slice(0, 240);
    throw new Error(`AI 接口请求失败：${response.status}${detail ? `，${detail}` : ""}`);
  }

  const data = await response.json() as unknown;
  const content = readAiContent(data);
  if (!content) {
    throw new Error("AI 返回内容为空");
  }
  return content;
};

const runHttpAnalysis = async (input: AnalyzeInput): Promise<AiAnalysisReport> => {
  const content = await requestAiText(input.config, buildPrompt(input));
  return parseAiAnalysisResponse(content);
};

export const runAiAnalysis = async (input: AnalyzeInput): Promise<AiAnalysisReport> => {
  if (!input.job.jdRaw?.trim()) {
    throw new Error("岗位 JD 不能为空");
  }
  if (!["docx", "pdf"].includes(input.resume.format)) {
    throw new Error("请选择 DOCX 或 PDF 简历");
  }
  if (!input.resumeSummary.trim()) {
    throw new Error("简历信息不能为空");
  }

  return runHttpAnalysis(input);
};
