import { spawn, spawnSync } from "node:child_process";
import fs from "node:fs";
import http from "node:http";
import net from "node:net";
import os from "node:os";
import path from "node:path";

const root = process.cwd();
const artifactsDir = path.join(root, "artifacts", "ui-smoke");
fs.mkdirSync(artifactsDir, { recursive: true });

const createStoredZip = (entries) => {
  const chunks = [];
  const centralChunks = [];
  let offset = 0;

  for (const entry of entries) {
    const name = Buffer.from(entry.name, "utf8");
    const data = Buffer.from(entry.content, "utf8");
    const local = Buffer.alloc(30);
    local.writeUInt32LE(0x04034b50, 0);
    local.writeUInt16LE(20, 4);
    local.writeUInt16LE(0, 8);
    local.writeUInt32LE(0, 14);
    local.writeUInt32LE(data.length, 18);
    local.writeUInt32LE(data.length, 22);
    local.writeUInt16LE(name.length, 26);
    chunks.push(local, name, data);

    const central = Buffer.alloc(46);
    central.writeUInt32LE(0x02014b50, 0);
    central.writeUInt16LE(20, 4);
    central.writeUInt16LE(20, 6);
    central.writeUInt16LE(0, 10);
    central.writeUInt32LE(0, 16);
    central.writeUInt32LE(data.length, 20);
    central.writeUInt32LE(data.length, 24);
    central.writeUInt16LE(name.length, 28);
    central.writeUInt32LE(offset, 42);
    centralChunks.push(central, name);
    offset += local.length + name.length + data.length;
  }

  const centralDirectory = Buffer.concat(centralChunks);
  const eocd = Buffer.alloc(22);
  eocd.writeUInt32LE(0x06054b50, 0);
  eocd.writeUInt16LE(entries.length, 8);
  eocd.writeUInt16LE(entries.length, 10);
  eocd.writeUInt32LE(centralDirectory.length, 12);
  eocd.writeUInt32LE(offset, 16);
  return Buffer.concat([...chunks, centralDirectory, eocd]);
};

const createMinimalDocx = (text) =>
  createStoredZip([
    {
      name: "word/document.xml",
      content: `<?xml version="1.0" encoding="UTF-8"?><w:document xmlns:w="http://schemas.openxmlformats.org/wordprocessingml/2006/main"><w:body><w:p><w:r><w:t>${text}</w:t></w:r></w:p></w:body></w:document>`
    }
  ]);

const bin = (command) => (process.platform === "win32" ? `${command}.cmd` : command);

const run = (command, args, options = {}) => {
  if (process.platform === "win32") {
    const cmd = `${command}.cmd ${args.join(" ")}`.trim();
    return spawn(process.env.ComSpec ?? "cmd.exe", ["/d", "/s", "/c", cmd], {
      shell: false,
      ...options
    });
  }
  return spawn(command, args, { shell: false, ...options });
};

const runAndWait = (command, args) =>
  new Promise((resolve, reject) => {
    const child = run(command, args, { stdio: "inherit" });
    child.on("exit", (code) => {
      if (code === 0) resolve();
      else reject(new Error(`${command} ${args.join(" ")} failed with ${code}`));
    });
  });

const findAvailablePort = (startPort) =>
  new Promise((resolve, reject) => {
    const tryPort = (port) => {
      const server = net.createServer();
      server.once("error", (error) => {
        if (error.code === "EADDRINUSE") tryPort(port + 1);
        else reject(error);
      });
      server.once("listening", () => server.close(() => resolve(port)));
      server.listen(port, "127.0.0.1");
    };
    tryPort(startPort);
  });

const waitForHttp = (url, timeoutMs = 30000) =>
  new Promise((resolve, reject) => {
    const started = Date.now();
    const check = () => {
      const req = http.get(url, (res) => {
        res.resume();
        resolve();
      });
      req.on("error", () => {
        if (Date.now() - started > timeoutMs) reject(new Error(`Timed out waiting for ${url}`));
        else setTimeout(check, 300);
      });
    };
    check();
  });

const getJson = (url) =>
  new Promise((resolve, reject) => {
    http
      .get(url, (res) => {
        let body = "";
        res.setEncoding("utf8");
        res.on("data", (chunk) => {
          body += chunk;
        });
        res.on("end", () => {
          try {
            resolve(JSON.parse(body));
          } catch (error) {
            reject(error);
          }
        });
      })
      .on("error", reject);
  });

class CdpClient {
  constructor(url) {
    this.nextId = 1;
    this.pending = new Map();
    this.socket = new WebSocket(url);
  }

  async open() {
    await new Promise((resolve, reject) => {
      this.socket.addEventListener("open", resolve, { once: true });
      this.socket.addEventListener("error", reject, { once: true });
      this.socket.addEventListener("message", (event) => {
        const message = JSON.parse(event.data);
        if (!message.id) return;
        const pending = this.pending.get(message.id);
        if (!pending) return;
        this.pending.delete(message.id);
        if (message.error) pending.reject(new Error(message.error.message));
        else pending.resolve(message.result);
      });
    });
  }

  send(method, params = {}) {
    const id = this.nextId++;
    this.socket.send(JSON.stringify({ id, method, params }));
    return new Promise((resolve, reject) => {
      this.pending.set(id, { resolve, reject });
    });
  }

  close() {
    this.socket.close();
  }
}

const evaluate = async (client, expression) => {
  const result = await client.send("Runtime.evaluate", {
    expression,
    awaitPromise: true,
    returnByValue: true
  });
  if (result.exceptionDetails) {
    throw new Error(result.exceptionDetails.text ?? "Runtime evaluation failed");
  }
  return result.result.value;
};

const waitForValue = async (client, expression, timeoutMs = 10000) => {
  const started = Date.now();
  while (Date.now() - started < timeoutMs) {
    const value = await evaluate(client, expression);
    if (value) return value;
    await new Promise((resolve) => setTimeout(resolve, 250));
  }
  throw new Error(`Timed out waiting for expression: ${expression}`);
};

const processes = [];
let parserServer;
const killTree = (child) => {
  if (!child.pid) return;
  if (process.platform === "win32") {
    spawnSync("taskkill", ["/pid", String(child.pid), "/t", "/f"], { stdio: "ignore" });
    return;
  }
  child.kill();
};

const cleanup = () => {
  parserServer?.close();
  for (const child of processes.reverse()) {
    if (!child.killed) killTree(child);
  }
  if (process.platform === "win32") {
    const escapedRoot = root.replaceAll("\\", "\\\\");
    spawnSync(
      "powershell.exe",
      [
        "-NoProfile",
        "-Command",
        `$targets=Get-CimInstance Win32_Process | Where-Object { (($_.Name -eq 'electron.exe') -and ($_.CommandLine -like '*${escapedRoot}*')) -or (($_.Name -eq 'node.exe') -and ($_.CommandLine -like '*${escapedRoot}*' -and (($_.CommandLine -like '*scripts/ui-smoke.mjs*') -or ($_.CommandLine -like '*vite.js*') -or ($_.CommandLine -like '*electron\\\\cli.js*')))) }; foreach($p in $targets){ Stop-Process -Id $p.ProcessId -Force -ErrorAction SilentlyContinue }`
      ],
      { stdio: "ignore" }
    );
  }
};

let exitCode = 0;

try {
  await runAndWait("tsc", ["-p", "tsconfig.electron.json"]);

  const vitePort = await findAvailablePort(5173);
  const debugPort = await findAvailablePort(9222);
  const parserPort = await findAvailablePort(9320);
  const devServerUrl = `http://127.0.0.1:${vitePort}`;
  const parserUrl = `http://127.0.0.1:${parserPort}/job`;
  const parserAiEndpoint = `http://127.0.0.1:${parserPort}/v1`;
  const userDataDir = fs.mkdtempSync(path.join(os.tmpdir(), "job-pulse-ui-"));

  parserServer = http.createServer((req, res) => {
    if (req.method === "POST" && req.url === "/v1/chat/completions") {
      req.resume();
      req.on("end", () => {
        res.writeHead(200, { "content-type": "application/json" });
        res.end(JSON.stringify({
          choices: [{
            message: {
              content: JSON.stringify({
                company: "URL解析公司",
                title: "增长前端工程师",
                location: "上海",
                type: "实习",
                jdRaw: "负责招聘官网和数据看板体验优化。熟悉 React、TypeScript 和性能优化。",
                score: 78,
                businessProjectScore: 80,
                skillsScore: 78,
                backgroundScore: 76,
                educationScore: 75,
                parsingQualityScore: 82,
                missingSkills: ["性能指标"],
                suggestions: ["补充项目量化结果"],
                jdHighlights: ["React"],
                interviewQuestions: ["介绍一个前端项目"]
              })
            }
          }]
        }));
      });
      return;
    }
    res.writeHead(200, { "content-type": "text/html; charset=utf-8" });
    res.end(`
      <html>
        <head><title>URL解析公司 - 增长前端工程师</title></head>
        <body>
          <main>
            <h1>增长前端工程师</h1>
            <p>岗位职责：负责招聘官网和数据看板体验优化。</p>
            <p>任职要求：熟悉 React、TypeScript 和性能优化。</p>
          </main>
        </body>
      </html>
    `);
  });
  await new Promise((resolve) => parserServer.listen(parserPort, "127.0.0.1", resolve));

  const vite = run("vite", ["--host", "127.0.0.1"], {
    stdio: "pipe",
    env: { ...process.env, VITE_PORT: String(vitePort) }
  });
  processes.push(vite);
  await waitForHttp(devServerUrl);

  const electron = run("electron", ["."], {
    stdio: "pipe",
    env: {
      ...process.env,
      VITE_DEV_SERVER_URL: devServerUrl,
      JOB_PULSE_USER_DATA_DIR: userDataDir,
      JOB_PULSE_TEST_MODE: "1",
      JOB_PULSE_AI_ENDPOINT: parserAiEndpoint,
      JOB_PULSE_AI_API_KEY: "test-key",
      JOB_PULSE_AI_MODEL: "test-model",
      JOB_PULSE_REMOTE_DEBUGGING_PORT: String(debugPort)
    }
  });
  processes.push(electron);

  await waitForHttp(`http://127.0.0.1:${debugPort}/json/version`);
  const targets = await getJson(`http://127.0.0.1:${debugPort}/json/list`);
  const page = targets.find((target) => target.type === "page");
  if (!page?.webSocketDebuggerUrl) throw new Error("Electron page target not found");

  const client = new CdpClient(page.webSocketDebuggerUrl);
  await client.open();
  await client.send("Runtime.enable");
  await waitForValue(client, "document.readyState === 'complete'");
  await waitForValue(client, "Boolean(window.jobPulse && document.querySelector('.parser-panel'))");

  const company = `UI闭环公司-${Date.now()}`;
  const title = "UI验证岗位";
  const tagName = "Python";
  await evaluate(
    client,
    `
    (() => {
      const setValue = (selector, value) => {
        const element = document.querySelector(selector);
        const descriptor = Object.getOwnPropertyDescriptor(element.constructor.prototype, "value");
        descriptor.set.call(element, value);
        element.dispatchEvent(new Event("input", { bubbles: true }));
      };
      setValue('[data-testid="tag-name"]', ${JSON.stringify(tagName)});
      document.querySelector('[data-testid="tag-submit"]').click();
      return true;
    })()
    `
  );
  await waitForValue(client, `document.body.innerText.includes(${JSON.stringify(`特长 / ${tagName}`)})`);

  await evaluate(client, `document.querySelector('[data-testid="entry-mode-manual"]').click()`);
  await waitForValue(client, "Boolean(document.querySelector('.job-form'))");
  await evaluate(
    client,
    `
    (() => {
      const setValue = (selector, value) => {
        const element = document.querySelector(selector);
        const descriptor = Object.getOwnPropertyDescriptor(element.constructor.prototype, "value");
        descriptor.set.call(element, value);
        element.dispatchEvent(new Event("input", { bubbles: true }));
      };
      setValue('[data-testid="create-company"]', ${JSON.stringify(company)});
      setValue('[data-testid="create-title"]', ${JSON.stringify(title)});
      setValue('[data-testid="create-application-date"]', "2026-08-11");
      document.querySelector('[data-testid="create-submit"]').click();
      return true;
    })()
    `
  );

  await waitForValue(client, `document.body.innerText.includes(${JSON.stringify(company)})`);

  await evaluate(
    client,
    `
    (() => {
      const select = document.querySelector('[data-testid="job-status"]');
      const descriptor = Object.getOwnPropertyDescriptor(HTMLSelectElement.prototype, "value");
      descriptor.set.call(select, "测评");
      select.dispatchEvent(new Event("change", { bubbles: true }));
      return true;
    })()
    `
  );

  await waitForValue(client, `document.querySelector('[data-testid="job-status"]')?.value === "测评"`);
  const updatedCompany = `${company}-已编辑`;
  const updatedTitle = "UI验证岗位-已编辑";
  const updatedLocation = "深圳";
  const updatedType = "社招";
  const updatedJd = "UI 烟测写入的编辑后 JD";
  const updatedApplicationDate = "2026-08-15";
  const updatedAssessmentTime = "2026-08-16";
  const updatedInterviewTime = "2026-08-17T15:30";
  const updatedDeadlineTime = "2026-08-25T18:00";
  const updatedFeedback = "UI 烟测写入的反馈内容";

  await evaluate(client, `document.querySelector('[data-testid="edit-open"]').click()`);
  await waitForValue(client, `Boolean(document.querySelector('[data-testid="edit-form"]'))`);

  await evaluate(
    client,
    `
    (() => {
      const setValue = (selector, value) => {
        const element = document.querySelector(selector);
        const descriptor = Object.getOwnPropertyDescriptor(element.constructor.prototype, "value");
        descriptor.set.call(element, value);
        element.dispatchEvent(new Event("input", { bubbles: true }));
      };
      setValue('[data-testid="edit-company"]', ${JSON.stringify(updatedCompany)});
      setValue('[data-testid="edit-title"]', ${JSON.stringify(updatedTitle)});
      setValue('[data-testid="edit-location"]', ${JSON.stringify(updatedLocation)});
      setValue('[data-testid="edit-type"]', ${JSON.stringify(updatedType)});
      setValue('[data-testid="edit-application-date"]', ${JSON.stringify(updatedApplicationDate)});
      setValue('[data-testid="edit-assessment-time"]', ${JSON.stringify(updatedAssessmentTime)});
      setValue('[data-testid="edit-interview-time"]', ${JSON.stringify(updatedInterviewTime)});
      setValue('[data-testid="edit-deadline-time"]', ${JSON.stringify(updatedDeadlineTime)});
      setValue('[data-testid="edit-feedback"]', ${JSON.stringify(updatedFeedback)});
      setValue('[data-testid="edit-jd"]', ${JSON.stringify(updatedJd)});
      document.querySelector('[data-testid="edit-tag-Python"]').click();
      document.querySelector('[data-testid="edit-submit"]').click();
      return true;
    })()
    `
  );

  await waitForValue(client, `document.body.innerText.includes(${JSON.stringify(updatedCompany)})`);
  await waitForValue(client, `document.body.innerText.includes(${JSON.stringify(updatedTitle)})`);

  const finalState = await evaluate(client, "window.jobPulse.listJobs()");
  const created = finalState.find(
    (job) =>
      job.company === updatedCompany &&
      job.status === "测评" &&
      job.tags.some((tag) => tag.name === tagName)
  );
  if (!created) throw new Error("Created job was not persisted with updated status");
  if (
    created.title !== updatedTitle ||
    created.location !== updatedLocation ||
    created.type !== updatedType ||
    created.applicationDate !== updatedApplicationDate ||
    created.assessmentTime !== updatedAssessmentTime ||
    created.interviewTime !== updatedInterviewTime ||
    created.deadlineTime !== updatedDeadlineTime ||
    created.feedback !== updatedFeedback
  ) {
    throw new Error("Edited job fields were not persisted");
  }

  const tagId = created.tags.find((tag) => tag.name === tagName)?.id;
  if (!tagId) throw new Error("Created tag was not bound to the job");

  await evaluate(
    client,
    `
    (() => {
      const setValue = (selector, value) => {
        const element = document.querySelector(selector);
        const descriptor = Object.getOwnPropertyDescriptor(element.constructor.prototype, "value");
        descriptor.set.call(element, value);
        element.dispatchEvent(new Event("input", { bubbles: true }));
        element.dispatchEvent(new Event("change", { bubbles: true }));
      };
      setValue('[data-testid="filter-query"]', ${JSON.stringify(updatedCompany)});
      setValue('[data-testid="filter-status"]', "测评");
      setValue('[data-testid="filter-tag"]', ${JSON.stringify(tagId)});
      document.querySelector('[data-testid="filter-submit"]').click();
      return true;
    })()
    `
  );
  await waitForValue(client, `document.querySelectorAll('[data-testid="job-row"]').length === 1`);
  await waitForValue(client, `document.body.innerText.includes(${JSON.stringify(updatedCompany)})`);

  await evaluate(client, `document.querySelector('[data-testid="tab-jobs"]').click()`);
  await evaluate(client, `document.querySelector('[data-testid="entry-mode-parser"]').click()`);
  await waitForValue(client, `Boolean(document.querySelector(".parser-panel"))`);
  await evaluate(
    client,
    `
    (() => {
      const setValue = (selector, value) => {
        const element = document.querySelector(selector);
        const descriptor = Object.getOwnPropertyDescriptor(element.constructor.prototype, "value");
        descriptor.set.call(element, value);
        element.dispatchEvent(new Event("input", { bubbles: true }));
      };
      setValue('[data-testid="parse-url"]', ${JSON.stringify(parserUrl)});
      document.querySelector('[data-testid="parse-submit"]').click();
      return true;
    })()
    `
  );
  await waitForValue(client, `document.querySelector('[data-testid="parse-result"]')?.innerText.includes("可保存")`);
  await waitForValue(client, `document.querySelector('[data-testid="parse-progress"]')?.innerText.includes("岗位草稿已生成")`);
  await waitForValue(client, `document.querySelector('[data-testid="draft-company"]')?.value === "URL解析公司"`);
  await waitForValue(client, `document.querySelector('[data-testid="draft-title"]')?.value === "增长前端工程师"`);
  await waitForValue(client, `document.querySelector('[data-testid="draft-location"]')?.value === "上海"`);
  await waitForValue(client, `document.querySelector('[data-testid="draft-type"]')?.value === "实习"`);
  await waitForValue(client, `document.querySelector('[data-testid="draft-jd"]')?.value.includes("React")`);
  const parserResultText = await evaluate(client, `document.querySelector('[data-testid="parse-result"]').innerText`);
  const parserScreenshot = await client.send("Page.captureScreenshot", {
    format: "png",
    fromSurface: true
  });
  const parserScreenshotPath = path.join(artifactsDir, "ui-smoke-parser.png");
  fs.writeFileSync(parserScreenshotPath, Buffer.from(parserScreenshot.data, "base64"));
  await evaluate(client, `document.querySelector('[data-testid="draft-save"]').click()`);
  await waitForValue(client, `document.querySelector('[data-testid="tab-jobs"]').classList.contains("active")`);
  await waitForValue(client, `document.body.innerText.includes("增长前端工程师")`);

  const backupPath = path.join(artifactsDir, "ui-smoke-backup.json");
  const backupExport = await evaluate(
    client,
    `window.jobPulse.exportBackupToPath(${JSON.stringify(backupPath)})`
  );
  if (backupExport.jobCount !== 2 || backupExport.tagCount !== 1) {
    throw new Error("Backup export did not include the expected jobs and tags");
  }

  await evaluate(
    client,
    `window.jobPulse.createJob({ company: "导入前临时数据", title: "应被替换" })`
  );
  const backupImport = await evaluate(
    client,
    `window.jobPulse.importBackupFromPath(${JSON.stringify(backupPath)})`
  );
  if (backupImport.jobCount !== 2 || backupImport.tagCount !== 1) {
    throw new Error("Backup import did not restore the expected jobs and tags");
  }
  const restoredState = await evaluate(client, "window.jobPulse.listJobs()");
  if (
    restoredState.length !== 2 ||
    !restoredState.some((job) => job.company === updatedCompany && job.tags[0]?.name === tagName) ||
    !restoredState.some((job) => job.company === "URL解析公司" && job.title === "增长前端工程师")
  ) {
    throw new Error("Backup import did not replace local records correctly");
  }

  await evaluate(client, `document.querySelector('[data-testid="tab-reminders"]').click()`);
  await waitForValue(client, `Boolean(document.querySelector(".reminders-panel"))`);
  await waitForValue(client, `document.querySelectorAll('[data-testid="reminder-item"]').length >= 3`);
  await waitForValue(client, `document.body.innerText.includes(${JSON.stringify(updatedCompany)})`);
  const remindersText = await evaluate(client, `document.querySelector('[data-testid="reminder-list"]').innerText`);
  const remindersScreenshot = await client.send("Page.captureScreenshot", {
    format: "png",
    fromSurface: true
  });
  const remindersScreenshotPath = path.join(artifactsDir, "ui-smoke-reminders.png");
  fs.writeFileSync(remindersScreenshotPath, Buffer.from(remindersScreenshot.data, "base64"));

  await evaluate(client, `document.querySelector('[data-testid="tab-stats"]').click()`);
  await waitForValue(client, `Boolean(document.querySelector(".stats-panel"))`);
  await waitForValue(client, `document.querySelector('[data-testid="stats-summary"]')?.innerText.includes("2")`);
  await waitForValue(client, `document.querySelector('[data-testid="stats-months"]')?.innerText.includes("2026-08")`);
  await waitForValue(client, `document.querySelector('[data-testid="stats-types"]')?.innerText.includes(${JSON.stringify(updatedType)})`);
  const statsText = await evaluate(client, `document.querySelector(".stats-panel").innerText`);
  const statsScreenshot = await client.send("Page.captureScreenshot", {
    format: "png",
    fromSurface: true
  });
  const statsScreenshotPath = path.join(artifactsDir, "ui-smoke-stats.png");
  fs.writeFileSync(statsScreenshotPath, Buffer.from(statsScreenshot.data, "base64"));

  const materialPath = path.join(artifactsDir, "ui-smoke-material.md");
  fs.writeFileSync(materialPath, "# UI 烟测素材\n\n- 项目复盘\n", "utf8");
  const materialImport = await evaluate(
    client,
    `window.jobPulse.importMaterialFromPath({ category: "project", filePath: ${JSON.stringify(materialPath)} })`
  );
  if (
    materialImport.canceled ||
    materialImport.material?.category !== "project" ||
    materialImport.material?.format !== "markdown" ||
    materialImport.material?.parseMode !== "qa"
  ) {
    throw new Error("Material import did not return the expected metadata");
  }
  await client.send("Page.reload");
  await waitForValue(client, "document.readyState === 'complete'");
  await waitForValue(client, "Boolean(window.jobPulse && document.querySelector('.parser-panel'))");
  await evaluate(client, `document.querySelector('[data-testid="tab-materials"]').click()`);
  await waitForValue(client, `Boolean(document.querySelector(".materials-panel"))`);
  await evaluate(client, "window.jobPulse.listMaterials().then((materials) => window.__uiSmokeMaterials = materials)");
  await waitForValue(client, "window.__uiSmokeMaterials?.length === 1");
  await waitForValue(client, `document.body.innerText.includes("ui-smoke-material")`);
  const materialDisplayName = "UI烟测项目素材";
  const materialNote = "适合回答项目复盘问题";
  await evaluate(client, `document.querySelector('[data-testid="material-row"]').click()`);
  await waitForValue(client, `Boolean(document.querySelector('[data-testid="material-edit-form"]'))`);
  await evaluate(
    client,
    `
    (() => {
      const setValue = (selector, value) => {
        const element = document.querySelector(selector);
        const descriptor = Object.getOwnPropertyDescriptor(element.constructor.prototype, "value");
        descriptor.set.call(element, value);
        element.dispatchEvent(new Event("input", { bubbles: true }));
        element.dispatchEvent(new Event("change", { bubbles: true }));
      };
      setValue('[data-testid="material-display-name"]', ${JSON.stringify(materialDisplayName)});
      setValue('[data-testid="material-edit-category"]', "interview");
      setValue('[data-testid="material-note"]', ${JSON.stringify(materialNote)});
      document.querySelector('[data-testid="material-save"]').click();
      return true;
    })()
    `
  );
  await waitForValue(client, `document.body.innerText.includes(${JSON.stringify(materialDisplayName)})`);
  await evaluate(
    client,
    `
    (() => {
      const setValue = (selector, value) => {
        const element = document.querySelector(selector);
        const descriptor = Object.getOwnPropertyDescriptor(element.constructor.prototype, "value");
        descriptor.set.call(element, value);
        element.dispatchEvent(new Event("input", { bubbles: true }));
        element.dispatchEvent(new Event("change", { bubbles: true }));
      };
      setValue('[data-testid="material-filter-query"]', "项目素材");
      setValue('[data-testid="material-filter-category"]', "interview");
      return true;
    })()
    `
  );
  await waitForValue(client, `document.querySelectorAll('[data-testid="material-row"]').length === 1`);
  const materialManagementText = await evaluate(client, `document.querySelector(".materials-panel").innerText`);

  await evaluate(client, `document.querySelector(".materials-panel").scrollIntoView({ block: "start" })`);
  await new Promise((resolve) => setTimeout(resolve, 300));
  const materialsScreenshot = await client.send("Page.captureScreenshot", {
    format: "png",
    fromSurface: true
  });
  const materialsScreenshotPath = path.join(artifactsDir, "ui-smoke-materials.png");
  fs.writeFileSync(materialsScreenshotPath, Buffer.from(materialsScreenshot.data, "base64"));

  await evaluate(client, `document.querySelector('[data-testid="tab-ai"]').click()`);
  await waitForValue(client, `Boolean(document.querySelector(".ai-panel"))`);
  const resumePath = path.join(artifactsDir, "ui-smoke-resume.docx");
  const resumePdfPath = path.join(artifactsDir, "ui-smoke-resume-ai.pdf");
  fs.writeFileSync(
    resumePath,
    createMinimalDocx("UI 烟测简历正文 React TypeScript 性能优化 项目经历")
  );
  fs.writeFileSync(
    resumePdfPath,
    "%PDF-1.4\n1 0 obj\n<< /Length 43 >>\nstream\nBT (UI smoke resume PDF content) Tj ET\nendstream\nendobj\n%%EOF",
    "utf8"
  );
  const resumeImport = await evaluate(
    client,
    `window.jobPulse.importResumeFromPath({ filePath: ${JSON.stringify(resumePath)} })`
  );
  const secondResumeImport = await evaluate(
    client,
    `window.jobPulse.importResumeFromPath({ filePath: ${JSON.stringify(resumePdfPath)} })`
  );
  if (
    resumeImport.canceled ||
    resumeImport.resume?.name !== "ui-smoke-resume.docx" ||
    resumeImport.resume?.format !== "docx" ||
    secondResumeImport.canceled ||
    secondResumeImport.resume?.format !== "pdf"
  ) {
    throw new Error("Resume import did not return the expected metadata");
  }
  await evaluate(client, "window.jobPulse.listResumes().then((resumes) => window.__uiSmokeResumes = resumes)");
  await waitForValue(client, "window.__uiSmokeResumes?.length === 2");
  await client.send("Page.reload");
  await waitForValue(client, "document.readyState === 'complete'");
  await waitForValue(client, "Boolean(window.jobPulse && document.querySelector('.parser-panel'))");
  await evaluate(client, `document.querySelector('[data-testid="tab-resumes"]').click()`);
  await waitForValue(client, `Boolean(document.querySelector(".resumes-panel"))`);
  await waitForValue(client, `document.querySelectorAll('[data-testid="resume-row"]').length === 2`);
  await evaluate(
    client,
    `
    (() => {
      const rows = [...document.querySelectorAll('[data-testid="resume-row"]')];
      const row = rows.find((item) => item.innerText.includes("ui-smoke-resume.docx"));
      row.click();
      return true;
    })()
    `
  );
  await waitForValue(client, `Boolean(document.querySelector('[data-testid="resume-edit-form"]'))`);
  const resumeVersionName = "UI烟测前端版";
  const resumeTargetRole = "前端开发实习生";
  const resumeNote = "突出 React 和 TypeScript 项目";
  await evaluate(
    client,
    `
    (() => {
      const setValue = (selector, value) => {
        const element = document.querySelector(selector);
        const descriptor = Object.getOwnPropertyDescriptor(element.constructor.prototype, "value");
        descriptor.set.call(element, value);
        element.dispatchEvent(new Event("input", { bubbles: true }));
      };
      setValue('[data-testid="resume-version-name"]', ${JSON.stringify(resumeVersionName)});
      setValue('[data-testid="resume-target-role"]', ${JSON.stringify(resumeTargetRole)});
      setValue('[data-testid="resume-note"]', ${JSON.stringify(resumeNote)});
      document.querySelector('[data-testid="resume-save"]').click();
      return true;
    })()
    `
  );
  await waitForValue(client, `document.body.innerText.includes(${JSON.stringify(resumeVersionName)})`);
  const resumeExportDir = path.join(artifactsDir, `resume-export-${Date.now()}`);
  fs.mkdirSync(resumeExportDir, { recursive: true });
  const resumeExport = await evaluate(
    client,
    `window.jobPulse.exportResumeToDirectory(${JSON.stringify(resumeImport.resume.id)}, ${JSON.stringify(resumeExportDir)})`
  );
  if (
    resumeExport.canceled ||
    path.basename(resumeExport.path ?? "") !== `${resumeVersionName}.docx` ||
    !fs.existsSync(resumeExport.path)
  ) {
    throw new Error("Resume export did not use the edited version name");
  }
  const resumeManagementText = await evaluate(client, `document.querySelector(".resumes-panel").innerText`);
  const resumeScreenshot = await client.send("Page.captureScreenshot", {
    format: "png",
    fromSurface: true
  });
  const resumeScreenshotPath = path.join(artifactsDir, "ui-smoke-resumes.png");
  fs.writeFileSync(resumeScreenshotPath, Buffer.from(resumeScreenshot.data, "base64"));
  await evaluate(client, `document.querySelector('[data-testid="tab-ai"]').click()`);
  await waitForValue(client, `Boolean(document.querySelector(".ai-panel"))`);
  await waitForValue(
    client,
    `Boolean(document.querySelector('[data-testid="ai-job"] option[value]:not([value=""])') && document.querySelector('[data-testid="ai-resume"] option[value]:not([value=""])'))`
  );
  await evaluate(
    client,
    `
    (() => {
      const setValue = (selector, value) => {
        const element = document.querySelector(selector);
        const descriptor = Object.getOwnPropertyDescriptor(element.constructor.prototype, "value");
        descriptor.set.call(element, value);
        element.dispatchEvent(new Event("input", { bubbles: true }));
        element.dispatchEvent(new Event("change", { bubbles: true }));
      };
      const jobValue = document.querySelector('[data-testid="ai-job"] option[value]:not([value=""])').value;
      const resumeValue = document.querySelector('[data-testid="ai-resume"] option[value]:not([value=""])').value;
      setValue('[data-testid="ai-job"]', jobValue);
      setValue('[data-testid="ai-resume"]', resumeValue);
      document.querySelector('[data-testid="ai-run"]').click();
      return true;
    })()
    `
  );
  await waitForValue(client, `document.querySelector('[data-testid="ai-result"]')?.innerText.includes("ATS 总分")`);
  await waitForValue(client, `document.querySelector('[data-testid="ai-message"]')?.innerText.includes("ATS 78 分")`);
  await waitForValue(client, `document.querySelector('[data-testid="ai-history"]')?.innerText.includes("ATS 78")`);
  await waitForValue(client, `document.querySelectorAll('[data-testid="ai-history-item"]').length >= 1`);
  const aiResultText = await evaluate(client, `document.querySelector('[data-testid="ai-result"]').innerText`);
  const aiHistoryText = await evaluate(client, `document.querySelector('[data-testid="ai-history"]').innerText`);
  const aiReportsBeforeBackup = await evaluate(client, "window.jobPulse.listAiReports()");

  const enhancedBackupPath = path.join(artifactsDir, "ui-smoke-enhanced-backup.json");
  const enhancedBackupExport = await evaluate(
    client,
    `window.jobPulse.exportBackupToPath(${JSON.stringify(enhancedBackupPath)})`
  );
  if (
    enhancedBackupExport.jobCount !== 2 ||
    enhancedBackupExport.tagCount !== 1 ||
    enhancedBackupExport.materialCount !== 1 ||
    enhancedBackupExport.resumeCount !== 2 ||
    enhancedBackupExport.aiReportCount !== 1
  ) {
    throw new Error("Enhanced backup export did not include all module metadata");
  }
  await evaluate(
    client,
    `Promise.all([
      window.jobPulse.deleteMaterial(${JSON.stringify(materialImport.material.id)}),
      window.jobPulse.deleteResume(${JSON.stringify(secondResumeImport.resume.id)}),
      window.jobPulse.deleteAiReport(${JSON.stringify(aiReportsBeforeBackup[0].id)})
    ])`
  );
  const enhancedBackupImport = await evaluate(
    client,
    `window.jobPulse.importBackupFromPath(${JSON.stringify(enhancedBackupPath)})`
  );
  if (
    enhancedBackupImport.jobCount !== 2 ||
    enhancedBackupImport.tagCount !== 1 ||
    enhancedBackupImport.materialCount !== 1 ||
    enhancedBackupImport.resumeCount !== 2 ||
    enhancedBackupImport.aiReportCount !== 1
  ) {
    throw new Error("Enhanced backup import did not restore all module metadata");
  }
  const restoredEnhancedState = await evaluate(
    client,
    `Promise.all([
      window.jobPulse.listMaterials(),
      window.jobPulse.listResumes(),
      window.jobPulse.listAiReports()
    ])`
  );
  if (
    restoredEnhancedState[0].length !== 1 ||
    restoredEnhancedState[1].length !== 2 ||
    restoredEnhancedState[2].length !== 1
  ) {
    throw new Error("Enhanced backup import did not restore materials, resumes, and AI reports");
  }

  await evaluate(client, `document.querySelector(".ai-panel").scrollIntoView({ block: "start" })`);
  await new Promise((resolve) => setTimeout(resolve, 300));
  const aiScreenshot = await client.send("Page.captureScreenshot", {
    format: "png",
    fromSurface: true
  });
  const aiScreenshotPath = path.join(artifactsDir, "ui-smoke-ai.png");
  fs.writeFileSync(aiScreenshotPath, Buffer.from(aiScreenshot.data, "base64"));

  await evaluate(client, `document.querySelector('[data-testid="tab-jobs"]').click()`);
  await waitForValue(client, `Boolean(document.querySelector(".job-list"))`);
  await evaluate(client, `document.querySelector(".job-list").scrollIntoView({ block: "start" })`);
  await new Promise((resolve) => setTimeout(resolve, 300));
  const screenshot = await client.send("Page.captureScreenshot", { format: "png", fromSurface: true });
  const screenshotPath = path.join(artifactsDir, "ui-smoke.png");
  fs.writeFileSync(screenshotPath, Buffer.from(screenshot.data, "base64"));

  const resultPath = path.join(artifactsDir, "ui-smoke-result.json");
  fs.writeFileSync(
    resultPath,
    JSON.stringify(
      {
        passed: true,
        before: { company, title },
        after: {
          company: updatedCompany,
          title: updatedTitle,
          location: updatedLocation,
          type: updatedType,
          applicationDate: updatedApplicationDate,
          assessmentTime: updatedAssessmentTime,
          interviewTime: updatedInterviewTime,
          deadlineTime: updatedDeadlineTime,
          feedback: updatedFeedback,
          tags: [tagName]
        },
        status: created.status,
        backup: {
          path: backupPath,
          exportedJobs: backupExport.jobCount,
          exportedTags: backupExport.tagCount,
          importedJobs: backupImport.jobCount,
          importedTags: backupImport.tagCount,
          enhancedPath: enhancedBackupPath,
          enhancedExportedMaterials: enhancedBackupExport.materialCount,
          enhancedExportedResumes: enhancedBackupExport.resumeCount,
          enhancedExportedAiReports: enhancedBackupExport.aiReportCount,
          enhancedImportedMaterials: enhancedBackupImport.materialCount,
          enhancedImportedResumes: enhancedBackupImport.resumeCount,
          enhancedImportedAiReports: enhancedBackupImport.aiReportCount
        },
        material: {
          name: materialImport.material.name,
          displayName: materialDisplayName,
          category: materialImport.material.category,
          updatedCategory: "interview",
          format: materialImport.material.format,
          parseMode: materialImport.material.parseMode,
          note: materialNote,
          storedPath: materialImport.material.storedPath,
          managementText: materialManagementText
        },
        resume: {
          name: resumeImport.resume.name,
          versionName: resumeVersionName,
          targetRole: resumeTargetRole,
          note: resumeNote,
          format: resumeImport.resume.format,
          storedPath: resumeImport.resume.storedPath,
          exportPath: resumeExport.path,
          managementText: resumeManagementText,
          screenshotPath: resumeScreenshotPath,
          secondResumeFormat: secondResumeImport.resume.format
        },
        ai: {
          resultText: aiResultText,
          historyText: aiHistoryText
        },
        parser: {
          url: parserUrl,
          resultText: parserResultText,
          screenshotPath: parserScreenshotPath
        },
        reminders: {
          resultText: remindersText,
          screenshotPath: remindersScreenshotPath
        },
        stats: {
          resultText: statsText,
          screenshotPath: statsScreenshotPath
        },
        dbPath: path.join(userDataDir, "job-pulse.sqlite"),
        screenshotPath,
        materialsScreenshotPath,
        remindersScreenshotPath,
        statsScreenshotPath,
        resumeScreenshotPath,
        aiScreenshotPath
      },
      null,
      2
    )
  );

  client.close();
  console.log(`UI smoke passed: ${company} -> ${updatedCompany} -> ${created.status}`);
  console.log(`Screenshot: ${screenshotPath}`);
  console.log(`Result: ${resultPath}`);
} catch (error) {
  exitCode = 1;
  console.error(error);
} finally {
  cleanup();
  process.exit(exitCode);
}
