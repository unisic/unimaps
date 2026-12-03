import assert from "node:assert/strict";
import { describe, it } from "node:test";

import { getAnnouncementsSnapshot, refreshAnnouncements, webUrl } from "../lib/client/announcements";

describe("announcement links: only absolute http(s) URLs reach the sheet", () => {
  it("drops script, data, relative and protocol-relative URLs, keeps web ones", () => {
    for (const bad of [
      "javascript:alert(1)",
      "JAVASCRIPT:alert(1)",
      "  javascript:alert(1)",
      "\tjava\nscript:alert(1)",
      "data:text/html,<script>alert(1)</script>",
      "DATA:text/html,x",
      "vbscript:x",
      "/news/1",
      "news/1",
      "//evil.test/x",
      "",
      null,
      42,
    ]) {
      assert.equal(webUrl(bad), undefined, String(bad));
    }
    assert.equal(webUrl("https://www.metropoliaztm.pl/pl/aktualnosci/1"), "https://www.metropoliaztm.pl/pl/aktualnosci/1");
    assert.equal(webUrl("HTTP://example.com/a"), "http://example.com/a");
    assert.equal(webUrl("  https://example.com/a"), "https://example.com/a");
  });

  it("an item with a bad link stays listed, without the link", async (t) => {
    t.mock.method(globalThis, "fetch", async () =>
      Response.json({
        hash: "h",
        announcements: [
          { id: 1, rev: 1, content_markdown: "Objazd", url: "javascript:alert(1)" },
          { id: 2, rev: 1, content_markdown: "Remont", url: "https://example.com/2" },
        ],
      }),
    );
    await refreshAnnouncements();
    const items = getAnnouncementsSnapshot().items;
    assert.deepEqual(
      items.map((a) => [a.content_markdown, a.url]),
      [
        ["Objazd", undefined],
        ["Remont", "https://example.com/2"],
      ],
    );
    assert.equal(Object.hasOwn(items[0], "url"), false);
  });
});
