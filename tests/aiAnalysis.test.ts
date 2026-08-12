import fs from "node:fs";
import http from "node:http";
import os from "node:os";
import path from "node:path";
import { afterEach, describe, expect, it } from "vitest";
import { JobDatabase } from "../src/main/db/jobDatabase.js";
import { parseAiAnalysisResponse, runAiAnalysis } from "../src/main/services/aiAnalysis.js";
import { buildResumeAnalysisText } from "../src/main/services/resumeText.js";

const tempDirs: string[] = [];

const createTempDb = async () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "job-pulse-ai-"));
  tempDirs.push(dir);
  const db = new JobDatabase(path.join(dir, "test.sqlite"));
  await db.init();
  return { db, dir };
};

const createStoredZip = (entries: Array<{ name: string; content: string }>): Buffer => {
  const chunks: Buffer[] = [];
  const centralChunks: Buffer[] = [];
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

const createMinimalDocx = (text: string): Buffer =>
  createStoredZip([
    {
      name: "word/document.xml",
      content: `<?xml version="1.0" encoding="UTF-8"?><w:document xmlns:w="http://schemas.openxmlformats.org/wordprocessingml/2006/main"><w:body><w:p><w:r><w:t>${text}</w:t></w:r></w:p></w:body></w:document>`
    }
  ]);

afterEach(() => {
  for (const dir of tempDirs.splice(0)) {
    fs.rmSync(dir, { recursive: true, force: true });
  }
});

describe("AI analysis", () => {
  it("parses an API response into a stable report", () => {
    const report = parseAiAnalysisResponse(
      JSON.stringify({
        score: 87.4,
        businessProjectScore: 90,
        skillsScore: 82,
        backgroundScore: 86,
        educationScore: 91,
        parsingQualityScore: 88,
        missingSkills: ["Kubernetes", "metrics"],
        suggestions: ["Add deployment experience", "Quantify project impact"],
        jdHighlights: ["cloud native", "backend service"],
        interviewQuestions: ["Explain one stability improvement project"]
      })
    );

    expect(report).toMatchObject({
      score: 87,
      businessProjectScore: 90,
      skillsScore: 82,
      backgroundScore: 86,
      educationScore: 91,
      parsingQualityScore: 88,
      missingSkills: ["Kubernetes", "metrics"],
      suggestions: ["Add deployment experience", "Quantify project impact"],
      provider: "http"
    });
    expect(report.generatedAt).toBeTruthy();
  });

  it("rejects invalid AI responses", () => {
    expect(() => parseAiAnalysisResponse("not-json")).toThrow(
      "AI 返回内容不是合法 JSON"
    );
    expect(() =>
      parseAiAnalysisResponse(JSON.stringify({ score: 80, suggestions: [] }))
    ).toThrow("AI 返回内容缺少优化建议");
  });

  it("parses fenced API JSON and numeric string scores", () => {
    const report = parseAiAnalysisResponse(
      '```json\n{"score":"86","businessProjectScore":"80","skillsScore":90,"backgroundScore":82,"educationScore":88,"parsingQualityScore":93,"missingSkills":["Docker"],"suggestions":["补充项目指标"],"jdHighlights":["React"],"interviewQuestions":["介绍项目"]}\n```'
    );

    expect(report).toMatchObject({
      score: 84,
      businessProjectScore: 80,
      provider: "http",
      suggestions: ["补充项目指标"]
    });
  });

  it("extracts DOCX and PDF resume text for ATS analysis", async () => {
    const { db, dir } = await createTempDb();
    const docxPath = path.join(dir, "resume.docx");
    const pdfPath = path.join(dir, "resume.pdf");
    fs.writeFileSync(docxPath, createMinimalDocx("React TypeScript 性能优化 项目经历"));
    fs.writeFileSync(
      pdfPath,
      "%PDF-1.4\n1 0 obj\n<< /Length 45 >>\nstream\nBT (Machine Learning Production Project) Tj ET\nendstream\nendobj\n%%EOF",
      "utf8"
    );

    const docx = db.importResume({ filePath: docxPath }, path.join(dir, "resumes"));
    const pdf = db.importResume({ filePath: pdfPath }, path.join(dir, "resumes"));

    expect(buildResumeAnalysisText(docx)).toContain("React TypeScript");
    expect(buildResumeAnalysisText(pdf)).toContain("Machine Learning");

    db.close();
  });

  it("runs HTTP ATS analysis through a compatible API response", async () => {
    const { db, dir } = await createTempDb();
    const resumePath = path.join(dir, "resume.docx");
    fs.writeFileSync(resumePath, createMinimalDocx("React TypeScript 项目正文"));
    const resume = db.importResume({ filePath: resumePath }, path.join(dir, "resumes"));
    const job = db.createJob({
      company: "HTTP AI Company",
      title: "Frontend Engineer",
      jdRaw: "Requires React and TypeScript"
    });

    const server = http.createServer((request, response) => {
      if (request.url !== "/v1/chat/completions") {
        response.writeHead(404);
        response.end("not found");
        return;
      }

      response.setHeader("content-type", "application/json");
      response.end(
        JSON.stringify({
          choices: [
            {
              message: {
                content:
                  '```json\n{"score":92,"businessProjectScore":91,"skillsScore":90,"backgroundScore":93,"educationScore":94,"parsingQualityScore":88,"missingSkills":["测试覆盖"],"suggestions":["补充可量化成果"],"jdHighlights":["React"],"interviewQuestions":["介绍一个前端项目"]}\n```'
              }
            }
          ]
        })
      );
    });

    await new Promise<void>((resolve) => server.listen(0, "127.0.0.1", resolve));
    const address = server.address();
    if (!address || typeof address === "string") {
      throw new Error("测试 API 服务启动失败");
    }

    try {
      const report = await runAiAnalysis({
        job,
        resume,
        resumeSummary: buildResumeAnalysisText(resume),
        config: {
          mode: "http",
          endpoint: `http://127.0.0.1:${address.port}/v1`,
          apiKey: "test-key",
          model: "test-model"
        }
      });

      expect(report).toMatchObject({
        score: 91,
        businessProjectScore: 91,
        provider: "http",
        suggestions: ["补充可量化成果"]
      });
    } finally {
      await new Promise<void>((resolve) => server.close(() => resolve()));
      db.close();
    }
  });

  it("does not change job records when the AI interface fails", async () => {
    const { db, dir } = await createTempDb();
    const resumePath = path.join(dir, "resume.pdf");
    fs.writeFileSync(resumePath, "%PDF-1.4\n% resume\n", "utf8");
    const resume = db.importResume({ filePath: resumePath }, path.join(dir, "resumes"));
    const job = db.createJob({
      company: "Failure Isolation Company",
      title: "Algorithm Engineer",
      jdRaw: "Requires machine learning and production project experience"
    });
    const before = db.listJobs()[0];

    await expect(
      runAiAnalysis({
        job,
        resume,
        resumeSummary: `name=${resume.name}\nformat=${resume.format}`,
        config: {
          mode: "http",
          endpoint: "http://127.0.0.1:9/v1/chat/completions",
          apiKey: "test-key",
          model: "test-model"
        }
      })
    ).rejects.toThrow();

    expect(db.listJobs()[0]).toMatchObject({
      id: before.id,
      company: before.company,
      title: before.title,
      status: before.status,
      jdRaw: before.jdRaw
    });
    db.close();
  });
});
