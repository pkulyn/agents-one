import { spawn } from "node:child_process";
import { join } from "node:path";
import { MAX_TEXT_BYTES } from "../../shared/attachments";

// Fixed program, no user input in command arguments. WinRT decodes a stream
// in memory; neither page images nor recognized text are written to disk.
const program = String.raw`
$ErrorActionPreference='Stop'
$ProgressPreference='SilentlyContinue'
[Console]::OutputEncoding=[Text.UTF8Encoding]::new($false)
Add-Type -AssemblyName System.Runtime.WindowsRuntime
$null=[Windows.Data.Pdf.PdfDocument,Windows.Data.Pdf,ContentType=WindowsRuntime]
$null=[Windows.Media.Ocr.OcrEngine,Windows.Foundation,ContentType=WindowsRuntime]
$null=[Windows.Graphics.Imaging.BitmapDecoder,Windows.Graphics.Imaging,ContentType=WindowsRuntime]
$null=[Windows.Storage.Streams.InMemoryRandomAccessStream,Windows.Storage.Streams,ContentType=WindowsRuntime]
$methods=[System.WindowsRuntimeSystemExtensions].GetMethods() | Where-Object {$_.Name -eq 'AsTask' -and $_.GetParameters().Count -eq 1}
$generic=$methods | Where-Object {$_.GetParameters()[0].ParameterType.Name -like 'IAsyncOperation?1'} | Select-Object -First 1
$action=$methods | Where-Object {$_.GetParameters()[0].ParameterType.Name -eq 'IAsyncAction'} | Select-Object -First 1
function Wait-Result($op,[Type]$type) {
  $task=$generic.MakeGenericMethod($type).Invoke($null,@($op))
  return $task.GetAwaiter().GetResult()
}
$engine=[Windows.Media.Ocr.OcrEngine]::TryCreateFromUserProfileLanguages()
if(!$engine){exit 3}
$buffer=[IO.MemoryStream]::new()
[Console]::OpenStandardInput().CopyTo($buffer)
$buffer.Position=0
$stream=[IO.WindowsRuntimeStreamExtensions]::AsRandomAccessStream($buffer)
$pdf=Wait-Result ([Windows.Data.Pdf.PdfDocument]::LoadFromStreamAsync($stream)) ([Windows.Data.Pdf.PdfDocument])
foreach($n in $env:AO_PAGES.Split(',')) {
  $page=$pdf.GetPage([int]$n-1)
  $png=[Windows.Storage.Streams.InMemoryRandomAccessStream]::new()
  try {
    $opt=[Windows.Data.Pdf.PdfPageRenderOptions]::new()
    $scale=[Math]::Min(3.0,2400.0/[Math]::Max($page.Size.Width,$page.Size.Height))
    $opt.DestinationWidth=[uint32]($page.Size.Width*$scale)
    $opt.DestinationHeight=[uint32]($page.Size.Height*$scale)
    $null=$action.Invoke($null,@($page.RenderToStreamAsync($png,$opt))).GetAwaiter().GetResult()
    $png.Seek(0)
    $decoder=Wait-Result ([Windows.Graphics.Imaging.BitmapDecoder]::CreateAsync($png)) ([Windows.Graphics.Imaging.BitmapDecoder])
    $bitmap=Wait-Result ($decoder.GetSoftwareBitmapAsync()) ([Windows.Graphics.Imaging.SoftwareBitmap])
    try {
      $result=Wait-Result ($engine.RecognizeAsync($bitmap)) ([Windows.Media.Ocr.OcrResult])
      [Console]::WriteLine((@{page=[int]$n;text=(@($result.Lines | ForEach-Object {$_.Text}) -join [Environment]::NewLine)}|ConvertTo-Json -Compress))
    } finally {$bitmap.Dispose()}
  } finally {$png.Dispose();$page.Dispose()}
}
`;

export function recognizePdfPages(
  bytes: Buffer,
  pages: number[],
  signal: AbortSignal,
): Promise<Map<number, string>> {
  signal.throwIfAborted();
  const systemRoot = process.env.SystemRoot;
  if (process.platform !== "win32" || !systemRoot)
    throw Error("扫描件需要 Windows 本地 OCR，当前系统不可用。");
  if (
    pages.length > 100 ||
    pages.some((page) => !Number.isSafeInteger(page) || page < 1 || page > 100)
  )
    throw Error("Invalid OCR pages");
  const env: NodeJS.ProcessEnv = { AO_PAGES: pages.join(",") };
  for (const key of ["SystemRoot", "WINDIR", "TEMP", "TMP"])
    if (process.env[key]) env[key] = process.env[key];
  return new Promise((resolve, reject) => {
    const child = spawn(
      join(systemRoot, "System32/WindowsPowerShell/v1.0/powershell.exe"),
      ["-NoProfile", "-NonInteractive", "-Command", program],
      { env, windowsHide: true, stdio: ["pipe", "pipe", "ignore"] },
    );
    const chunks: Buffer[] = [];
    let length = 0;
    let failure = "";
    const stop = (message: string): void => {
      failure ||= message;
      child.kill();
    };
    const abort = (): void => stop("Task was cancelled");
    const timer = setTimeout(
      () => stop("PDF OCR 超时，请分拆文档后重试。"),
      120_000,
    );
    signal.addEventListener("abort", abort, { once: true });
    child.on("error", () => {
      failure = "无法启动 Windows 本地 OCR。";
    });
    child.stdout.on("data", (chunk: Buffer) => {
      length += chunk.length;
      if (length > MAX_TEXT_BYTES * 3) stop("扫描文字超过限制，请分拆文档。");
      else chunks.push(chunk);
    });
    child.stdin.on("error", () => {
      /* The process exit code distinguishes missing languages from parsing errors. */
    });
    child.once("close", (code) => {
      clearTimeout(timer);
      signal.removeEventListener("abort", abort);
      if (signal.aborted || failure)
        return reject(Error(signal.aborted ? "Task was cancelled" : failure));
      if (code !== 0)
        return reject(
          Error(
            code === 3
              ? "未安装 Windows OCR 识别语言，请在系统语言设置中安装。"
              : "Windows 本地 OCR 失败，请检查 PDF 和系统识别语言。",
          ),
        );
      try {
        const result = new Map<number, string>();
        for (const line of Buffer.concat(chunks)
          .toString("utf8")
          .split(/\r?\n/)
          .filter(Boolean)) {
          const row = JSON.parse(line);
          if (
            !pages.includes(row.page) ||
            typeof row.text !== "string" ||
            result.has(row.page)
          )
            throw Error();
          result.set(
            row.page,
            row.text
              .replace(
                /(?<=\p{Script=Han}) +(?=\p{Script=Han}|[，。；：、])/gu,
                "",
              )
              .trim(),
          );
        }
        if (result.size !== pages.length) throw Error();
        resolve(result);
      } catch {
        reject(Error("Windows OCR 未完整返回所需页面。"));
      }
    });
    child.stdin.end(bytes);
  });
}
