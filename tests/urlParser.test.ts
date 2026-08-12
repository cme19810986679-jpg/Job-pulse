import http from "node:http";
import { afterEach, describe, expect, it } from "vitest";
import { parseJobUrl } from "../src/main/services/urlParser.js";
import { validateParseUrlInput } from "../src/shared/validators.js";

const servers: http.Server[] = [];

const startServer = (html: string) =>
  new Promise<string>((resolve) => {
    const server = http.createServer((_req, res) => {
      res.writeHead(200, { "content-type": "text/html; charset=utf-8" });
      res.end(html);
    });
    server.listen(0, "127.0.0.1", () => {
      servers.push(server);
      const address = server.address();
      if (typeof address === "object" && address) {
        resolve(`http://127.0.0.1:${address.port}/job`);
      }
    });
  });

const startAiServer = (content: string) =>
  new Promise<string>((resolve) => {
    const server = http.createServer((req, res) => {
      if (req.method !== "POST" || req.url !== "/v1/chat/completions") {
        res.writeHead(404);
        res.end();
        return;
      }
      req.resume();
      req.on("end", () => {
        res.writeHead(200, { "content-type": "application/json" });
        res.end(JSON.stringify({ choices: [{ message: { content } }] }));
      });
    });
    server.listen(0, "127.0.0.1", () => {
      servers.push(server);
      const address = server.address();
      if (typeof address === "object" && address) {
        resolve(`http://127.0.0.1:${address.port}/v1`);
      }
    });
  });

afterEach(async () => {
  await Promise.all(
    servers.splice(0).map(
      (server) =>
        new Promise<void>((resolve) => {
          server.close(() => resolve());
        })
    )
  );
});

describe("URL parser", () => {
  it("parses a public job page into an editable draft", async () => {
    const endpoint = await startAiServer(JSON.stringify({
      company: "解析公司",
      title: "前端工程师",
      location: "上海",
      type: "实习",
      jdRaw: "负责 React 和 TypeScript 前端开发。熟悉性能优化和工程化。"
    }));
    const url = await startServer(`
      <html>
        <head><title>解析公司 - 前端工程师</title></head>
        <body>
          <main>
            <h1>前端工程师</h1>
            <p>岗位职责：负责 React 和 TypeScript 前端开发。</p>
            <p>任职要求：熟悉性能优化和工程化。</p>
          </main>
        </body>
      </html>
    `);

    const progress: string[] = [];
    const result = await parseJobUrl(url, {
      mode: "http",
      endpoint,
      apiKey: "test-key",
      model: "test-model"
    }, (item) => progress.push(item.stage));

    expect(result.status).toBe("READY");
    expect(result.draft).toMatchObject({
      company: "解析公司",
      title: "前端工程师",
      location: "上海",
      type: "实习",
      url
    });
    expect(result.draft.jdRaw).toContain("React");
    expect(progress).toEqual(["fetching", "checking", "extracting", "extracting", "completed"]);
  });

  it("fails with a clear timeout when the public page does not respond", async () => {
    const server = http.createServer((_req, _res) => undefined);
    servers.push(server);
    await new Promise<void>((resolve) => server.listen(0, "127.0.0.1", resolve));
    const address = server.address();
    if (!address || typeof address === "string") throw new Error("timeout server failed");

    await expect(
      parseJobUrl(`http://127.0.0.1:${address.port}/job`, {
        mode: "http",
        endpoint: "http://127.0.0.1:9/v1",
        apiKey: "test-key",
        model: "test-model"
      }, () => undefined, { pageTimeoutMs: 20 })
    ).rejects.toThrow("岗位页面读取超时");
  }, 25000);

  it("marks login or captcha pages as requiring user action", async () => {
    const url = await startServer(`
      <html>
        <head><title>登录验证</title></head>
        <body>请登录后扫码完成安全验证和验证码。</body>
      </html>
    `);

    const result = await parseJobUrl(url, {
      mode: "http",
      endpoint: "http://127.0.0.1:9/v1",
      apiKey: "test-key",
      model: "test-model"
    });

    expect(result.status).toBe("NEEDS_USER_ACTION");
    expect(result.message).toContain("人工处理");
  });

  it("uses rendered page text when the initial HTML is only an app shell", async () => {
    const endpoint = await startAiServer(JSON.stringify({
      company: "OPPO",
      title: "产品运营",
      location: "东莞",
      type: "校招",
      jdRaw: "负责产品运营项目，协同业务团队推进招聘岗位相关工作。"
    }));
    const url = await startServer('<html><head><title>OPPO Careers</title></head><body><div id="app"></div><script src="/app.js"></script></body></html>');
    const result = await parseJobUrl(url, {
      mode: "http",
      endpoint,
      apiKey: "test-key",
      model: "test-model"
    }, () => undefined, {
      renderPage: async () => ({
        finalUrl: url,
        title: "OPPO 产品运营",
        bodyText: "产品运营 岗位职责 负责产品运营项目，协同业务团队推进招聘岗位相关工作。"
      })
    });

    expect(result.status).toBe("READY");
    expect(result.draft).toMatchObject({ company: "OPPO", title: "产品运营", location: "东莞" });
  });

  it("validates URL input", () => {
    expect(validateParseUrlInput({ url: "" })).toEqual(["岗位链接不能为空"]);
    expect(validateParseUrlInput({ url: "mailto:test@example.com" })).toEqual([
      "岗位链接必须是 http 或 https"
    ]);
    expect(validateParseUrlInput({ url: "https://example.com/job" })).toEqual([]);
  });
});
