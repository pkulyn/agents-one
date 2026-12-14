import assert from "node:assert/strict";
import test from "node:test";
import webSearch, { searchPublicWeb } from "../src/adapters/pi-web-search.mjs";

test("Pi search fixes its destination, bounds the feed and returns only source evidence", async () => {
  let tool;
  webSearch({
    registerTool(value) {
      tool = value;
    },
  });
  assert.equal(tool.name, "web_search");
  const item =
    "<item><title>Public &amp; safe</title><link>https://example.org/article</link><description>sample</description></item>";
  const result = await searchPublicWeb(
    "news & test",
    undefined,
    async (url, opts) => {
      assert.equal(url.origin, "https://cn.bing.com");
      assert.equal(url.searchParams.get("q"), "news & test");
      assert.equal(opts.redirect, "error");
      return new Response("<rss>" + item.repeat(12) + "</rss>");
    },
  );
  assert.equal(result.results.length, 8);
  assert.equal(result.results[0].title, "Public & safe");
  await assert.rejects(
    searchPublicWeb("x", undefined, async () => new Response("captcha")),
    /verified/,
  );
  await assert.rejects(
    searchPublicWeb(
      "x",
      undefined,
      async () => new Response("x".repeat(524289)),
    ),
    /limit/,
  );
  await assert.rejects(searchPublicWeb(" ", undefined), /Invalid/);
});
