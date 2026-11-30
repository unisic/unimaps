/**
 * Fetches rozklad.mytabor.pl's public vehicle and route lists (the ones its own frontend reads) into
 * lib/mytabor.json: model, production year, air conditioning, carrier and owning organiser of the KM
 * Rybnik, MZK Jastrzębie-Zdrój and Żory BKM vehicles, keyed by the rybnik side number; and into
 * lib/shared/mytabor-lines.json: the organiser of every rybnik line that is not its zbiorkom agency's
 * own. Two requests.
 *
 * Usage: npm run build:mytabor
 */
import fs from "node:fs";
import path from "node:path";

import { checkList, checkRoutes, lineOrganisers, lineOrganisersJson, MYTABOR_LIST_URL, MYTABOR_ROUTES_URL, mytaborIndex, mytaborJson } from "../lib/mytabor";

const UA = "unimaps-fleet-index/1.0 (+https://map.unisic.app)";
const OUT = path.join("lib", "mytabor.json");
const LINES_OUT = path.join("lib", "shared", "mytabor-lines.json");
// the vehicle list was ~110 KB on 2026-11-29, the route list ~26 KB on 2026-11-30
const MAX_BYTES = 5 * 1024 * 1024;

async function getJson(url: string): Promise<unknown> {
  const res = await fetch(url, { headers: { "User-Agent": UA, Accept: "application/json" }, signal: AbortSignal.timeout(30_000) });
  if (!res.ok) throw new Error(`${url}: HTTP ${res.status}`);
  if (!res.body) throw new Error(`${url}: empty body`);
  const chunks: Uint8Array[] = [];
  let size = 0;
  const reader = res.body.getReader();
  for (;;) {
    const { done, value } = await reader.read();
    if (done) break;
    size += value.byteLength;
    if (size > MAX_BYTES) {
      await reader.cancel();
      throw new Error(`${url}: over ${MAX_BYTES} bytes`);
    }
    chunks.push(value);
  }
  return JSON.parse(Buffer.concat(chunks).toString("utf8"));
}

async function main(): Promise<void> {
  const items = checkList(await getJson(MYTABOR_LIST_URL));
  const routes = checkRoutes(await getJson(MYTABOR_ROUTES_URL));
  const lines = lineOrganisers(routes);
  // Pawłowice's L lines at least: none is a changed API, not a network
  if (Object.keys(lines).length < 5) throw new Error(`only ${Object.keys(lines).length} lines of another organiser in ${routes.length} routes`);
  const index = mytaborIndex(items);
  const keys = Object.keys(index);
  // fewer than this is a changed API, not a fleet: writing it would wipe the cards
  if (keys.length < 100) throw new Error(`only ${keys.length} Rybnik/Jastrzębie vehicles in ${items.length} items`);
  fs.writeFileSync(`${OUT}.tmp`, mytaborJson(index));
  fs.renameSync(`${OUT}.tmp`, OUT);
  fs.writeFileSync(`${LINES_OUT}.tmp`, lineOrganisersJson(lines));
  fs.renameSync(`${LINES_OUT}.tmp`, LINES_OUT);
  const withModel = keys.filter((k) => index[k].model).length;
  console.log(`[mytabor] ${OUT}: ${keys.length} vehicles (${withModel} with a model) of ${items.length} items`);
  console.log(`[mytabor] ${LINES_OUT}: ${Object.keys(lines).length} lines of another organiser of ${routes.length} routes`);
}

main().catch((err: unknown) => {
  console.error(`[mytabor] fatal: ${err instanceof Error ? err.message : String(err)}`);
  process.exitCode = 1;
});
