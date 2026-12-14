import { fork } from "node:child_process";
import { MAX_PDF_INPUT_BYTES, MAX_TEXT_BYTES } from "../../shared/attachments";
import { recognizePdfPages } from "./windows-pdf-ocr";

interface ParsedPdf {
  pageText: string[];
  scans: number[];
}

/** Parse untrusted PDF bytes in a bounded process without model credentials. */
function parsePdf(
  workerPath: string,
  bytes: Buffer,
  signal: AbortSignal,
): Promise<ParsedPdf> {
  if (signal.aborted) return Promise.reject(new Error("Task was cancelled"));
  return new Promise((resolve, reject) => {
    const env: NodeJS.ProcessEnv = {};
    for (const key of ["PATH", "Path", "SystemRoot", "WINDIR", "TEMP", "TMP"]) {
      if (process.env[key] !== undefined) env[key] = process.env[key];
    }
    if (process.versions.electron) env.ELECTRON_RUN_AS_NODE = "1";
    const child = fork(workerPath, [], {
      execPath: process.execPath,
      serialization: "advanced",
      execArgv: ["--max-old-space-size=256"],
      env,
      stdio: ["ignore", "ignore", "ignore", "ipc"],
    });
    let result: ParsedPdf | undefined;
    let failure = "PDF parser exited unexpectedly";
    let settled = false;
    const stop = (reason: string): void => {
      failure = reason;
      result = undefined;
      child.kill();
    };
    const abort = (): void => stop("Task was cancelled");
    const timer = setTimeout(() => stop("PDF extraction timed out"), 20000);
    signal.addEventListener("abort", abort, { once: true });
    child.on("error", () => {
      if (child.pid) stop("PDF parser process error");
      else {
        failure = "Could not start PDF parser";
        finish();
      }
    });
    child.on("message", (message: unknown) => {
      if (!message || typeof message !== "object") {
        stop("Invalid PDF parser response");
        return;
      }
      const value = message as Record<string, unknown>;
      if (
        value.ok === true &&
        Array.isArray(value.pageText) &&
        value.pageText.length === value.pages &&
        value.pages <= 100 &&
        value.pageText.every((t) => typeof t === "string") &&
        Array.isArray(value.scans) &&
        value.scans.every(
          (i) => Number.isSafeInteger(i) && i > 0 && i <= Number(value.pages),
        ) &&
        value.scans.length <= value.pages
      )
        result = { pageText: value.pageText, scans: value.scans };
      else
        failure =
          typeof value.error === "string"
            ? value.error.slice(0, 300)
            : "PDF extraction failed";
      if (child.connected) child.disconnect();
    });
    const finish = (): void => {
      if (settled) return;
      settled = true;
      clearTimeout(timer);
      signal.removeEventListener("abort", abort);
      if (signal.aborted) reject(new Error("Task was cancelled"));
      else if (result) resolve(result);
      else reject(new Error(failure));
    };
    child.on("exit", finish);
    if (signal.aborted) abort();
    else
      child.send({ data: bytes }, (error) => {
        if (error) stop("Could not send PDF to parser");
      });
  });
}

export async function extractOnePdf(
  workerPath: string,
  bytes: Buffer,
  signal: AbortSignal,
): Promise<{ pages: number; text: string; warning?: string }> {
  if (bytes.length > MAX_PDF_INPUT_BYTES)
    throw Error("PDF 超过 50 MiB，请拆分后发送。");
  const { pageText, scans } = await parsePdf(workerPath, bytes, signal);
  signal.throwIfAborted();
  const warnings: string[] = [];
  if (scans.length) {
    try {
      const recognized = await recognizePdfPages(bytes, scans, signal);
      for (const page of scans) {
        const text = recognized.get(page);
        if (!text) {
          warnings.push(`第 ${page} 页 OCR 未识别出文字。`);
          continue;
        }
        const existing = pageText[page - 1].trim();
        const includeOriginal =
          existing &&
          !text.replace(/\s/g, "").includes(existing.replace(/\s/g, ""));
        pageText[page - 1] =
          `[第 ${page} 页 · OCR]\n${includeOriginal ? existing + "\n" : ""}${text}`;
      }
    } catch (error) {
      if (signal.aborted || !pageText.some((t) => t.trim())) throw error;
      warnings.push(
        `第 ${scans.join("、")} 页 OCR 不可用，仅保留已有文字层，请勿推断缺失的内容。`,
      );
    }
  }
  const text = pageText.join("\n\n");
  if (Buffer.byteLength(text) > MAX_TEXT_BYTES)
    throw Error("PDF 提取文字超过 256 KiB，请拆分后发送。");
  return {
    pages: pageText.length,
    text,
    ...(warnings.length ? { warning: warnings.join(" ") } : {}),
  };
}
