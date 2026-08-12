import { extractAiJsonObject, requestAiText } from "./aiAnalysis.js";
import type { AiConfig, JobDraft, ParseProgress, ParseUrlResult } from "../../shared/types.js";

type ProgressReporter = (progress: ParseProgress) => void;

export interface RenderedPage {
  finalUrl: string;
  title: string;
  bodyText: string;
}

type RenderPage = (url: string, options?: { timeoutMs?: number }) => Promise<RenderedPage>;

const withTimeout = async <T>(
  operation: Promise<T>,
  timeoutMs: number,
  message: string,
  onTimeout?: () => void
): Promise<T> => {
  let timer: ReturnType<typeof setTimeout> | undefined;
  try {
    return await Promise.race([
      operation,
      new Promise<T>((_resolve, reject) => {
        timer = setTimeout(() => {
          onTimeout?.();
          reject(new Error(message));
        }, timeoutMs);
      })
    ]);
  } finally {
    if (timer) clearTimeout(timer);
  }
};

const userActionPatterns = [
  "验证码",
  "扫码",
  "登录",
  "登陆",
  "二维码",
  "安全验证",
  "captcha",
  "sign in",
  "login"
];

const decodeHtml = (value: string): string =>
  value
    .replaceAll("&nbsp;", " ")
    .replaceAll("&amp;", "&")
    .replaceAll("&lt;", "<")
    .replaceAll("&gt;", ">")
    .replaceAll("&quot;", "\"")
    .replaceAll("&#39;", "'");

const compactText = (value: string): string =>
  decodeHtml(value).replace(/\s+/g, " ").trim();

const extractTitle = (html: string): string => {
  const title = html.match(/<title[^>]*>([\s\S]*?)<\/title>/i)?.[1] ?? "";
  return compactText(title);
};

const extractBodyText = (html: string): string => {
  const body = html.match(/<body[^>]*>([\s\S]*?)<\/body>/i)?.[1] ?? html;
  const text = body
    .replace(/<script[\s\S]*?<\/script>/gi, " ")
    .replace(/<style[\s\S]*?<\/style>/gi, " ")
    .replace(/<[^>]+>/g, " ");
  return compactText(text).slice(0, 16000);
};

const draftFromTitle = (url: string, title: string): JobDraft => {
  const parts = title
    .split(/\s[-|｜_]\s/)
    .map((part) => part.trim())
    .filter(Boolean);
  const company = parts.length >= 2 ? parts[0] : "";
  const jobTitle = parts.length >= 2 ? parts.slice(1).join(" - ") : title;

  return {
    company,
    title: jobTitle,
    url
  };
};

interface RawJobParseResponse {
  company?: unknown;
  title?: unknown;
  location?: unknown;
  type?: unknown;
  jdRaw?: unknown;
}

const optionalText = (value: unknown): string | undefined =>
  typeof value === "string" && value.trim() ? value.trim() : undefined;

const parseJobExtractionResponse = (responseText: string, fallback: JobDraft): JobDraft => {
  let parsed: RawJobParseResponse;
  try {
    parsed = JSON.parse(extractAiJsonObject(responseText)) as RawJobParseResponse;
  } catch {
    throw new Error("岗位解析接口返回的内容不是合法 JSON");
  }

  const title = optionalText(parsed.title) ?? fallback.title;
  const jdRaw = optionalText(parsed.jdRaw);
  if (!title) throw new Error("岗位解析接口未返回岗位名称");
  if (!jdRaw) throw new Error("岗位解析接口未返回 JD");

  return {
    company: optionalText(parsed.company) ?? fallback.company,
    title,
    url: fallback.url,
    location: optionalText(parsed.location),
    type: optionalText(parsed.type),
    jdRaw
  };
};

const buildExtractionPrompt = (url: string, title: string, bodyText: string): string =>
  [
    "请从以下公开招聘页面内容中提取岗位信息。只返回 JSON，不要 Markdown，不要解释。",
    "JSON 必须包含：company, title, location, type, jdRaw。",
    "title 是岗位名称；location 是工作地点；type 是岗位类型；jdRaw 只能包含岗位职责、任职要求、任职资格等 JD 内容，不能包含导航、页脚、登录提示或无关宣传。未知字段使用空字符串。",
    `页面地址：${url}`,
    `页面标题：${title}`,
    `页面正文：${bodyText}`
  ].join("\n\n");

export const parseJobUrl = async (
  urlText: string,
  config: AiConfig,
  reportProgress: ProgressReporter = () => undefined,
  options: { pageTimeoutMs?: number; aiTimeoutMs?: number; renderPage?: RenderPage } = {}
): Promise<ParseUrlResult> => {
  reportProgress({ stage: "fetching", message: "正在读取岗位页面…" });
  const pageController = new AbortController();
  let finalUrl = urlText;
  let title = "";
  let bodyText = "";
  try {
    const response = await withTimeout(fetch(urlText, {
      redirect: "follow",
      headers: { "user-agent": "Job-Pulse local parser" },
      signal: pageController.signal
    }), options.pageTimeoutMs ?? 20000, "岗位页面读取超时，请检查网络或页面地址", () => pageController.abort());
    finalUrl = response.url || urlText;
    if (response.ok) {
      const html = await response.text();
      title = extractTitle(html);
      bodyText = extractBodyText(html);
    }
  } catch (error) {
    // Dynamic browser reading below can still succeed when Node fetch cannot.
    if (!options.renderPage) throw error;
  }

  const hasUsefulBody = bodyText.length >= 120;
  if (!hasUsefulBody && options.renderPage) {
    reportProgress({ stage: "fetching", message: "页面由浏览器动态加载，正在读取可见岗位内容…" });
    const rendered = await options.renderPage(urlText, { timeoutMs: options.pageTimeoutMs ?? 20000 });
    finalUrl = rendered.finalUrl || finalUrl;
    title = rendered.title || title;
    bodyText = rendered.bodyText || bodyText;
  }

  if (!bodyText && !title) {
    return {
      status: "FAILED",
      draft: { company: "", title: "", url: finalUrl, jdRaw: "" },
      message: "岗位页面没有返回可读取内容，请检查链接或稍后重试",
      evidence: { finalUrl }
    };
  }
  const bodySample = bodyText.slice(0, 1200);
  const combined = `${title}\n${bodyText}`.toLowerCase();
  const fallbackDraft = draftFromTitle(finalUrl, title);
  reportProgress({ stage: "checking", message: "正在检查页面是否需要登录或验证…" });

  if (userActionPatterns.some((pattern) => combined.includes(pattern.toLowerCase()))) {
    return {
      status: "NEEDS_USER_ACTION",
      draft: fallbackDraft,
      message: "页面可能需要登录或验证，请人工处理后手动补齐草稿",
      evidence: { finalUrl, title, bodySample }
    };
  }

  if (config.mode !== "http") {
    throw new Error("岗位解析需要配置 HTTP API");
  }

  reportProgress({ stage: "extracting", message: "正在调用 AI 提取岗位名称、地点和 JD…" });
  const responseText = await withTimeout(
    requestAiText(config, buildExtractionPrompt(finalUrl, title, bodyText)),
    options.aiTimeoutMs ?? 30000,
    "AI 接口响应超时，请检查网络或 .env 配置"
  );
  reportProgress({ stage: "extracting", message: "正在整理可编辑岗位草稿…" });
  const draft = parseJobExtractionResponse(responseText, fallbackDraft);
  reportProgress({ stage: "completed", message: "岗位草稿已生成，请确认后保存" });
  return {
    status: "READY",
    draft,
    message: "AI 已提取可编辑岗位草稿",
    evidence: { finalUrl, title, bodySample }
  };
};
