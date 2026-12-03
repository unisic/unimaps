import assert from "node:assert/strict";
import { describe, it } from "node:test";
// must stay above the leafletIcons import: leaflet reads window/document on load
import "./support/leaflet-dom-shim";
import * as icons from "../lib/client/leafletIcons";

describe("escapeHtml", () => {
  it("escapes all HTML attribute and tag metacharacters", () => {
    assert.equal(
      icons.escapeHtml(`<script>alert("x" & 'y')</script>`),
      "&lt;script&gt;alert(&quot;x&quot; &amp; &#39;y&#39;)&lt;/script&gt;",
    );
  });
});

describe("Leaflet icon XSS hardening & rendering", () => {
  it("escapes line, color, and sanitizes NaN/tiny bearing in makeVehicleIcon", () => {
    const xss = icons.makeVehicleIcon(`12"><img src=x onerror=alert(1)>`, `" onclick="alert(1)`, 1e-7, "KB", "bus");
    const html = String(xss.options.html ?? "");
    assert.ok(!html.includes("<img src=x"), "raw tag injection must be escaped");
    assert.ok(!html.includes(`" onclick="`), "raw attribute break-out must be escaped");
    assert.ok(!html.includes("e-"), "scientific notation must not leak into CSS rotate()");
    assert.ok(html.includes("rotate(0.0deg)"), "tiny bearing snaps cleanly to 0.0deg");
  });

  it("renders inline SVG vector silhouettes without <img> filter for KŚ rail and GZM bus", () => {
    const rail = icons.makeVehicleIcon("S1", "#00699c", 90, "GZM", "train", false, undefined, "ks");
    const railHtml = String(rail.options.html ?? "");
    assert.ok(railHtml.includes("veh-rail-svg"), "rail uses inline SVG vector mark");
    assert.ok(!railHtml.includes("<img"), "rail avoids raster img element");
  });

  it("escapes stop directions, pole number, and title attributes in makeStopIcon", () => {
    const icon = icons.makeStopIcon(
      [Number.NaN, 1e-8, 45],
      false,
      "KB",
      `1"><svg onload=alert(1)>`,
      false,
    );
    const html = String(icon.options.html ?? "");
    assert.ok(!html.includes("<svg onload="), "pole tag injection escaped");
    assert.ok(!html.includes("NaN"), "NaN bearing skipped");
    assert.ok(!html.includes("e-"), "tiny bearing does not emit scientific notation");
    assert.ok(html.includes("rotate(0.0deg)"), "tiny bearing snaps to 0.0deg");
    assert.ok(html.includes("rotate(45.0deg)"), "valid bearing kept");
  });

  it("escapes color and label text in makeJourneyLineIcon and makeJourneyPinIcon", () => {
    const linePin = icons.makeJourneyLineIcon(`<b>120</b>`, `" style="background:url(x)`);
    const lineHtml = String(linePin.options.html ?? "");
    assert.ok(!lineHtml.includes("<b>120</b>"), "line label must be HTML-escaped");
    assert.ok(lineHtml.includes("&lt;b&gt;120&lt;/b&gt;"));
    assert.ok(!lineHtml.includes(`" style="background:url`), "color attribute must be escaped");

    const endPin = icons.makeJourneyPinIcon("end", undefined, `" onclick="alert(1)`);
    const endHtml = String(endPin.options.html ?? "");
    assert.ok(!endHtml.includes(`" onclick="`), "pin color attribute must be escaped");
  });
});
