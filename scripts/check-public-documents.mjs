import { execFileSync } from "node:child_process";
import { readFileSync } from "node:fs";
import { resolve } from "node:path";
import { fileURLToPath } from "node:url";

const projectRoot = fileURLToPath(new URL("../", import.meta.url));
const approved = new Set(
  JSON.parse(
    readFileSync(
      new URL("../.github/public-documents.json", import.meta.url),
      "utf8",
    ),
  ),
);

export function findUnapprovedDocuments(paths) {
  return paths.filter((path) => {
    if (/^(?:\.agents|\.claude)\//i.test(path)) return true;
    if (
      /\.(?:txt|jsonl?|log|csv|ya?ml|html?|rst|pdf|docx?|xlsx?|pptx?|zip)$/i.test(
        path,
      ) &&
      (/(?:^|\/)(?:audits?|reports?|handoffs?|evidence|acceptance|private)(?:\/|$)/i.test(
        path,
      ) ||
        /(?:^|[/_.-])(?:prd|audit|handoff|baseline|results?|progress[-_]log|internal[-_]review|test[-_]evidence|acceptance|验收记录|审计报告|进展日志|交接清单)(?:[_.-]|$)/i.test(
          path,
        ))
    )
      return true;
    return (
      (/^docs\//i.test(path) || /\.(?:md|mdx|markdown)$/i.test(path)) &&
      !approved.has(path)
    );
  });
}

if (
  process.argv[1] &&
  resolve(process.argv[1]) === fileURLToPath(import.meta.url)
) {
  const tracked = execFileSync("git", ["ls-files", "-z"], {
    cwd: projectRoot,
    encoding: "utf8",
  })
    .split("\0")
    .filter(Boolean);
  const unapproved = findUnapprovedDocuments(tracked);
  if (unapproved.length) {
    console.error(
      "Public documentation scope check failed. Keep internal records outside the repository; a new public document requires explicit maintainer approval.",
    );
    console.error(
      `Unapproved files: ${unapproved.length}. Review paths locally.`,
    );
    process.exitCode = 1;
  } else {
    console.log("Public documentation scope check passed.");
  }
}
