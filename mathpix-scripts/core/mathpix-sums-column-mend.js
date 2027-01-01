/**
 * @fileoverview MathPix sums-column mend: a column of sums typed as several columns becomes one column
 * @module MathPixSumsColumnMend
 * @version 1.0.0 (AC-2: AC-1's measured rule)
 *
 * @description
 * A handwritten column of sums inside round brackets can come back as a grid, which a screen reader speaks as the
 * cells of a matrix. After an AI correction, code writes it as one column. Only the column letters and the `&`
 * signs change, so no line is added, moved or removed and every other character stays where it was.
 *
 * The rule: `\left(\begin{array}{..}` with two or more columns and two or more rows; every row full; every cell
 * after the first in its row begins with a plus or minus sign, at least one with a plus. Left alone: an array that
 * holds another array, an array of one row, square brackets or bars, and an array where every first cell is signed
 * as well (a matrix of signed entries).
 *
 * No text rule can tell every matrix from a column of sums, so the correction says what it changed, in one note.
 *
 * Every function here is pure: no DOM, no storage, no network.
 *
 * @see .claude/measurements/ac-1-what-the-correction-still-gets-wrong/report.md
 * @see .claude/measurements/ac-2-sums-column-and-two-warnings/report.md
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
      console.error(`[MathPixSumsColumnMend] ${message}`, ...args);
  }
  function logWarn(message, ...args) {
    if (shouldLog(LOG_LEVELS.WARN))
      console.warn(`[MathPixSumsColumnMend] ${message}`, ...args);
  }
  function logInfo(message, ...args) {
    if (shouldLog(LOG_LEVELS.INFO))
      console.log(`[MathPixSumsColumnMend] ${message}`, ...args);
  }
  function logDebug(message, ...args) {
    if (shouldLog(LOG_LEVELS.DEBUG))
      console.log(`[MathPixSumsColumnMend] ${message}`, ...args);
  }

  // ============================================================================
  // CONSTANTS
  // ============================================================================

  const ARRAY_IN_ROUND_BRACKETS =
    /\\left\(\s*\\begin\{array\}\{([clr]{2,})\}([\s\S]*?)\\end\{array\}\s*\\right\)/g;

  const ONE_COLUMN_SPEC = "c";
  const MINIMUM_ROWS = 2;
  const SIGNED = /^[+-]/;
  const PLUS = /^\+/;

  /** An ampersand that is an HTML entity, not a column separator. */
  const ENTITY_AT = /^&(?:lt|gt|amp);/;

  /** Text that is never maths to mend. Each match is blanked before the arrays are looked for. */
  const PROTECTED = Object.freeze([
    /```[\s\S]*?```/g,
    /`[^`\n]*`/g,
    /<!--[\s\S]*?-->/g,
    /&lt;!--[\s\S]*?--&gt;/g,
    /(?<!\\)%[^\r\n]*/g, // TeX comments
  ]);

  /** The note's two sentences, and the pattern that knows either of them. */
  const NOTE_PATTERN =
    /^(?:\d+ columns of sums were typed as several columns and are now one column each\. This is the first\. The (?:Compare|PDF page) view shows each one\. Check none of them is a matrix\.|A column of sums was typed as several columns and is now one column\. Check it is not a matrix\.)$/;

  // ============================================================================
  // HELPERS
  // ============================================================================

  /** The text with protected runs blanked. Line ends are kept, so offsets and lines hold. */
  function mask(text) {
    return PROTECTED.reduce(
      (masked, pattern) =>
        masked.replace(pattern, (run) => run.replace(/[^\r\n]/g, " ")),
      text,
    );
  }

  /**
   * The rows of an array body, each a list of trimmed cells, and where its `&` separators stand. Only `&` and
   * `\\` outside braces count. Rows with nothing in them are dropped.
   */
  function readBody(body) {
    const rows = [];
    const separators = [];
    let cells = [];
    let depth = 0;
    let cellStart = 0;

    const closeCell = (end) => cells.push(body.slice(cellStart, end).trim());
    const closeRow = (end) => {
      closeCell(end);
      if (cells.length > 1 || cells[0] !== "") rows.push(cells);
      cells = [];
    };

    for (let i = 0; i < body.length; i++) {
      const c = body[i];
      if (c === "\\") {
        if (body[i + 1] === "\\" && depth === 0) {
          closeRow(i);
          cellStart = i + 2;
        }
        i++;
      } else if (c === "{") {
        depth++;
      } else if (c === "}") {
        depth--;
      } else if (c === "&" && depth === 0 && !ENTITY_AT.test(body.slice(i, i + 5))) {
        closeCell(i);
        separators.push(i);
        cellStart = i + 1;
      }
    }
    closeRow(body.length);
    return { rows, separators };
  }

  function isColumnOfSums(rows, columns) {
    if (rows.length < MINIMUM_ROWS) return false;
    if (!rows.every((cells) => cells.length === columns)) return false;
    const later = rows.flatMap((cells) => cells.slice(1));
    if (!later.every((cell) => SIGNED.test(cell))) return false;
    if (!later.some((cell) => PLUS.test(cell))) return false;
    // A grid where the first cells are signed too is a matrix of signed entries.
    return !rows.every((cells) => SIGNED.test(cells[0]));
  }

  // ============================================================================
  // PUBLIC FUNCTIONS
  // ============================================================================

  /**
   * Make each column of sums one column. Never adds or removes a line.
   *
   * @param {string} text
   * @returns {{ text: string, changes: Array<{line:number, columns:number}> }}
   *   `line` is the 1-based line the array opens on. With no change, `text` is the input string.
   */
  function mend(text) {
    if (typeof text !== "string" || text === "") return { text, changes: [] };

    const masked = mask(text);
    const edits = [];
    const changes = [];
    for (const m of masked.matchAll(ARRAY_IN_ROUND_BRACKETS)) {
      const [whole, spec, body] = m;
      if (body.includes("\\begin{")) continue;
      const { rows, separators } = readBody(body);
      if (!isColumnOfSums(rows, spec.length)) continue;

      const specStart = m.index + whole.indexOf("\\begin{array}{") + "\\begin{array}{".length;
      const bodyStart = specStart + spec.length + 1;
      edits.push({ start: specStart, end: specStart + spec.length, to: ONE_COLUMN_SPEC });
      separators.forEach((at) => edits.push({ start: bodyStart + at, end: bodyStart + at + 1, to: "" }));
      changes.push({ line: text.slice(0, specStart).split("\n").length, columns: spec.length });
    }
    if (changes.length === 0) return { text, changes };

    let out = "";
    let last = 0;
    for (const { start, end, to } of edits) {
      out += text.slice(last, start) + to;
      last = end;
    }
    logDebug("mended", changes.length);
    return { text: out + text.slice(last), changes };
  }

  /**
   * The one note for a whole correction.
   *
   * @param {Array} changes as `mend` returns them
   * @returns {string} "" when nothing changed
   */
  function composeNote(changes) {
    if (!Array.isArray(changes) || changes.length === 0) return "";
    return changes.length === 1
      ? "A column of sums was typed as several columns and is now one column. Check it is not a matrix."
      : `${changes.length} columns of sums were typed as several columns and are now one column each. This is the first. The PDF page view shows each one. Check none of them is a matrix.`;
  }

  /** True when a note's words are `composeNote`'s. */
  const isNote = (words) => NOTE_PATTERN.test(String(words ?? ""));

  // ============================================================================
  // PUBLIC API
  // ============================================================================

  window.MathPixSumsColumnMend = Object.freeze({
    NOTE_PATTERN,
    mend,
    composeNote,
    isNote,
  });

  logInfo("MathPixSumsColumnMend ready");
  // logError and logWarn are part of the standard block; this pure module has nothing to report with them.
  void logError;
  void logWarn;
})();
