import { BrowserWindow } from "electron";

export interface RenderedPage {
  finalUrl: string;
  title: string;
  bodyText: string;
}

interface RenderedPageReaderOptions {
  timeoutMs?: number;
}

const compactText = (value: string): string => value.replace(/\s+/g, " ").trim();

const wait = (ms: number): Promise<void> =>
  new Promise((resolve) => setTimeout(resolve, ms));

const readVisiblePage = async (window: BrowserWindow): Promise<RenderedPage> => {
  const page = await window.webContents.executeJavaScript(`
    (() => ({
      finalUrl: window.location.href,
      title: document.title || "",
      bodyText: document.body?.innerText || ""
    }))()
  `, true) as { finalUrl?: unknown; title?: unknown; bodyText?: unknown };

  return {
    finalUrl: typeof page.finalUrl === "string" ? page.finalUrl : "",
    title: typeof page.title === "string" ? page.title : "",
    bodyText: typeof page.bodyText === "string" ? compactText(page.bodyText).slice(0, 16000) : ""
  };
};

export const readRenderedPage = async (
  url: string,
  options: RenderedPageReaderOptions = {}
): Promise<RenderedPage> => {
  const timeoutMs = options.timeoutMs ?? 20000;
  const parserWindow = new BrowserWindow({
    show: false,
    webPreferences: {
      nodeIntegration: false,
      contextIsolation: true,
      sandbox: true,
      partition: `job-pulse-parser-${Date.now()}`
    }
  });

  parserWindow.webContents.setWindowOpenHandler(() => ({ action: "deny" }));

  let timeout: ReturnType<typeof setTimeout> | undefined;
  try {
    const loaded = new Promise<void>((resolve, reject) => {
      const onFinished = (): void => resolve();
      const onFailed = (_event: unknown, errorCode: number, errorDescription: string): void => {
        reject(new Error(`动态页面读取失败 (${errorCode}): ${errorDescription}`));
      };
      parserWindow.webContents.once("did-finish-load", onFinished);
      parserWindow.webContents.once("did-fail-load", onFailed);
      timeout = setTimeout(() => reject(new Error("动态页面读取超时，请稍后重试")), timeoutMs);
    });

    const loadOperation = parserWindow.loadURL(url, {
      extraHeaders: "User-Agent: Job-Pulse local parser\\r\\n"
    });
    await loadOperation;
    await loaded;
    if (timeout) clearTimeout(timeout);
    timeout = undefined;

    const deadline = Date.now() + timeoutMs;
    let page = await readVisiblePage(parserWindow);
    while (page.bodyText.length < 120 && Date.now() < deadline) {
      await wait(250);
      page = await readVisiblePage(parserWindow);
    }
    return page;
  } finally {
    if (timeout) clearTimeout(timeout);
    if (!parserWindow.isDestroyed()) parserWindow.destroy();
  }
};
