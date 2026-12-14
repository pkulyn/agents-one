import { SaxesParser } from "saxes";
import { openCheckedOfficeArchive } from "../one-runtime/document-tools";

// Extract only visible sheet cells / slide text, never evaluate formulas,
// follow external relationships, render embedded objects or expose notes.
export async function officeText(
  bytes: Buffer,
  slides: boolean,
  signal: AbortSignal,
): Promise<string> {
  const base = slides ? "ppt" : "xl",
    main = slides ? "presentation" : "workbook";
  const zip = await openCheckedOfficeArchive(
    bytes,
    signal,
    `${base}/${main}.xml`,
  );
  async function parse(
    path: string,
    onOpen: (name: string, attrs: Record<string, string>) => void,
    onClose?: (name: string) => void,
    text?: (s: string) => void,
  ): Promise<void> {
    signal.throwIfAborted();
    const entry = zip.file(path);
    if (!entry) throw Error("missing part");
    const xml = await entry.async("string");
    signal.throwIfAborted();
    const parser = new SaxesParser({ xmlns: false });
    parser.on("doctype", () => {
      throw Error("DTD not supported");
    });
    parser.on("opentag", (t) =>
      onOpen(t.name.split(":").at(-1)!, t.attributes),
    );
    if (onClose)
      parser.on("closetag", (t) => onClose(t.name.split(":").at(-1)!));
    if (text) {
      parser.on("text", text);
      parser.on("cdata", text);
    }
    parser.write(xml).close();
  }
  const refs = new Map<string, string>();
  await parse(`${base}/_rels/${main}.xml.rels`, (name, a) => {
    if (name !== "Relationship" || a.TargetMode === "External") return;
    const target = (a.Target || "").replace(new RegExp(`^/${base}/`), "");
    if (
      (slides ? /^slides\/slide\d+\.xml$/ : /^worksheets\/sheet\d+\.xml$/).test(
        target,
      )
    )
      refs.set(a.Id, `${base}/${target}`);
  });
  const pages = new Map<string, string>();
  await parse(`${base}/${main}.xml`, (name, a) => {
    if (
      name !== (slides ? "sldId" : "sheet") ||
      (a.state && a.state !== "visible")
    )
      return;
    const target = refs.get(a["r:id"]);
    if (target) pages.set(target, a.name || String(pages.size + 1));
  });
  const shared: string[] = [];
  let item = "",
    capture = false;
  if (!slides && zip.file("xl/sharedStrings.xml"))
    await parse(
      "xl/sharedStrings.xml",
      (name) => {
        if (name === "si") item = "";
        if (name === "t") capture = true;
      },
      (name) => {
        if (name === "t") capture = false;
        if (name === "si") shared.push(item);
      },
      (text) => {
        if (capture) item += text;
      },
    );
  let output = "";
  for (const [path, label] of pages) {
    if (output.length > 120000) break;
    let hidden = false,
      rowHidden = false,
      kind = "",
      body = "",
      cell = "";
    capture = false;
    await parse(
      path,
      (name, a) => {
        if (name === "sld" && (a.show === "0" || a.show === "false"))
          hidden = true;
        if (name === "row") rowHidden = a.hidden === "1" || a.hidden === "true";
        if (name === "c") {
          kind = a.t;
          cell = "";
        }
        if (name === "t" || (!slides && name === "v")) capture = true;
      },
      (name) => {
        if (name === "t" || name === "v") capture = false;
        if (hidden || rowHidden || body.length > 120000) return;
        if (!slides && name === "c")
          body += (kind === "s" ? (shared[Number(cell)] ?? "") : cell) + "\t";
        if (name === (slides ? "p" : "row")) body += "\n";
      },
      (value) => {
        if (!capture || hidden || rowHidden || body.length > 120000) return;
        if (slides) body += value;
        else cell += value;
      },
    );
    if (!hidden && body.trim()) output += `[${label}]\n${body.trim()}\n\n`;
  }
  return output;
}
