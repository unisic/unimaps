import assert from "node:assert/strict";
import { test } from "node:test";
import { morphCss, type MorphPart } from "../components/connections/morph";

// a 390 x 844 phone, the 84 x 58 route end 12 px in from the right and bottom
const page = { left: 0, top: 0, right: 390, bottom: 844 };
const end = { left: 294, top: 774, right: 378, bottom: 832 };
const parts: MorphPart[] = ["page", "veil", "icon", "scrim", 0, 1, 2];

test("the open starts on the route end and ends on the page", () => {
  assert.equal(morphCss("page", false, 0, end, page), "clip-path: inset(774px 12px 12px 323px round 29px)");
  assert.equal(morphCss("page", false, 1, end, page), "clip-path: inset(0px 0px 0px 0px round 0px)");
  assert.equal(morphCss("veil", false, 0, end, page), "clip-path: inset(774px 12px 12px 323px round 29px); opacity: 1");
  assert.match(morphCss("icon", false, 0, end, page), /^opacity: 1; transform: translate\(338.5px, 791px\) scale\(1\)/);
  assert.match(morphCss("veil", false, 1, end, page), /; opacity: 0$/);
  assert.equal(morphCss(2, false, 1, end, page), "opacity: 1; transform: translateY(0px)");
  assert.equal(morphCss(0, false, 0.24, end, page), "opacity: 0; transform: translateY(798px)");
});

test("the violet eats the bar to its left cap before the page rises", () => {
  assert.match(morphCss("page", false, 0.24, end, page), /^clip-path: inset\(774px 12px 12px (1[0-9]|2[0-9])\./);
});

test("the close starts where the open ends and lands where it started", () => {
  for (const part of parts) {
    assert.equal(morphCss(part, true, 0, end, page), morphCss(part, false, 1, end, page), String(part));
    if (part === "scrim" || typeof part === "number") continue;
    assert.equal(morphCss(part, true, 1, end, page), morphCss(part, false, 0, end, page), String(part));
  }
});

test("the violet never lights much more of the screen than the bar it ends on", () => {
  const screen = (page.right - page.left) * (page.bottom - page.top);
  for (const closing of [false, true])
    for (let i = 0; i <= 100; i++) {
      const css = morphCss("veil", closing, i / 100, end, page);
      const [t, r, b, l] = css.match(/inset\(([\d.-]+)px ([\d.-]+)px ([\d.-]+)px ([\d.-]+)px/)!.slice(1).map(Number);
      const lit = Number(css.match(/opacity: ([\d.e-]+)/)![1]) * (page.right - l - r) * (page.bottom - t - b);
      assert.ok(lit / screen < 0.1, `${closing ? "close" : "open"} at ${i}%: ${((lit / screen) * 100).toFixed(1)}% lit`);
    }
});
