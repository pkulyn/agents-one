import { it, expect } from "vitest";
import JSZip from "jszip";
import { officeText } from "../src/main/mobile-control/office-text";

it("reads the visible tabs and shared strings, not formulas or external references", async () => {
  const zip = new JSZip();
  zip.file(
    "xl/workbook.xml",
    '<workbook><sheet name="Test" r:id="r1"/><sheet name="Hidden" state="hidden" r:id="r2"/></workbook>',
  );
  zip.file(
    "xl/_rels/workbook.xml.rels",
    '<Relationships><Relationship Id="r1" Target="/xl/worksheets/sheet1.xml"/><Relationship Id="r2" Target="worksheets/sheet2.xml"/></Relationships>',
  );
  zip.file("xl/sharedStrings.xml", "<sst><si><t>Revenue</t></si></sst>");
  zip.file(
    "xl/worksheets/sheet1.xml",
    '<sheet><row><c t="s"><v>0</v></c><c><f>SECRET</f><v>88</v></c></row><row hidden="1"><c><v>hidden</v></c></row></sheet>',
  );
  zip.file("xl/worksheets/sheet2.xml", "<row><c><v>private</v></c></row>");
  expect(
    (
      await officeText(
        await zip.generateAsync({ type: "nodebuffer" }),
        false,
        new AbortController().signal,
      )
    ).trim(),
  ).toBe("[Test]\nRevenue\t88");
});
it("reads slide paragraphs but not speaker notes, and rejects DTDs", async () => {
  const zip = new JSZip();
  zip.file(
    "ppt/presentation.xml",
    '<p:presentation><p:sldId r:id="r1"/></p:presentation>',
  );
  zip.file(
    "ppt/_rels/presentation.xml.rels",
    '<Relationships><Relationship Id="r1" Target="slides/slide2.xml"/></Relationships>',
  );
  zip.file(
    "ppt/slides/slide2.xml",
    "<p:sld><a:p><a:t>Test &amp; result</a:t></a:p></p:sld>",
  );
  zip.file("ppt/notesSlides/notesSlide2.xml", "<a:t>private</a:t>");
  const read = async (): Promise<string> =>
    officeText(
      await zip.generateAsync({ type: "nodebuffer" }),
      true,
      new AbortController().signal,
    );
  expect((await read()).trim()).toBe("[1]\nTest & result");
  zip.file("ppt/slides/slide2.xml", "<!DOCTYPE foo><doc/>");
  await expect(read()).rejects.toThrow("DTD");
});
