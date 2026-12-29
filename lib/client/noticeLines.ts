/**
 * The lines an operator's notice is about, read from its text ("Objazd dla linii nr 121, 122 i 134"): KB, MZK, ZTM and
 * KM Rybnik publish no such field. Pure, pinned by test/notice-lines.test.ts over captured notices. A miss is cheap on
 * the safe side: a notice without lines shows on every course of its operator.
 */

/** A line's name: "7", "121", "N1", "32N", "M108", "Sz2", "Z-51", "S72". */
const LINE = /^(?:\p{Lu}\p{L}?-?)?\d{1,3}\p{Lu}?$/u;
/** What may stand between "linii" and a name, and between two names. */
const GLUE =
  /^(?:[,;:/]|nr|i|oraz|a|także|lini\p{L}*|(?:auto|trolej)busow\p{L}*|tramwajow\p{L}*|nocn\p{L}*|komunikacj\p{L}*|zastępcz\p{L}*)$/iu;
const MONTH =
  /^(?:stycznia|lutego|marca|kwietnia|maja|czerwca|lipca|sierpnia|września|października|listopada|grudnia)$/i;
/** a day's own timetable concerns every line, though its text may name the extra courses of a few */
const WHOLE_NETWORK = /świąt|świątecz|noworocz|wigili|sylwest|wakac|ferie|feryj/i;

/** Every name listed after a form of the word "linia". */
function listedLines(text: string): string[] {
  // a date or a time ("21.11.2026", "7:30") stays one token, so none of its numbers is a line
  const words = text.match(/[\p{L}\d-]+(?:[.:]\d+)*|\S/gu) ?? [];
  const out = new Set<string>();
  let listing = false;
  words.forEach((w, i) => {
    if (/^lini/i.test(w)) listing = true;
    else if (!listing) return;
    else if (LINE.test(w) && !MONTH.test(words[i + 1] ?? "")) out.add(w);
    else if (!GLUE.test(w)) listing = false;
  });
  return [...out];
}

/** The lines the notice `md` (its first line the title, bold in `**`) is about; [] = the whole network, or unknown. */
export function noticeLines(md: string): string[] {
  const text = md.replace(/\*\*/g, "").trim();
  const [title] = text.split("\n", 1);
  const body = text.slice(title.length).trim();
  // ZTM's own summary line
  const about = /^Dotyczy lini.*$/im.exec(body);
  if (about) return listedLines(about[0]);
  // the title's first sentence: a second one ("Dodatkowe kursy linii N1") only adds to the subject
  const end = /\p{L}{4}\.\s/u.exec(title);
  const named = listedLines(end ? title.slice(0, end.index + 4) : title);
  if (named.length) return named;
  // cut short by the feed (OnTime sends the first 100 characters): the lines may be in the rest
  if (/(?:…|\.\.\.)$/.test(body) || WHOLE_NETWORK.test(title) || /pozostał\p{L}*\s+lini/iu.test(body)) return [];
  return listedLines(body);
}
