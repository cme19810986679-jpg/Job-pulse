import fs from "node:fs";
import path from "node:path";
import zlib from "node:zlib";
import type { ResumeVersion } from "../../shared/types.js";

const MAX_RESUME_TEXT_LENGTH = 30000;

const decodeXmlEntities = (text: string): string =>
  text
    .replaceAll("&amp;", "&")
    .replaceAll("&lt;", "<")
    .replaceAll("&gt;", ">")
    .replaceAll("&quot;", '"')
    .replaceAll("&apos;", "'");

const normalizeWhitespace = (text: string): string =>
  text
    .replace(/\r/g, "\n")
    .replace(/[ \t]+\n/g, "\n")
    .replace(/\n{3,}/g, "\n\n")
    .replace(/[ \t]{2,}/g, " ")
    .trim()
    .slice(0, MAX_RESUME_TEXT_LENGTH);

const xmlToText = (xml: string): string => {
  const withBreaks = xml
    .replace(/<w:tab\/>/g, "\t")
    .replace(/<\/w:p>/g, "\n")
    .replace(/<\/w:tr>/g, "\n");
  return normalizeWhitespace(decodeXmlEntities(withBreaks.replace(/<[^>]+>/g, "")));
};

const readZipEntries = (buffer: Buffer): Map<string, Buffer> => {
  const entries = new Map<string, Buffer>();
  const minEndOfCentralDirectorySize = 22;
  let eocdOffset = -1;

  for (let offset = buffer.length - minEndOfCentralDirectorySize; offset >= 0; offset -= 1) {
    if (buffer.readUInt32LE(offset) === 0x06054b50) {
      eocdOffset = offset;
      break;
    }
  }

  if (eocdOffset < 0) {
    throw new Error("DOCX 文件结构不正确");
  }

  const centralDirectorySize = buffer.readUInt32LE(eocdOffset + 12);
  const centralDirectoryOffset = buffer.readUInt32LE(eocdOffset + 16);
  const centralDirectoryEnd = centralDirectoryOffset + centralDirectorySize;
  let offset = centralDirectoryOffset;

  while (offset < centralDirectoryEnd) {
    if (buffer.readUInt32LE(offset) !== 0x02014b50) break;

    const method = buffer.readUInt16LE(offset + 10);
    const compressedSize = buffer.readUInt32LE(offset + 20);
    const fileNameLength = buffer.readUInt16LE(offset + 28);
    const extraLength = buffer.readUInt16LE(offset + 30);
    const commentLength = buffer.readUInt16LE(offset + 32);
    const localHeaderOffset = buffer.readUInt32LE(offset + 42);
    const fileName = buffer
      .subarray(offset + 46, offset + 46 + fileNameLength)
      .toString("utf8");

    const localNameLength = buffer.readUInt16LE(localHeaderOffset + 26);
    const localExtraLength = buffer.readUInt16LE(localHeaderOffset + 28);
    const dataStart = localHeaderOffset + 30 + localNameLength + localExtraLength;
    const compressedData = buffer.subarray(dataStart, dataStart + compressedSize);

    if (method === 0) {
      entries.set(fileName, compressedData);
    } else if (method === 8) {
      entries.set(fileName, zlib.inflateRawSync(compressedData));
    }

    offset += 46 + fileNameLength + extraLength + commentLength;
  }

  return entries;
};

const extractDocxText = (filePath: string): string => {
  const entries = readZipEntries(fs.readFileSync(filePath));
  const documentXml = entries.get("word/document.xml");
  if (!documentXml) {
    throw new Error("DOCX 正文不存在");
  }

  const relatedXml = [
    documentXml,
    ...[...entries.entries()]
      .filter(([name]) => /^word\/(header|footer)\d*\.xml$/.test(name))
      .map(([, data]) => data)
  ];

  return normalizeWhitespace(relatedXml.map((data) => xmlToText(data.toString("utf8"))).join("\n"));
};

const decodePdfString = (value: string): string =>
  value
    .replace(/\\([nrtbf()\\])/g, (_match, escaped: string) => {
      const map: Record<string, string> = {
        n: "\n",
        r: "\r",
        t: "\t",
        b: "\b",
        f: "\f",
        "(": "(",
        ")": ")",
        "\\": "\\"
      };
      return map[escaped] ?? escaped;
    })
    .replace(/\\([0-7]{1,3})/g, (_match, octal: string) =>
      String.fromCharCode(Number.parseInt(octal, 8))
    );

const decodePdfHex = (value: string): string => {
  const normalized = value.replace(/\s/g, "");
  const bytes: number[] = [];
  for (let index = 0; index + 1 < normalized.length; index += 2) {
    bytes.push(Number.parseInt(normalized.slice(index, index + 2), 16));
  }
  return Buffer.from(bytes).toString("utf8").replace(/\0/g, "");
};

const extractTextFromPdfContent = (content: string): string => {
  const parts: string[] = [];
  const literalTextPattern = /\((?:\\.|[^\\)])*\)\s*Tj/g;
  const arrayTextPattern = /\[((?:\s*(?:\((?:\\.|[^\\)])*\)|<[\da-fA-F\s]+>|-?\d+(?:\.\d+)?))+)\]\s*TJ/g;

  for (const match of content.matchAll(literalTextPattern)) {
    parts.push(decodePdfString(match[0].replace(/\)\s*Tj$/, "").slice(1)));
  }

  for (const match of content.matchAll(arrayTextPattern)) {
    const segment = match[1];
    const arrayParts: string[] = [];
    for (const textMatch of segment.matchAll(/\((?:\\.|[^\\)])*\)|<[\da-fA-F\s]+>/g)) {
      const value = textMatch[0];
      arrayParts.push(
        value.startsWith("<")
          ? decodePdfHex(value.slice(1, -1))
          : decodePdfString(value.slice(1, -1))
      );
    }
    parts.push(arrayParts.join(""));
  }

  return parts.join("\n");
};

const extractPdfText = (filePath: string): string => {
  const buffer = fs.readFileSync(filePath);
  const raw = buffer.toString("latin1");
  const parts: string[] = [];
  const streamPattern = /<<(.*?)>>\s*stream\r?\n?([\s\S]*?)\r?\n?endstream/g;

  for (const match of raw.matchAll(streamPattern)) {
    const dictionary = match[1];
    const streamBody = match[2];
    let streamBuffer = Buffer.from(streamBody, "latin1");
    if (/\/FlateDecode/.test(dictionary)) {
      try {
        streamBuffer = zlib.inflateSync(streamBuffer);
      } catch {
        continue;
      }
    }
    parts.push(extractTextFromPdfContent(streamBuffer.toString("latin1")));
  }

  if (parts.length === 0) {
    parts.push(extractTextFromPdfContent(raw));
  }

  return normalizeWhitespace(parts.join("\n"));
};

export const extractResumeText = (resume: ResumeVersion): string => {
  if (!fs.existsSync(resume.storedPath)) {
    throw new Error("简历归档文件不存在");
  }

  const extension = path.extname(resume.storedPath).toLowerCase();
  const text =
    resume.format === "docx" || extension === ".docx"
      ? extractDocxText(resume.storedPath)
      : extractPdfText(resume.storedPath);

  if (!text.trim()) {
    throw new Error("未能从简历中读取到正文，请确认文件不是扫描件或图片版 PDF");
  }

  return text;
};

export const buildResumeAnalysisText = (resume: ResumeVersion): string => {
  const stat = fs.statSync(resume.storedPath);
  const text = extractResumeText(resume);
  return [
    `name=${resume.name}`,
    `versionName=${resume.versionName}`,
    `targetRole=${resume.targetRole ?? ""}`,
    `format=${resume.format.toUpperCase()}`,
    `sizeBytes=${stat.size}`,
    "正文：",
    text
  ].join("\n");
};
