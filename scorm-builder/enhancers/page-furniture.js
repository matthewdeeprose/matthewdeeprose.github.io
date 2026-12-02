// Page furniture (register 65, built at RA-174, the owner's rulings of 28 November 2026).
//
// mp-73's export hands the library one EMPTY inline element per printed page, at the point where the page begins:
//
//   <span data-page-furniture="page-number" data-page="91" data-page-label="91" ...></span>
//
// This step turns it into the shown number: visible text only, "Page 91", with no role and no aria-label, so a screen reader reads it as
// the plain text a sighted reader sees (form C of RA-98; the owner's ruling). It keeps `data-page-furniture` so Read Aloud (which skips it)
// and in-document search (which reads across it and never matches it) can find it, and it adds ONE space after it, because a number glued
// to the next word is copied as "Page 93half" and wraps alone at 320 wide (RA-101).
//
//   <span data-page-furniture="page-number" id="page-91" class="page-number">Page 91</span>{one space}
//
// Rules, from the contract (.claude/scorm-read-aloud/design-page-furniture.md in mp-73):
//   - LABEL is data-page-label, or data-page when there is no label. No number, no label: no element is shown (the library never invents one).
//   - The id is page-N from data-page. A page number that repeats in one document gets no id on any copy, so ids stay unique; an id the
//     content already holds (an authored id, or a heading whose slug is page-N) also wins, and the shown number goes without.
//   - A number inside a p, li or td is moved to before that block first (RA-181, register 65, L18), so it never sits between two pieces of a
//     sentence. Between blocks, or in a div or any other container, it stays where the content put it.
//   - MARKS (RA-175) become <span data-page-furniture="marks" class="marks">Marks: <span class="marks-value">PRINTED</span></span> and one space
//     (see marksWords). A marks element with no data-marks-text is dropped.
//   - Any OTHER data-page-furniture kind is dropped, contents and all (an older library meets a newer kind and shows nothing of it).
//   - Content with no data-page-furniture at all is returned untouched, byte for byte.

import { slugify } from "../util/slugify.js";

const KIND_ATTR = /\sdata-page-furniture\s*=\s*(?:"([^"]*)"|'([^']*)')/;
const OPEN_TAG = /<span\b[^>]*\sdata-page-furniture\s*=\s*(?:"[^"]*"|'[^']*')[^>]*>/g;
const SPAN_TOKEN = /<(\/?)span\b[^>]*>/g;
const HEADING = /<h([1-6])\b[^>]*>([\s\S]*?)<\/h\1>/gi;
const KIND_PAGE_NUMBER = "page-number";
const KIND_MARKS = "marks";
const WHOLE_NUMBER = /^\d+$/;
// Tags after which a marks pill starts a new line anyway, so no space is added before it.
const BLOCK_TAG_BEFORE = /<\/?(?:p|div|li|ul|ol|td|th|tr|table|thead|tbody|h[1-6]|br|figure|figcaption|blockquote|section|details|summary|dd|dt|dl|hr)\b[^>]*>$/i;

const attr = (tag, name) => {
  const m = new RegExp(`\\s${name}\\s*=\\s*(?:"([^"]*)"|'([^']*)')`).exec(tag);
  return m ? (m[1] ?? m[2]) : null;
};

// The index just past the </span> that closes the span opened at `from` (a position just after its opening tag), or -1 when it never closes.
function closeOfSpan(html, from) {
  SPAN_TOKEN.lastIndex = from;
  let depth = 1;
  let m;
  while ((m = SPAN_TOKEN.exec(html))) {
    if (m[1]) depth -= 1;
    else if (!/\/>$/.test(m[0])) depth += 1;
    if (depth === 0) return SPAN_TOKEN.lastIndex;
  }
  return -1;
}

// Ids that headings in this content will be given from their text (headings.js slugs the text), so a shown number never claims one of them.
function headingSlugs(html) {
  const slugs = new Set();
  HEADING.lastIndex = 0;
  let m;
  while ((m = HEADING.exec(html))) slugs.add(slugify(m[2].replace(/<[^>]*>/g, "")));
  return slugs;
}

// Marks (register 65, RA-175, the owner's rulings of 28 November 2026: marks are content and are never dropped). The words shown:
//   - `unknown` (every real box today): data-marks-text EXACTLY as MathPix read it, never a sentence built from it;
//   - `available` with a value: "3 marks" (or "1 mark");
//   - `awarded` with a value and a total: "7 out of 10".
// Anything short of that (no value, no total) falls back to the printed text. No printed text: null, and the element is dropped.
export function marksWords(tag) {
  const printed = (attr(tag, "data-marks-text") || "").trim();
  if (!printed) return null;
  const kind = attr(tag, "data-marks-kind");
  const value = (attr(tag, "data-marks") || "").trim();
  const total = (attr(tag, "data-marks-total") || "").trim();
  if (kind === "available" && WHOLE_NUMBER.test(value)) return `${Number(value)} ${Number(value) === 1 ? "mark" : "marks"}`;
  if (kind === "awarded" && WHOLE_NUMBER.test(value) && WHOLE_NUMBER.test(total)) return `${Number(value)} out of ${Number(total)}`;
  return printed;
}

// A marks pill glued to the word before it copies as "5Marks:"; a space goes first unless a block boundary or whitespace already precedes it.
function needsSpaceBefore(before) {
  if (!before || /\s$/.test(before)) return false;
  return !BLOCK_TAG_BEFORE.test(before);
}

// ---- A number inside a paragraph, list item or table cell goes BEFORE that block's text (register 65, RA-180 arm C, L18, RA-181) ----
// Heard by the owner (L16, L18: NVDA reading "So the energy stored is Page 93 half the product…"): a shown number between two pieces of a
// sentence gets in the way; moved to before the block it does not. Only a number whose nearest non-inline ancestor is a p, li or td moves;
// a number between blocks, or in a div or any other container, is left exactly where it is.
const INLINE_TAGS = new Set(["a", "abbr", "b", "bdi", "bdo", "cite", "code", "data", "dfn", "em", "i", "kbd", "mark", "q", "s", "samp", "small", "span", "strong", "sub", "sup", "time", "u", "var", "del", "ins", "label", "font"]);
const VOID_TAGS = new Set(["area", "base", "br", "col", "embed", "hr", "img", "input", "link", "meta", "source", "track", "wbr"]);
const IN_BLOCK_TAGS = new Set(["p", "li", "td"]);
// A start tag of any of these ends an open paragraph (the HTML parser's own rule, in the cases this content can reach).
const P_CLOSERS = new Set(["address", "article", "aside", "blockquote", "div", "dl", "fieldset", "figure", "footer", "form", "h1", "h2", "h3", "h4", "h5", "h6", "header", "hr", "li", "main", "nav", "ol", "p", "pre", "section", "table", "ul"]);
const TAG_TOKEN = /<!--[\s\S]*?-->|<(\/?)([a-zA-Z][a-zA-Z0-9-]*)\b[^>]*?(\/?)>/g;
const NEIGHBOUR_WINDOW = 200;

// The elements open at `index`, outermost first: [{ name, start, openEnd }].
function openElementsAt(html, index) {
  const stack = [];
  TAG_TOKEN.lastIndex = 0;
  let m;
  while ((m = TAG_TOKEN.exec(html)) && m.index < index) {
    if (m[0].startsWith("<!--")) continue;
    const name = m[2].toLowerCase();
    if (m[1]) {
      for (let i = stack.length - 1; i >= 0; i -= 1) {
        if (stack[i].name === name) { stack.length = i; break; }
      }
      continue;
    }
    if (VOID_TAGS.has(name) || m[3]) continue;
    const popTo = (names, stops) => {
      for (let i = stack.length - 1; i >= 0; i -= 1) {
        if (stops.includes(stack[i].name)) return;
        if (names.includes(stack[i].name)) { stack.length = i; return; }
      }
    };
    if (name === "li") popTo(["li"], ["ul", "ol"]);
    else if (name === "td" || name === "th") popTo(["td", "th"], ["tr", "table"]);
    else if (name === "tr") popTo(["td", "th", "tr"], ["table", "tbody", "thead", "tfoot"]);
    else if (P_CLOSERS.has(name)) {
      let i = stack.length - 1;
      while (i >= 0 && INLINE_TAGS.has(stack[i].name)) i -= 1;
      if (i >= 0 && stack[i].name === "p") stack.length = i;
    }
    stack.push({ name, start: m.index, openEnd: TAG_TOKEN.lastIndex });
  }
  return stack;
}

// The nearest ancestor of `index` that is not an inline element, or null at the top level.
function blockAt(html, index) {
  const stack = openElementsAt(html, index);
  for (let i = stack.length - 1; i >= 0; i -= 1) {
    if (!INLINE_TAGS.has(stack[i].name)) return stack[i];
  }
  return null;
}

// Where the block opened at `block` closes: { start, end } of its closing tag, or null.
function closeOfBlock(html, block) {
  TAG_TOKEN.lastIndex = block.openEnd;
  let depth = 1;
  let m;
  while ((m = TAG_TOKEN.exec(html))) {
    if (m[0].startsWith("<!--") || m[2].toLowerCase() !== block.name) continue;
    if (m[1]) depth -= 1;
    else if (!m[3]) depth += 1;
    if (depth === 0) return { start: m.index, end: TAG_TOKEN.lastIndex };
  }
  return null;
}

// Take each page-number span that sits inside a p, li or td out of the text and put it back as the contract span before that block. The
// ordinary renderer below then shows it exactly as it shows a number that was between blocks. A p is a block-level child of its parent, so
// the number goes before the p and draws as the rule with "Page N" at its right end. An li or td cannot have a span as a sibling, so the
// number goes first inside it and draws as the pill. Taking it out must never glue the two words either side of it, so one space is put in.
function moveInBlockNumbers(html) {
  if (!html.includes("data-page-furniture")) return html;
  const edits = [];
  OPEN_TAG.lastIndex = 0;
  let open;
  while ((open = OPEN_TAG.exec(html))) {
    const end = closeOfSpan(html, OPEN_TAG.lastIndex);
    if (end === -1) continue;
    OPEN_TAG.lastIndex = end;
    if (attr(open[0], "data-page-furniture") !== KIND_PAGE_NUMBER) continue;
    const block = blockAt(html, open.index);
    if (!block || !IN_BLOCK_TAGS.has(block.name)) continue;
    const close = closeOfBlock(html, block);
    if (!close) continue;
    const lead = html.slice(Math.max(block.openEnd, open.index - NEIGHBOUR_WINDOW), open.index).replace(/<[^>]*>/g, "").slice(-1);
    const trail = html.slice(end, Math.min(close.start, end + NEIGHBOUR_WINDOW)).replace(/<[^>]*>/g, "").slice(0, 1);
    const glue = lead && trail && !/\s/.test(lead) && !/\s/.test(trail) ? " " : "";
    edits.push({ at: open.index, end, text: glue });
    const into = block.name === "p" ? block.start : block.openEnd;
    edits.push({ at: into, end: into, text: html.slice(open.index, end) });
  }
  if (!edits.length) return html;
  edits.sort((a, b) => a.at - b.at || a.end - b.end);
  let out = "";
  let cursor = 0;
  for (const e of edits) {
    out += html.slice(cursor, e.at) + e.text;
    cursor = Math.max(cursor, e.end);
  }
  return out + html.slice(cursor);
}

/**
 * Turn each contract page-number span into the shown number and drop every other furniture kind.
 * A number inside a p, li or td is first moved to before that block (see moveInBlockNumbers).
 * @param {string} html - the content HTML
 * @returns {string} the HTML; the same string when it holds no page furniture
 */
export function renderPageFurniture(html) {
  const source = moveInBlockNumbers(String(html));
  if (!source.includes("data-page-furniture")) return source;

  // Find every furniture element first, so the id rules can look at the whole document.
  const found = [];
  OPEN_TAG.lastIndex = 0;
  let open;
  while ((open = OPEN_TAG.exec(source))) {
    const end = closeOfSpan(source, OPEN_TAG.lastIndex);
    if (end === -1) continue;
    const kindMatch = KIND_ATTR.exec(open[0]) || [];
    const kind = kindMatch[1] ?? kindMatch[2];
    found.push({ start: open.index, end, tag: open[0], kind });
    OPEN_TAG.lastIndex = end; // an element nested inside is part of this one
  }
  if (!found.length) return source;

  const counts = new Map();
  for (const f of found) {
    if (f.kind !== KIND_PAGE_NUMBER) continue;
    const page = attr(f.tag, "data-page");
    if (page) counts.set(page, (counts.get(page) || 0) + 1);
  }
  const slugs = headingSlugs(source);

  let out = "";
  let cursor = 0;
  for (const f of found) {
    out += source.slice(cursor, f.start);
    cursor = f.end;
    if (f.kind === KIND_MARKS) {
      const words = marksWords(f.tag);
      if (!words) continue; // no printed text: nothing to show, and none is invented
      const space = needsSpaceBefore(out.slice(-200)) ? " " : "";
      out += `${space}<span data-page-furniture="${KIND_MARKS}" class="marks">Marks: <span class="marks-value">${words.replace(/</g, "&lt;")}</span></span> `;
      continue;
    }
    if (f.kind !== KIND_PAGE_NUMBER) continue; // an unknown kind is dropped, contents and all
    const page = attr(f.tag, "data-page");
    const label = attr(f.tag, "data-page-label") || page;
    if (!label) continue; // no number to show, and none is invented
    const id = `page-${page}`;
    const useId = page && counts.get(page) === 1 && !source.includes(`id="${id}"`) && !slugs.has(id);
    const idAttr = useId ? ` id="${id}"` : "";
    out += `<span data-page-furniture="${KIND_PAGE_NUMBER}"${idAttr} class="page-number">Page ${label.replace(/</g, "&lt;")}</span> `;
  }
  return out + source.slice(cursor);
}

export function hasPageFurniture(html) {
  return String(html).includes("data-page-furniture");
}
