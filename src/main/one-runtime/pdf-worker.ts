import { MAX_PDF_INPUT_BYTES, MAX_TEXT_BYTES } from "../../shared/attachments";
import { DOMMatrix, DOMPoint, DOMRect } from "geometry-interfaces";

Object.assign(globalThis, { DOMMatrix, DOMPoint, DOMRect });
process.once("message", (message: unknown) => {
  void (async () => {
    if (
      !message ||
      typeof message !== "object" ||
      !("data" in message) ||
      !(message.data instanceof Uint8Array) ||
      message.data.byteLength > MAX_PDF_INPUT_BYTES
    )
      throw new Error("Invalid PDF request");
    const data = new Uint8Array(message.data);
    if (!Buffer.from(data.subarray(0, 5)).equals(Buffer.from("%PDF-")))
      throw new Error("Invalid or oversized PDF document");
    const { getDocument, VerbosityLevel, OPS } =
      await import("pdfjs-dist/legacy/build/pdf.mjs");
    const { WorkerMessageHandler } =
      await import("pdfjs-dist/legacy/build/pdf.worker.mjs");
    // PDF.js runs in this separately terminated, memory-limited process.
    (globalThis as typeof globalThis & { pdfjsWorker?: unknown }).pdfjsWorker =
      { WorkerMessageHandler };
    const loading = getDocument({
      data,
      useWorkerFetch: false,
      maxImageSize: 32 * 1024 * 1024,
      isEvalSupported: false,
      disableFontFace: true,
      useSystemFonts: false,
      stopAtErrors: true,
      verbosity: VerbosityLevel.ERRORS,
    });
    try {
      const pdf = await loading.promise;
      if (pdf.numPages > 100) throw new Error("PDF exceeds the 100-page limit");
      const pages: string[] = [];
      const scans: number[] = [];
      let size = 0;
      for (let i = 1; i <= pdf.numPages; i++) {
        const page = await pdf.getPage(i);
        const content = await page.getTextContent();
        const text = content.items
          .map((item) => ("str" in item ? item.str : ""))
          .join(" ");
        // A scanner may leave a digital page number or short header above a raster page.
        if (text.replace(/\s/g, "").length < 100) {
          const ops = await page.getOperatorList();
          if (
            (!text.trim() && ops.fnArray.length > 0) ||
            ops.fnArray.some(
              (op) =>
                op === OPS.paintImageXObject ||
                op === OPS.paintInlineImageXObject ||
                op === OPS.paintImageMaskXObject,
            )
          )
            scans.push(i);
        }
        size += Buffer.byteLength(text, "utf8");
        if (size > MAX_TEXT_BYTES)
          throw new Error("Extracted PDF text exceeds the size limit");
        pages.push(text);
        page.cleanup();
      }
      process.send?.({
        ok: true,
        pages: pdf.numPages,
        pageText: pages,
        scans,
      });
    } finally {
      await loading.destroy();
    }
  })().catch((error: unknown) => {
    const message =
      error instanceof Error ? error.message : "PDF extraction failed";
    process.send?.({ ok: false, error: message.slice(0, 300) });
  });
});
process.on("disconnect", () => process.exit(0));
