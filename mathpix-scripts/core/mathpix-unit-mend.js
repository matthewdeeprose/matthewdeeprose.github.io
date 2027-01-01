/**
 * @fileoverview MathPix unit mend: a unit typed as maths letters after a number is written as a unit
 * @module MathPixUnitMend
 * @version 1.0.0 (NC-3: NC-2's measuring rule, ported)
 *
 * @description
 * In maths, `3mm` sets as two italic variables. After an AI correction, code writes it as `3\,\mathrm{mm}`.
 * Six units only (mm, cm, km, kg, rad, Hz), after a number, opening a group, or after a closing brace, inside
 * maths only. Eighteen guards say where nothing is touched. It never adds or removes a line, a second run changes
 * nothing, and a text with nothing to change comes back as the same string.
 *
 * No text rule can tell the product `4km` from the unit, so the correction says what it changed, in one note.
 *
 * Every function here is pure: no DOM, no storage, no network.
 *
 * @see .claude/measurements/nc-2-code-mends-units/report.md
 * @see .claude/measurements/nc-3-units-as-units/report.md
 */

(function () {
  "use strict";

  // ============================================================================
  // LOGGING CONFIGURATION
  // ============================================================================

  const LOG_LEVELS = {
    ERROR: 0,
    WARN: 1,
    INFO: 2,
    DEBUG: 3,
  };

  const DEFAULT_LOG_LEVEL = LOG_LEVELS.WARN;
  const ENABLE_ALL_LOGGING = false;
  const DISABLE_ALL_LOGGING = false;

  function shouldLog(level) {
    if (DISABLE_ALL_LOGGING) return false;
    if (ENABLE_ALL_LOGGING) return true;
    return level <= DEFAULT_LOG_LEVEL;
  }

  function logError(message, ...args) {
    if (shouldLog(LOG_LEVELS.ERROR))
      console.error(`[MathPixUnitMend] ${message}`, ...args);
  }
  function logWarn(message, ...args) {
    if (shouldLog(LOG_LEVELS.WARN))
      console.warn(`[MathPixUnitMend] ${message}`, ...args);
  }
  function logInfo(message, ...args) {
    if (shouldLog(LOG_LEVELS.INFO))
      console.log(`[MathPixUnitMend] ${message}`, ...args);
  }
  function logDebug(message, ...args) {
    if (shouldLog(LOG_LEVELS.DEBUG))
      console.log(`[MathPixUnitMend] ${message}`, ...args);
  }

  // ============================================================================
  // CONSTANTS
  // ============================================================================

  const UNITS = Object.freeze(["mm", "cm", "km", "kg", "rad", "Hz"]);

  /** Each guard can be left out by name, so a plant can show it does work. The product never leaves one out. */
  const GUARDS = Object.freeze([
    "fence", "inlineCode", "smiles", "comment", "htmlComment", "longDescriptions", "graphics", "link",
    "labelTag", "chemistry", "typed", "lengths", "envSpec", "subscript", "equalsAfterSingle", "follower",
    "subscriptDigit", "partial",
  ]);

  /** A command name, and how many brace arguments after it are off limits. */
  const COMMANDS = Object.freeze({
    labelTag: { label: 1, tag: 1, ref: 1, eqref: 1, pageref: 1, cite: 1, url: 1, href: 1 },
    chemistry: { ce: 1, pu: 1 },
    typed: {
      text: 1, textrm: 1, textbf: 1, textit: 1, textsf: 1, texttt: 1, mbox: 1, hbox: 1, mathrm: 1, mathbf: 1,
      mathit: 1, mathsf: 1, mathtt: 1, boldsymbol: 1, operatorname: 1, SI: 2, si: 1, qty: 2, unit: 1, num: 1,
    },
    lengths: { hspace: 1, vspace: 1, rule: 2, setlength: 2, addtolength: 2, raisebox: 1 },
  });

  /** What a protected character becomes while matching. Never a letter, a digit, a brace or a space. */
  const HIDDEN = "\u0001";

  /** The space that may stand between a number and its unit. */
  const SEP = String.raw`(?:[ \t]|~|\\,|\\;|\\:|\\!|\\ )*`;

  /** Signs that the matched letters are only one part of a longer unit (kg m^{-3}, m/s). */
  const NEXT_UNIT = String.raw`(?:${SEP}(?:/|\\cdot|\.)${SEP}[A-Za-z]|(?:[ \t]|~|\\,|\\ )+(?:m|s|N|J|W|V|A|K|g|Pa|mol|ms|cm|mm|km|kg)(?![A-Za-z])|(?:\^\{?-?\d\}?)${SEP}(?:/|(?:m|s|N|J|K|mol|kg)(?![A-Za-z])))`;

  /** What may stand before a unit: a number (which may open a group), or a closing brace. */
  const BEFORE = String.raw`(?<![A-Za-z\\\d.,])\d+(?:[.,]\d+)*|\}`;

  /** A unit is left alone before a letter, `_`, `{`, a prime, or a bracket that does not open with a digit. */
  const FOLLOWER = String.raw`(?![A-Za-z_{']|\((?!\d))`;

  /** The note's two sentences, and the pattern that knows either of them (noteKindOf asks isNote). */
  const NOTE_PATTERN =
    /^(?:\d+ units \([A-Za-z, ]+\) were typed as maths letters and are now written as units\. This is the first\. The (?:Compare|PDF page) view shows each one\. Check none of them is a variable\.|A unit \([A-Za-z]+\) was typed as maths letters and is now written as a unit\. Check it is not a variable\.)$/;

  // ============================================================================
  // WHERE NOTHING IS TOUCHED
  // ============================================================================

  /** The index just past the brace that closes the one at `open`, or the end of the text. */
  function braceEnd(s, open) {
    let depth = 0;
    for (let i = open; i < s.length; i++) {
      if (s[i] === "\\") i++;
      else if (s[i] === "{") depth++;
      else if (s[i] === "}" && --depth === 0) return i + 1;
    }
    return s.length;
  }

  /** The text with every protected character hidden. Line ends are kept, so offsets and lines hold. */
  function mask(text, off) {
    const chars = text.split("");
    const hide = (from, to) => {
      for (let i = from; i < to; i++) {
        if (chars[i] !== "\n" && chars[i] !== "\r") chars[i] = HIDDEN;
      }
    };
    const hideAll = (guard, re) => {
      if (off.has(guard)) return;
      for (const m of chars.join("").matchAll(re)) hide(m.index, m.index + m[0].length);
    };

    hideAll("fence", /^[ \t]*(```|~~~)[\s\S]*?(^[ \t]*\1|(?![\s\S]))/gm);
    hideAll("fence", /\\begin\{(verbatim|lstlisting)\}[\s\S]*?\\end\{\1\}/g);
    hideAll("inlineCode", /(`+)(?:(?!\n\s*\n)[\s\S])*?\1/g);
    hideAll("smiles", /<smiles>[\s\S]*?<\/smiles>/g);
    hideAll("htmlComment", /<!--[\s\S]*?-->/g);
    // Long descriptions: everything from the heading or the first description marker to the end.
    if (!off.has("longDescriptions")) {
      const at = text.search(/^## Long descriptions|<!-- img-desc:/m);
      if (at !== -1) hide(at, text.length);
    }
    hideAll("comment", /(?<!\\)%[^\r\n]*/g); // TeX comments, so AI notes too
    hideAll("graphics", /\\includegraphics\s*(\[[^\]]*\])?\s*\{[^}]*\}/g);
    hideAll("link", /!?\[[^\]\n]*\]\([^)\n]*\)/g);
    hideAll("link", /\b(?:https?|blob|data):[^\s)}\]]+/g);

    for (const [guard, table] of Object.entries(COMMANDS)) {
      if (off.has(guard)) continue;
      const names = Object.keys(table).join("|");
      const s = chars.join("");
      for (const m of s.matchAll(new RegExp(`\\\\(${names})(?![A-Za-z])\\*?`, "g"))) {
        let at = m.index + m[0].length;
        for (let n = 0; n < table[m[1]]; n++) {
          const gap = s.slice(at).match(/^\s*(\[[^\]]*\]\s*)*/)[0].length;
          if (s[at + gap] !== "{") break;
          at = braceEnd(s, at + gap);
        }
        hide(m.index, at);
      }
    }

    hideAll("lengths", /\\\\\s*\[[^\]\n]*\]/g); // \\[3mm] is a line gap
    hideAll("lengths", /\\(?:kern|mkern|hskip|vskip)\s*-?[\d.]+\s*[a-z]{2}/g);
    // Column specs only: hiding every \begin{…} would hide align* itself.
    hideAll("envSpec", /(?<=\\begin\{(?:array|tabular\*?|subarray|alignat\*?|alignedat|longtable|minipage)\})(\[[^\]]*\])?(\{[^}\n]*\})?/g);
    if (!off.has("subscript")) {
      const s = chars.join("");
      for (const m of s.matchAll(/_\s*\{/g)) hide(m.index, braceEnd(s, m.index + m[0].length - 1));
    }
    return chars.join("");
  }

  /** [from, to) of the inside of every maths region in a masked text. */
  function mathsRegions(masked) {
    const out = [];
    const open = /(?<!\\)(\$\$|\$)|\\\(|\\\[|\\begin\{(equation|align|alignat|gather|multline|eqnarray)(\*?)\}/g;
    let m;
    while ((m = open.exec(masked))) {
      const from = m.index + m[0].length;
      let close;
      if (m[1] === "$$") close = /(?<!\\)\$\$/g;
      else if (m[1] === "$") close = /(?<!\\)\$|\n[ \t]*\r?\n/g;
      else if (m[0] === "\\(") close = /\\\)/g;
      else if (m[0] === "\\[") {
        if (masked[m.index - 1] === "\\") continue; // \\[ is a line gap, not display maths
        close = /\\\]/g;
      } else close = new RegExp(`\\\\end\\{${m[2]}${m[3] ? "\\*" : ""}\\}`, "g");
      close.lastIndex = from;
      const c = close.exec(masked);
      if (!c || (m[1] === "$" && c[0] !== "$")) continue; // unclosed: not maths
      out.push([from, c.index]);
      open.lastIndex = c.index + c[0].length;
    }
    return out;
  }

  // ============================================================================
  // PUBLIC FUNCTIONS
  // ============================================================================

  /**
   * Write each unit typed as maths letters as a unit. Never adds or removes a line.
   *
   * @param {string} text
   * @param {{ units?: string[], off?: Set<string> }} [options] for plants only: other units, or guards left out
   * @returns {{ text: string, changes: Array<{unit:string, line:number, from:string, to:string}> }}
   *   `line` is 1-based, the same in the input and the output. With no change, `text` is the input string.
   */
  function mend(text, options = {}) {
    if (typeof text !== "string" || text === "") return { text, changes: [] };
    const units = options.units || UNITS;
    const off = options.off || new Set();
    const masked = mask(text, off);
    const names = [...units].sort((a, b) => b.length - a.length).join("|");
    const follower = off.has("follower") ? "" : FOLLOWER;
    const partial = off.has("partial") ? "" : `(?!${NEXT_UNIT})`;
    const re = new RegExp(`(?<number>${BEFORE})(?<gap>${SEP})(?<unit>${names})${follower}${partial}`, "g");

    const found = [];
    for (const [from, to] of mathsRegions(masked)) {
      const region = masked.slice(from, to);
      for (const m of region.matchAll(re)) {
        const { number, gap, unit } = m.groups;
        const at = m.index + number.length;
        if (!off.has("subscriptDigit") && /_\s*$/.test(region.slice(0, m.index))) continue;
        const after = region.slice(at + gap.length + unit.length);
        if (!off.has("equalsAfterSingle") && unit.length === 1 && /^[ \t]*=/.test(after)) continue;
        found.push({ start: from + at, end: from + at + gap.length + unit.length, unit });
      }
    }
    if (found.length === 0) return { text, changes: [] };

    found.sort((a, b) => a.start - b.start);
    let out = "";
    let last = 0;
    let line = 1;
    let counted = 0;
    const changes = found.map(({ start, end, unit }) => {
      for (; counted < start; counted++) if (text[counted] === "\n") line++;
      const to = `\\,\\mathrm{${unit}}`;
      out += text.slice(last, start) + to;
      last = end;
      return { unit, line, from: text.slice(start, end), to };
    });
    logDebug("mended", changes.length);
    return { text: out + text.slice(last), changes };
  }

  /**
   * The one note for a whole correction.
   *
   * @param {Array<{unit:string}>} changes as `mend` returns them
   * @returns {string} "" when nothing changed
   */
  function composeNote(changes) {
    if (!Array.isArray(changes) || changes.length === 0) return "";
    const units = [...new Set(changes.map((c) => c.unit))].join(", ");
    return changes.length === 1
      ? `A unit (${units}) was typed as maths letters and is now written as a unit. Check it is not a variable.`
      : `${changes.length} units (${units}) were typed as maths letters and are now written as units. This is the first. The PDF page view shows each one. Check none of them is a variable.`;
  }

  /** True when a note's words are `composeNote`'s. */
  const isNote = (words) => NOTE_PATTERN.test(String(words ?? ""));

  // ============================================================================
  // PUBLIC API
  // ============================================================================

  window.MathPixUnitMend = Object.freeze({
    UNITS,
    GUARDS,
    NOTE_PATTERN,
    mend,
    composeNote,
    isNote,
  });

  logInfo("MathPixUnitMend ready");
  // logError and logWarn are part of the standard block; this pure module has nothing to report with them.
  void logError;
  void logWarn;
})();
