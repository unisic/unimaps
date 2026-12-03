import assert from "node:assert/strict";
import { describe, it } from "node:test";

import { highlightIndex } from "@/components/searchHighlight";

describe("highlightIndex", () => {
  it("follows the highlighted item when the list reorders under it", () => {
    assert.equal(highlightIndex(["l-12", "s-1"], "s-1"), 1);
    assert.equal(highlightIndex(["p-addr", "l-12", "s-1"], "l-12"), 1, "a section inserted above keeps the item");
    assert.equal(highlightIndex(["v-2", "v-1"], "v-1"), 1, "a live poll reshuffling the vehicles keeps the item");
  });

  it("falls back to the first item", () => {
    assert.equal(highlightIndex(["v-2", "v-3"], "v-1"), 0, "the highlighted item left the list");
    assert.equal(highlightIndex(["s-1"], null), 0);
    assert.equal(highlightIndex([], "s-1"), 0);
  });
});
