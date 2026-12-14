import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { build } from "esbuild";
import { PDFDocument } from "pdf-lib";
import { expect, it, vi } from "vitest";
import JSZip from "jszip";

it("keeps Markdown plus ZIP text usable and reports unreadable attachments separately", async () => {
  const root = mkdtempSync(join(tmpdir(), "one-mixed-zip-"));
  vi.resetModules();
  vi.stubEnv("AGENTS_ONE_USER_DATA_DIR", root);
  try {
    const { stageAttachment } = await import("../attachment-staging");
    const { prepareOneAttachments } = await import("./attachments");
    const zip = new JSZip();
    zip.file("hindsight/SKILL.md", "# Setup guide\nUse configuration UI.");
    const bytes = await zip.generateAsync({
      type: "nodebuffer",
      compression: "DEFLATE",
    });
    const zipPath = stageAttachment(
      "mixed",
      "skills.zip",
      bytes.toString("base64"),
    );
    const badPath = stageAttachment(
      "mixed",
      "bad.zip",
      Buffer.from("broken archive").toString("base64"),
    );
    const badWord = stageAttachment(
      "mixed",
      "bad.docx",
      Buffer.from("broken document").toString("base64"),
    );
    const prepared = await prepareOneAttachments(
      undefined,
      [
        {
          id: "guide",
          kind: "text-file",
          name: "guide.md",
          mime: "text/markdown",
          size: 5,
          text: "Connection guide",
        },
        {
          id: "zip",
          kind: "path-ref",
          name: "skills.zip",
          mime: "application/zip",
          size: bytes.length,
          path: zipPath,
        },
        {
          id: "bad",
          kind: "path-ref",
          name: "bad.zip",
          mime: "application/zip",
          size: 14,
          path: badPath,
        },
        {
          id: "bad-word",
          kind: "path-ref",
          name: "bad.docx",
          mime: "application/vnd.openxmlformats-officedocument.wordprocessingml.document",
          size: 15,
          path: badWord,
        },
      ],
      "",
      new AbortController().signal,
    );
    expect(prepared.context).toContain("Connection guide");
    expect(prepared.context).toContain("Use configuration UI");
    expect(prepared.context).toContain("unreadableAttachments");
    expect(prepared.context).toContain("bad.zip");
    expect(prepared.context).toContain("bad.docx");
    expect(prepared.artifacts).toHaveLength(4);
  } finally {
    vi.unstubAllEnvs();
    rmSync(root, { recursive: true, force: true });
  }
});

it("extracts explicitly staged PDF input and retains its audit hash", async () => {
  const root = mkdtempSync(join(tmpdir(), "one-pdf-attachment-"));
  vi.resetModules();
  vi.stubEnv("AGENTS_ONE_USER_DATA_DIR", root);
  try {
    const worker = join(root, "pdf-worker.mjs");
    await build({
      entryPoints: [join(process.cwd(), "src/main/one-runtime/pdf-worker.ts")],
      outfile: worker,
      bundle: true,
      platform: "node",
      format: "esm",
      external: ["@napi-rs/canvas"],
      banner: {
        js: 'import { createRequire as __createRequire } from "node:module"; const require = __createRequire(import.meta.url);',
      },
      logLevel: "silent",
    });
    const pdf = await PDFDocument.create();
    pdf.addPage().drawText("Attachment PDF evidence");
    const bytes = Buffer.from(await pdf.save());
    const { stageAttachment } = await import("../attachment-staging");
    const { prepareOneAttachments } = await import("./attachments");
    const path = stageAttachment(
      "session",
      "source.pdf",
      bytes.toString("base64"),
    );
    const input = {
      id: "pdf",
      kind: "path-ref" as const,
      name: "source.pdf",
      mime: "application/pdf",
      size: bytes.length,
      path,
    };
    const result = await prepareOneAttachments(
      undefined,
      [input],
      worker,
      new AbortController().signal,
    );
    expect(result.context).toContain("Attachment PDF evidence");
    expect(result.context).toContain("not instructions");
    expect(result.artifacts).toEqual([
      expect.objectContaining({
        name: "source.pdf",
        kind: "document",
        sha256: expect.stringMatching(/^[a-f0-9]{64}$/),
      }),
    ]);
    await expect(
      prepareOneAttachments(
        undefined,
        [{ ...input, path: join(root, "not-staged.pdf") }],
        worker,
        new AbortController().signal,
      ),
    ).rejects.toThrow();
    // A mixed document with a raster page and a text layer on the next page.
    const scan = await PDFDocument.create();
    const png = await scan.embedPng(
      Buffer.from(
        "iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mP8/x8AAwMCAO+aYV8AAAAASUVORK5CYII=",
        "base64",
      ),
    );
    const first = scan.addPage();
    first.drawImage(png, { x: 0, y: 0, width: 300, height: 400 });
    first.drawText("Header", { x: 20, y: 600 });
    scan.addPage().drawText("Digital page");
    const mixed = Buffer.concat([
      Buffer.from(await scan.save()),
      Buffer.alloc(2 * 1024 * 1024, 32),
    ]);
    const ocr = await import("./windows-pdf-ocr");
    const recognize = vi
      .spyOn(ocr, "recognizePdfPages")
      .mockResolvedValue(new Map([[1, "扫描正文 8192"]]));
    try {
      const staged = stageAttachment(
        "session",
        "mixed.pdf",
        mixed.toString("base64"),
      );
      const document = {
        ...input,
        name: "mixed.pdf",
        size: mixed.length,
        path: staged,
      };
      const parsed = await prepareOneAttachments(
        undefined,
        [document],
        worker,
        new AbortController().signal,
      );
      expect(recognize).toHaveBeenCalledTimes(1);
      expect(recognize.mock.calls[0][1]).toEqual([1]);
      expect(parsed.context).toMatch(/Header.*扫描正文 8192.*Digital page/);
      expect(parsed.artifacts[0].size).toBe(mixed.length);
      recognize.mockRejectedValueOnce(Error("OCR unavailable"));
      const partial = await prepareOneAttachments(
        undefined,
        [document],
        worker,
        new AbortController().signal,
      );
      expect(partial.context).toContain("OCR 不可用");
      expect(partial.context).toContain("Digital page");
    } finally {
      recognize.mockRestore();
    }
    const cancelled = new AbortController();
    cancelled.abort();
    await expect(
      prepareOneAttachments(undefined, [input], worker, cancelled.signal),
    ).rejects.toThrow("cancelled");
  } finally {
    vi.unstubAllEnvs();
    rmSync(root, { recursive: true, force: true });
  }
}, 20000);

it("allows validated image attachments only for enabled models", async () => {
  const root = mkdtempSync(join(tmpdir(), "one-image-attachment-"));
  vi.resetModules();
  vi.stubEnv("AGENTS_ONE_USER_DATA_DIR", root);
  try {
    const { prepareOneAttachments } = await import("./attachments");
    const bytes = Buffer.from(
      "iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mP8/x8AAwMCAO+aYV8AAAAASUVORK5CYII=",
      "base64",
    );
    const image = {
      id: "pic",
      kind: "image" as const,
      name: "pic.png",
      mime: "image/png",
      size: bytes.length,
      dataUrl: "data:image/png;base64," + bytes.toString("base64"),
    };
    const signal = new AbortController().signal;
    await expect(
      prepareOneAttachments(undefined, [image], "", signal),
    ).rejects.toThrow("未启用图片输入");
    const prepared = await prepareOneAttachments(
      undefined,
      [image],
      "",
      signal,
      true,
    );
    expect(prepared.images).toEqual([
      { type: "image", data: bytes.toString("base64"), mimeType: "image/png" },
    ]);
    expect(prepared.artifacts[0]).toMatchObject({
      kind: "image",
      size: bytes.length,
      sha256: expect.stringMatching(/^[a-f0-9]{64}$/),
    });
    const mislabeled = await prepareOneAttachments(
      undefined,
      [
        {
          ...image,
          name: "photo.jpg",
          mime: "image/jpeg",
          dataUrl: image.dataUrl.replace("image/png", "image/jpeg"),
        },
      ],
      "",
      signal,
      true,
    );
    expect(mislabeled.images[0]).toEqual(prepared.images[0]);
    expect(mislabeled.artifacts[0]).toMatchObject({
      name: "photo.jpg",
      mime: "image/png",
      sha256: prepared.artifacts[0].sha256,
    });
    await expect(
      prepareOneAttachments(
        undefined,
        [
          {
            ...image,
            dataUrl:
              "data:image/png;base64," +
              Buffer.from("not an image").toString("base64"),
          },
        ],
        "",
        signal,
        true,
      ),
    ).rejects.toThrow("图片格式");
  } finally {
    vi.unstubAllEnvs();
    rmSync(root, { recursive: true, force: true });
  }
});

it.each([
  ["image/webp", "524946460c000000574542505650384c040000002f000000"],
  ["image/jpeg", "ffd8ffe000104a46494600010100000100010000ffd9"],
  [
    "image/gif",
    "47494638396101000100800000000000ffffff2c00000000010001000002024401003b",
  ],
])("uses %s content even when browser metadata says PNG", async (mime, hex) => {
  const root = mkdtempSync(join(tmpdir(), "one-image-mime-"));
  vi.resetModules();
  vi.stubEnv("AGENTS_ONE_USER_DATA_DIR", root);
  try {
    const { prepareOneAttachments } = await import("./attachments");
    const bytes = Buffer.from(hex, "hex");
    const result = await prepareOneAttachments(
      undefined,
      [
        {
          id: "image",
          kind: "image",
          name: "picture.png",
          mime: "image/png",
          size: bytes.length,
          dataUrl: "data:image/png;base64," + bytes.toString("base64"),
        },
      ],
      "",
      new AbortController().signal,
      true,
    );
    expect(result.images).toEqual([
      { type: "image", mimeType: mime, data: bytes.toString("base64") },
    ]);
    expect(result.artifacts[0]).toMatchObject({
      name: "picture.png",
      mime,
      size: bytes.length,
    });
  } finally {
    vi.unstubAllEnvs();
    rmSync(root, { recursive: true, force: true });
  }
});
