import { execFile } from "node:child_process";
import { promisify } from "node:util";
import { mkdtemp, readdir, readFile, rm, stat } from "node:fs/promises";
import os from "node:os";
import path from "node:path";

const execFileAsync = promisify(execFile);
const MAX_PDF_BYTES = 20 * 1024 * 1024;
const MAX_XML_BYTES = 15 * 1024 * 1024;
const DEFAULT_TIMEOUT_MS = 120_000;

function xmlText(value = "") {
  return String(value)
    .replace(/&amp;/g, "&")
    .replace(/&lt;/g, "<")
    .replace(/&gt;/g, ">")
    .replace(/&quot;/g, '"')
    .replace(/&apos;/g, "'");
}

function tagValue(xml, tag) {
  const match = xml.match(new RegExp(`<(?:[\\w.-]+:)?${tag}\\b[^>]*>([\\s\\S]*?)<\\/(?:[\\w.-]+:)?${tag}\\s*>`, "i"));
  return match ? xmlText(match[1].replace(/<[^>]+>/g, "").trim()) : null;
}

function summarizeMusicXml(xml) {
  const partBlocks = [...xml.matchAll(/<part\\b[^>]*id=["']([^"']+)["'][^>]*>([\\s\\S]*?)<\\/part>/gi)];
  const partNames = new Map(
    [...xml.matchAll(/<score-part\\b[^>]*id=["']([^"']+)["'][^>]*>([\\s\\S]*?)<\\/score-part>/gi)]
      .map((match) => [match[1], tagValue(match[2], "part-name") || match[1]]),
  );
  const parts = partBlocks.map((match) => ({
    id: match[1],
    name: partNames.get(match[1]) || match[1],
    measures: [...match[2].matchAll(/<measure\\b/g)].length,
    notes: [...match[2].matchAll(/<note\\b/g)].length,
  }));
  const firstMeasure = xml.match(/<measure\\b[^>]*>([\\s\\S]*?)<\\/measure>/i)?.[1] || "";
  const beats = Number(tagValue(firstMeasure, "beats"));
  const beatType = Number(tagValue(firstMeasure, "beat-type"));
  const tempoMatch = xml.match(/<sound\\b[^>]*tempo=["']([0-9.]+)["']/i);
  const directionTempo = xml.match(/<per-minute[^>]*>([0-9.]+)<\\/per-minute>/i);
  return {
    title: tagValue(xml, "work-title") || tagValue(xml, "movement-title"),
    partCount: parts.length,
    measureCount: Math.max(0, ...parts.map((part) => part.measures)),
    noteCount: parts.reduce((sum, part) => sum + part.notes, 0),
    timeSignature: beats > 0 && beatType > 0 ? `${beats}/${beatType}` : null,
    tempoBpm: Number(tempoMatch?.[1] || directionTempo?.[1]) || null,
    parts,
  };
}

async function findMusicXml(directory) {
  const entries = await readdir(directory, { withFileTypes: true });
  for (const entry of entries) {
    if (entry.isFile() && /\\.(musicxml|xml)$/i.test(entry.name)) {
      return path.join(directory, entry.name);
    }
    if (entry.isFile() && /\\.mxl$/i.test(entry.name)) {
      // Compressed MusicXML is intentionally not guessed or parsed here.
      continue;
    }
  }
  return null;
}

export async function recognizePdfScore(buffer, options = {}) {
  if (!Buffer.isBuffer(buffer) || buffer.length === 0) {
    throw Object.assign(new Error("A non-empty PDF buffer is required"), { status: 400 });
  }
  if (buffer.length > MAX_PDF_BYTES) {
    throw Object.assign(new Error("PDF exceeds the 20 MB score-recognition limit"), { status: 413 });
  }

  const binary = String(options.binary || process.env.AUDIVERIS_BIN || "audiveris");
  const timeout = Math.max(10_000, Number(options.timeoutMs || process.env.AUDIVERIS_TIMEOUT_MS || DEFAULT_TIMEOUT_MS));
  const workDir = await mkdtemp(path.join(os.tmpdir(), "murekefu-score-"));
  const inputPath = path.join(workDir, "score.pdf");
  const outputDir = path.join(workDir, "export");
  const { mkdir, writeFile } = await import("node:fs/promises");

  try {
    await mkdir(outputDir);
    await writeFile(inputPath, buffer, { mode: 0o600 });
    try {
      await execFileAsync(binary, ["-batch", "-export", "-output", outputDir, inputPath], {
        timeout,
        maxBuffer: 4 * 1024 * 1024,
        windowsHide: true,
      });
    } catch (error) {
      if (error.code === "ENOENT") {
        throw Object.assign(
          new Error("Score recognition is not configured. Install Audiveris on the API server and set AUDIVERIS_BIN if needed."),
          { status: 503, code: "AUDIVERIS_NOT_INSTALLED" },
        );
      }
      if (error.killed || error.code === "ETIMEDOUT") {
        throw Object.assign(new Error("Score recognition timed out. Try a shorter or lower-resolution PDF."), { status: 504 });
      }
      throw Object.assign(new Error("Audiveris could not recognize this PDF score. Check that it contains readable printed notation."), { status: 422, cause: error });
    }

    const xmlPath = await findMusicXml(outputDir);
    if (!xmlPath) {
      throw Object.assign(new Error("Audiveris did not produce plain MusicXML. Compressed .mxl output is not yet supported by this endpoint."), { status: 422, code: "MUSICXML_NOT_EXPORTED" });
    }
    const fileInfo = await stat(xmlPath);
    if (fileInfo.size > MAX_XML_BYTES) {
      throw Object.assign(new Error("Recognized MusicXML exceeds the 15 MB response limit"), { status: 413 });
    }
    const musicXml = await readFile(xmlPath, "utf8");
    if (!/<(?:[\\w.-]+:)?score-partwise\\b/i.test(musicXml) && !/<(?:[\\w.-]+:)?score-timewise\\b/i.test(musicXml)) {
      throw Object.assign(new Error("Audiveris output was not valid MusicXML"), { status: 422, code: "INVALID_MUSICXML" });
    }
    return { musicXml, summary: summarizeMusicXml(musicXml), engine: "Audiveris" };
  } finally {
    await rm(workDir, { recursive: true, force: true }).catch(() => null);
  }
}
