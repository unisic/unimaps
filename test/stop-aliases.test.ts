import assert from "node:assert/strict";
import { test } from "node:test";

import { withOwnIds } from "../lib/client/favorites";
import { compassPl } from "../lib/client/format";

test("a favourite saved under a merged pole's old id moves to the pole, once", () => {
  const stops = [{ designator: "gzm:a", aliases: ["gzm:a-2", "gzm:a-3"] }, { designator: "gzm:b" }];
  assert.deepEqual(withOwnIds(["gzm:b", "gzm:a-2", "120", "gzm:a-3"], stops), ["gzm:b", "gzm:a", "120"]);
  const same = ["gzm:a", "gzm:b"];
  assert.equal(withOwnIds(same, stops), same, "nothing to move: the same array, so nothing is written");
});

test("a pole with one way out is named by the compass", () => {
  assert.equal(compassPl([359]), "płn.");
  assert.equal(compassPl([-10]), "płn.");
  assert.equal(compassPl([226]), "płd.-zach.");
  assert.equal(compassPl([10, 190]), null);
  assert.equal(compassPl(undefined), null);
});
