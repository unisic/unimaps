import assert from "node:assert/strict";
import { describe, it } from "node:test";

import { head, PAGES, SITE_URL } from "../app/head";

describe("Discord component embed", () => {
  for (const [file, page] of Object.entries(PAGES)) {
    it(`${file}: one container under 3000 bytes, beside Open Graph tags`, () => {
      const html = head(page);
      const raw = html.match(/<script id="discord:component-embed" type="application\/json">(.*?)<\/script>/)?.[1];
      if (page.path === undefined) return assert.equal(raw, undefined);
      assert.ok(raw, "embed script missing");
      assert.ok(new TextEncoder().encode(raw).length <= 3000, "Discord drops a payload over 3000 bytes");
      const { component } = JSON.parse(raw);
      assert.equal(component.type, 17);
      assert.ok(component.components[0].components[0].content.includes(`](${SITE_URL}${page.path})`));
      for (const tag of ["og:title", "og:description", "og:url", "og:image"]) {
        assert.ok(html.includes(`<meta property="${tag}" content="`), `${tag} missing`);
      }
    });
  }
});
