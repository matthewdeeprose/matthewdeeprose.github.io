/**
 * ═══════════════════════════════════════════════════════════════════════════
 * LATEX PDF TOOL — fixes in a copy (window.LatexPdfFixes), roadmap 4.28
 * ═══════════════════════════════════════════════════════════════════════════
 *
 * Pure: no DOM, no network. Applies the automatic fixes the checker offered
 * (a finding's `edit`, roadmap 4.27) to a COPY of the person's source and says,
 * for every edit, whether it was applied or refused and why. The string passed
 * in is never changed.
 *
 *   edit: { op: "delete" | "replace" | "insert-before", line, text, replacement }
 *
 * Rules (the same refusal pattern as LatexPdfDrafts.applyConfirmedAlts):
 *   - an edit is applied only when its line still reads exactly as `text`
 *   - equal edits (same op, line and replacement) are applied once
 *   - two different edits on one line: the first is applied, the second refused
 *     (never merged), 4.27's disagreement 4
 *   - edits are applied bottom-up, so an insert above a delete cannot shift it
 *   - every line keeps its own line ending
 *
 * Architecture: IIFE with a window global, no import/export.
 * ═══════════════════════════════════════════════════════════════════════════
 */

window.LatexPdfFixes = (function () {
  "use strict";

  // ── Logging (British spelling) ────────────────────────────────────────────
  const LOG_LEVELS = { ERROR: 0, WARN: 1, INFO: 2, DEBUG: 3 };
  const DEFAULT_LOG_LEVEL = LOG_LEVELS.WARN;
  const ENABLE_ALL_LOGGING = false;
  const DISABLE_ALL_LOGGING = false;

  function shouldLog(level) {
    if (DISABLE_ALL_LOGGING) return false;
    if (ENABLE_ALL_LOGGING) return true;
    return level <= DEFAULT_LOG_LEVEL;
  }
  function logError(message, ...args) {
    if (shouldLog(LOG_LEVELS.ERROR)) console.error("[LatexPdfFixes]", message, ...args);
  }
  function logWarn(message, ...args) {
    if (shouldLog(LOG_LEVELS.WARN)) console.warn("[LatexPdfFixes]", message, ...args);
  }
  function logInfo(message, ...args) {
    if (shouldLog(LOG_LEVELS.INFO)) console.log("[LatexPdfFixes]", message, ...args);
  }
  function logDebug(message, ...args) {
    if (shouldLog(LOG_LEVELS.DEBUG)) console.log("[LatexPdfFixes]", message, ...args);
  }

  // ── Constants ─────────────────────────────────────────────────────────────
  const OP = Object.freeze({ DELETE: "delete", REPLACE: "replace", INSERT_BEFORE: "insert-before" });
  const REASON = Object.freeze({
    TEXT_CHANGED: "text-changed",
    SAME_LINE: "same-line",
    NO_SUCH_LINE: "no-such-line",
    BAD_EDIT: "bad-edit",
  });
  const DEFAULT_LINE_ENDING = "\n";
  const KEY_SEPARATOR = "\u0000";

  /** What a refused fix says in the finding's own item, in plain words. */
  const REASON_SENTENCE = Object.freeze({
    "text-changed": "This fix was not made, because the line no longer reads as the check saw it. Check again.",
    "same-line": "Fix the other problem on this line first, then check again.",
    "no-such-line": "This fix was not made, because the line is no longer in the file. Check again.",
    "bad-edit": "This fix was not made, because the check's fix was not complete.",
  });

  function reasonSentence(reason) {
    return Object.prototype.hasOwnProperty.call(REASON_SENTENCE, reason) ? REASON_SENTENCE[reason] : REASON_SENTENCE[REASON.BAD_EDIT];
  }

  /** True for a finding's `edit` this file can apply. */
  function isEdit(edit) {
    if (!edit || typeof edit !== "object") return false;
    if (edit.op !== OP.DELETE && edit.op !== OP.REPLACE && edit.op !== OP.INSERT_BEFORE) return false;
    if (!Number.isInteger(edit.line) || edit.line < 1) return false;
    if (typeof edit.text !== "string") return false;
    if (edit.op !== OP.DELETE && typeof edit.replacement !== "string") return false;
    return true;
  }

  /** The identity of an edit: equal edits (same op, line and replacement) share it. */
  function editKey(edit) {
    return [edit.op, edit.line, edit.replacement === undefined ? "" : edit.replacement].join(KEY_SEPARATOR);
  }

  /** The line ending to use for a new line: the file's own first one, or a line feed. */
  function firstEnding(parts) {
    return parts.length > 1 ? parts[1] : DEFAULT_LINE_ENDING;
  }

  /**
   * A copy of the source with the edits applied.
   *
   * @param {string} sourceText
   * @param {Array<{op:string,line:number,text:string,replacement?:string}>} edits - line is 1-based
   * @returns {{source:string, applied:Array<{key:string,op:string,line:number,before:string,after:string|null}>,
   *            refused:Array<{key:string,op:string,line:number,reason:string,text:string}>}}
   */
  function applyEdits(sourceText, edits) {
    const original = String(sourceText == null ? "" : sourceText);
    const list = Array.isArray(edits) ? edits : [];
    const result = { source: original, applied: [], refused: [] };
    if (list.length === 0) return result;

    // Even indexes are lines, odd indexes the line endings between them.
    const parts = original.split(/(\r\n|\r|\n)/);
    const lineCount = Math.floor(parts.length / 2) + 1;
    const ending = firstEnding(parts);

    const seen = new Set();
    const accepted = []; // in input order, each already checked against its line
    const claimed = new Map(); // line -> the key of the edit that holds it

    list.forEach(function (edit) {
      if (!isEdit(edit)) {
        result.refused.push({ key: "", op: String(edit && edit.op), line: Number(edit && edit.line), reason: REASON.BAD_EDIT, text: "" });
        return;
      }
      const key = editKey(edit);
      if (seen.has(key)) return; // an equal edit is applied once
      seen.add(key);

      if (edit.line > lineCount) {
        result.refused.push({ key: key, op: edit.op, line: edit.line, reason: REASON.NO_SUCH_LINE, text: edit.text });
        return;
      }
      const current = parts[(edit.line - 1) * 2];
      if (current !== edit.text) {
        result.refused.push({ key: key, op: edit.op, line: edit.line, reason: REASON.TEXT_CHANGED, text: edit.text });
        return;
      }
      if (claimed.has(edit.line)) {
        result.refused.push({ key: key, op: edit.op, line: edit.line, reason: REASON.SAME_LINE, text: edit.text });
        return;
      }
      claimed.set(edit.line, key);
      accepted.push(edit);
    });

    // Bottom-up, so changing a line cannot move one that has still to be changed.
    accepted
      .slice()
      .sort(function (a, b) {
        return b.line - a.line;
      })
      .forEach(function (edit) {
        const index = (edit.line - 1) * 2;
        if (edit.op === OP.REPLACE) {
          parts[index] = edit.replacement;
        } else if (edit.op === OP.INSERT_BEFORE) {
          parts[index] = edit.replacement + (index + 1 < parts.length ? parts[index + 1] : ending) + parts[index];
        } else if (index + 1 < parts.length) {
          parts.splice(index, 2); // the line and its own ending
        } else if (index > 0) {
          parts.splice(index - 1, 2); // the last line has no ending: take the one before it
        } else {
          parts[index] = "";
        }
      });

    accepted
      .slice()
      .sort(function (a, b) {
        return a.line - b.line;
      })
      .forEach(function (edit) {
        result.applied.push({
          key: editKey(edit),
          op: edit.op,
          line: edit.line,
          before: edit.text,
          after: edit.op === OP.DELETE ? null : edit.replacement,
        });
      });

    result.source = parts.join("");
    result.refused.sort(function (a, b) {
      return a.line - b.line;
    });
    return result;
  }

  /** The file name offered for a copy that holds fixes: "paper.tex" gives "paper-fixed.tex". */
  function fixedTexName(texName) {
    const last = String(texName || "").split(/[\\/]/).pop();
    const base = last.replace(/\.tex$/i, "");
    return (base || "document") + "-fixed.tex";
  }

  logDebug("Fixes loaded");

  return {
    OP: OP,
    REASON: REASON,
    isEdit: isEdit,
    editKey: editKey,
    reasonSentence: reasonSentence,
    applyEdits: applyEdits,
    fixedTexName: fixedTexName,
  };
})();
