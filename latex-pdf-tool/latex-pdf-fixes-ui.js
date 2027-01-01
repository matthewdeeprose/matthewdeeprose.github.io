/**
 * ═══════════════════════════════════════════════════════════════════════════
 * LATEX PDF TOOL — "Fix this for me" on the page (window.LatexPdfFixesUI), roadmap 4.28
 * ═══════════════════════════════════════════════════════════════════════════
 *
 * A finding that carries an `edit` (roadmap 4.27; the main file of an article
 * only) can be fixed IN A COPY. The person's own text (state.tex) is never
 * changed. Two ways in, one state:
 *
 *   A  a button in the finding's own list item ("Fix this in a copy")
 *   C  one button above the list ("Fix the N problems that have an automatic fix")
 *
 * The state is one Map of switched-on edits, keyed by LatexPdfFixes.editKey, so
 * equal edits shared by several findings are one entry. A changes one entry, C
 * changes every entry. The copy the page builds from, the note beside the
 * download and the changed .tex all read it (latex-pdf-pictures-ui.js
 * effectiveCopy, through switchedOn()).
 *
 * The edits themselves are applied by LatexPdfFixes.applyEdits (pure). That
 * refuses an edit whose line no longer reads as the checker saw it, and the
 * second of two different edits on one line. Nothing here edits text.
 *
 * ANNOUNCEMENTS (AGENTS.md § Announcements). NO LIVE REGION IS CREATED HERE
 * AND NOTHING HERE IS A TOAST. One polite sentence for each press, through
 * window.accessibilityHelpers resolved at call time:
 *   A on   "Fixed in a copy: line 12."          A off  "Fix undone: line 12."
 *   C on   "3 fixes made in a copy. Your file is not changed."
 *   C off  "Automatic fixes undone."
 * The items and both buttons are updated in place and say nothing themselves.
 *
 * FOCUS. The pressed button keeps focus, stays enabled and changes its name.
 * Nothing is disabled, removed or re-created by a press.
 *
 * Architecture: IIFE with a window global, no import/export.
 * ═══════════════════════════════════════════════════════════════════════════
 */

window.LatexPdfFixesUI = (function () {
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
    if (shouldLog(LOG_LEVELS.ERROR)) console.error("[LatexPdfFixesUI]", message, ...args);
  }
  function logWarn(message, ...args) {
    if (shouldLog(LOG_LEVELS.WARN)) console.warn("[LatexPdfFixesUI]", message, ...args);
  }
  function logInfo(message, ...args) {
    if (shouldLog(LOG_LEVELS.INFO)) console.log("[LatexPdfFixesUI]", message, ...args);
  }
  function logDebug(message, ...args) {
    if (shouldLog(LOG_LEVELS.DEBUG)) console.log("[LatexPdfFixesUI]", message, ...args);
  }

  // ── Constants ─────────────────────────────────────────────────────────────
  const IDS = Object.freeze({ ALL: "latex-pdf-fixall", ALL_BTN: "latex-pdf-fixall-btn" });
  const WORDS = Object.freeze({
    FIX: "Fix this in a copy",
    UNDO: "Undo this fix",
    FIXED: "Fixed in a copy.",
    UNDO_ALL: "Undo all automatic fixes",
    LINE_REMOVED: "(line removed)",
    NO_LINE: "(no line here)",
    ADDED_ABOVE: "added on a new line above this one",
    NOT_CHANGED: "Your file is not changed.",
  });

  // ── State ─────────────────────────────────────────────────────────────────
  const on = new Map(); // edit key -> edit, in the order switched on
  let items = []; // one entry for each finding that carries an edit
  let counter = 0;

  // ── Small helpers ─────────────────────────────────────────────────────────
  function el(tag, attrs, children) {
    const node = document.createElement(tag);
    Object.keys(attrs || {}).forEach(function (key) {
      if (key === "text") node.textContent = attrs[key];
      else if (key === "class") node.className = attrs[key];
      else node.setAttribute(key, attrs[key]);
    });
    (children || []).forEach(function (child) {
      if (child) node.appendChild(typeof child === "string" ? document.createTextNode(child) : child);
    });
    return node;
  }

  function fixes() {
    return window.LatexPdfFixes;
  }

  /** The source the fixes are made on: the person's text with confirmed alt text, read at press time. */
  function baseSource() {
    const pictures = window.LatexPdfPicturesUI;
    return pictures && typeof pictures.altOnlySource === "function" ? pictures.altOnlySource() : "";
  }

  /** One polite sentence through the shared announcer, resolved when it is needed. Never a toast. */
  function say(message) {
    const announcer = window.accessibilityHelpers;
    if (announcer && typeof announcer.announce === "function") announcer.announce(message, "polite");
  }

  function plural(n, one, many) {
    return n + " " + (n === 1 ? one : many);
  }

  /** The edits switched on, in the order they were switched on. */
  function switchedOn() {
    return Array.from(on.values());
  }

  /** What applying the switched-on edits (and optionally one more) to the base source gives. */
  function trial(extra) {
    const edits = switchedOn();
    if (extra) edits.push(extra);
    return fixes().applyEdits(baseSource(), edits);
  }

  function refusalOf(result, key) {
    return result.refused.filter(function (r) {
      return r.key === key;
    })[0];
  }

  // ── One finding's item ────────────────────────────────────────────────────
  /**
   * Adds the "Fix this in a copy" button and its before-and-after lines to a
   * finding's list item, when the finding carries an edit this page can apply.
   *
   * @param {HTMLElement} li - the finding's list item
   * @param {{line:number, edit?:object}} finding
   */
  function decorate(li, finding) {
    const F = fixes();
    if (!F || !F.isEdit(finding.edit)) return;
    counter += 1;
    const base = "latex-pdf-fix-" + counter;
    const button = el("button", { type: "button", id: base + "-btn", class: "latex-pdf-fix-btn" });
    const detail = el("div", { id: base + "-detail", class: "latex-pdf-fix-detail", hidden: "" });
    // 2.13: the checker may send one change for two problems on a line; each item then says so (filled by refresh).
    const shared = el("p", { id: base + "-shared", class: "latex-pdf-help latex-pdf-fix-shared", hidden: "" });
    const item = { finding: finding, edit: finding.edit, key: F.editKey(finding.edit), button: button, detail: detail, shared: shared };
    button.addEventListener("click", function () {
      onItemPressed(item);
    });
    li.appendChild(el("div", { class: "latex-pdf-fix" }, [button, shared, detail]));
    items.push(item);
    paintItem(item, null);
  }

  /** The plain-words status and the before and after lines for one item, written into its own detail area. */
  function paintItem(item, result) {
    const F = fixes();
    const line = item.finding.line;
    const isOn = on.has(item.key);
    item.button.textContent = (isOn ? WORDS.UNDO : WORDS.FIX) + " (line " + line + ")";
    item.detail.textContent = "";

    const applied = Boolean(result) && result.applied.some(function (a) {
      return a.key === item.key;
    });
    const refused = result ? refusalOf(result, item.key) : null;
    if (!applied && !refused) {
      item.detail.hidden = true;
      return;
    }
    item.detail.hidden = false;
    if (refused) {
      item.detail.appendChild(el("p", { class: "latex-pdf-fix-status", text: F.reasonSentence(refused.reason) }));
      return;
    }
    const edit = item.edit;
    item.detail.appendChild(el("p", { class: "latex-pdf-fix-status", text: WORDS.FIXED }));
    if (edit.op === F.OP.INSERT_BEFORE) {
      item.detail.appendChild(beforeAfter("Before:", null, WORDS.NO_LINE));
      item.detail.appendChild(beforeAfter("After:", edit.replacement, WORDS.ADDED_ABOVE));
    } else {
      item.detail.appendChild(beforeAfter("Before:", edit.text, ""));
      item.detail.appendChild(edit.op === F.OP.DELETE ? beforeAfter("After:", null, WORDS.LINE_REMOVED) : beforeAfter("After:", edit.replacement, ""));
    }
  }

  /**
   * "Before: `line`" as text, so the change is marked in words and never by colour alone.
   * The label is normal weight and the VALUE is bold (4.30, D-188): the `<code>` line, or the words themselves where there is no code.
   * Words that come after a code line only describe where it went, so they stay normal weight.
   */
  function beforeAfter(label, code, words) {
    const p = el("p", { class: "latex-pdf-fix-line" }, [label + " "]);
    if (code !== null) {
      p.appendChild(el("strong", {}, [el("code", { text: code })]));
      if (words) p.appendChild(document.createTextNode(" " + words));
    } else if (words) {
      p.appendChild(el("strong", { text: words }));
    }
    return p;
  }

  // ── Presses ───────────────────────────────────────────────────────────────
  function onItemPressed(item) {
    const line = item.finding.line;
    if (on.has(item.key)) {
      on.delete(item.key);
      refresh();
      say("Fix undone: line " + line + ".");
      return;
    }
    const attempt = trial(item.edit);
    const refused = refusalOf(attempt, item.key);
    if (refused) {
      // Not switched on: the item says why, and the one announcement says so too.
      refresh({ show: item });
      say("Not fixed: line " + line + ". " + fixes().reasonSentence(refused.reason));
      return;
    }
    on.set(item.key, item.edit);
    refresh();
    say("Fixed in a copy: line " + line + ".");
  }

  function onAllPressed() {
    if (allFixed()) {
      on.clear();
      refresh();
      say("Automatic fixes undone.");
      return;
    }
    // Every fix switched on, exactly as pressing each button would: an edit that cannot be made is left off.
    const wanted = new Map(on);
    items.forEach(function (item) {
      if (!wanted.has(item.key)) wanted.set(item.key, item.edit);
    });
    const result = fixes().applyEdits(baseSource(), Array.from(wanted.values()));
    result.refused.forEach(function (r) {
      wanted.delete(r.key);
    });
    on.clear();
    wanted.forEach(function (edit, key) {
      on.set(key, edit);
    });
    refresh();
    const done = counts().applied;
    say(done > 0 ? plural(done, "fix", "fixes") + " made in a copy. " + WORDS.NOT_CHANGED : "No fixes could be made in a copy. " + WORDS.NOT_CHANGED);
  }

  // ── Counting, and the C button's name ─────────────────────────────────────
  /** One entry for each distinct change (2.13: two problems with one change are one change). */
  function changes() {
    const seen = new Set();
    return items.filter(function (item) {
      if (seen.has(item.key)) return false;
      seen.add(item.key);
      return true;
    });
  }

  function paintShared(item) {
    const others = items.filter(function (other) {
      return other !== item && other.key === item.key;
    }).length;
    item.shared.hidden = others === 0;
    item.shared.textContent = others === 0 ? "" : "This change also fixes the other " + (others === 1 ? "problem" : others + " problems") + " on line " + item.finding.line + ".";
  }

  /** The applied, blocked and remaining changes, from what applying the switched-on edits does right now. */
  function counts() {
    const result = trial(null);
    const appliedKeys = new Set(
      result.applied.map(function (a) {
        return a.key;
      }),
    );
    // A switched-off fix that cannot be made if it were switched on now, and the reason (one trial for each distinct edit).
    const blockedWhy = new Map();
    items.forEach(function (item) {
      if (appliedKeys.has(item.key) || on.has(item.key) || blockedWhy.has(item.key)) return;
      const refused = refusalOf(trial(item.edit), item.key);
      if (refused) blockedWhy.set(item.key, refused.reason);
    });
    let applied = 0;
    let blocked = 0;
    const distinct = changes();
    distinct.forEach(function (item) {
      if (appliedKeys.has(item.key)) applied += 1;
      else if (blockedWhy.has(item.key)) blocked += 1;
    });
    // 2.18: what a press of the one button would make, on top of what is made: a fix that cannot be made is not counted.
    const wanted = new Map(on);
    distinct.forEach(function (item) {
      if (!wanted.has(item.key)) wanted.set(item.key, item.edit);
    });
    const makeable = new Set(
      fixes().applyEdits(baseSource(), Array.from(wanted.values())).applied
        .map(function (a) {
          return a.key;
        })
        .filter(function (key) {
          return !appliedKeys.has(key);
        }),
    );
    return { total: distinct.length, applied: applied, blocked: blocked, remaining: makeable.size, makeable: makeable, result: result, blockedWhy: blockedWhy };
  }

  /** How many changes the page can still make (2.18). The number on the one button, and in "What your file needs". */
  function fixable() {
    return items.length > 0 && fixes() ? counts().remaining : 0;
  }

  /** Each card with a change still to make says so beside its group label (2.18). Removed when it is made. */
  function paintCardLabels(makeable) {
    const cards = new Map();
    items.forEach(function (item) {
      const card = item.button.closest(".latex-pdf-rule");
      if (card) cards.set(card, cards.get(card) || makeable.has(item.key));
    });
    cards.forEach(function (can, card) {
      const label = card.querySelector(".latex-pdf-chip-fix");
      if (!can) {
        if (label) label.remove();
        return;
      }
      if (label) return;
      const head = card.querySelector(".latex-pdf-finding-head");
      if (!head) return;
      const chip = el("span", { class: "latex-pdf-chip latex-pdf-chip-fix" }, [el("span", { "aria-hidden": "true", "data-icon": "wrench" }), "The page can fix this"]);
      head.insertBefore(chip, head.querySelector("h3"));
      if (window.IconLibrary && typeof window.IconLibrary.populateIcons === "function") window.IconLibrary.populateIcons(chip);
    });
  }

  function allFixed() {
    const c = counts();
    return c.applied > 0 && c.remaining === 0;
  }

  function allName(c) {
    if (c.applied === 0) return c.remaining === 1 ? "Fix the problem that has an automatic fix" : "Fix the " + c.remaining + " problems that have an automatic fix";
    if (c.remaining === 0) return WORDS.UNDO_ALL;
    return "Fix the remaining " + c.remaining;
  }

  /**
   * Brings every item and the C button into line with the state. Says nothing:
   * only a press speaks, once. `options.show` is an item whose refusal is to be
   * shown although it was not switched on.
   */
  function refresh(options) {
    const F = fixes();
    const all = document.getElementById(IDS.ALL);
    const button = document.getElementById(IDS.ALL_BTN);
    if (!F) return;
    const c = counts();
    const shown = options && options.show;
    items.forEach(function (item) {
      paintShared(item);
      paintItem(item, c.result);
      // A switched-off item whose fix cannot be made says why, in its own item.
      const why = c.blockedWhy.get(item.key);
      if (why && (item === shown || on.size > 0)) {
        item.detail.hidden = false;
        item.detail.textContent = "";
        item.detail.appendChild(el("p", { class: "latex-pdf-fix-status", text: F.reasonSentence(why) }));
      }
    });
    paintCardLabels(c.makeable);
    if (all) all.hidden = items.length === 0 || (c.applied === 0 && c.remaining === 0); // nothing the page can make
    if (button) button.textContent = allName(c);
    const pictures = window.LatexPdfPicturesUI;
    if (pictures && typeof pictures.updateStale === "function") pictures.updateStale();
    if (pictures && typeof pictures.renderReadinessOnly === "function") pictures.renderReadinessOnly(); // 2.18: step 4's "Left:" follows the fixes
  }

  /** A new findings list: nothing is switched on and no item is known. */
  function reset() {
    on.clear();
    items = [];
    const all = document.getElementById(IDS.ALL);
    if (all) all.hidden = true;
  }

  function init() {
    const button = document.getElementById(IDS.ALL_BTN);
    if (button && !button.dataset.fixesWired) {
      button.dataset.fixesWired = "true";
      button.addEventListener("click", onAllPressed);
    }
  }

  if (document.readyState === "loading") document.addEventListener("DOMContentLoaded", init);
  else init();

  logDebug("Fixes UI loaded");

  return {
    decorate: decorate,
    refresh: refresh,
    reset: reset,
    switchedOn: switchedOn,
    fixable: fixable,
    count:function () {
      return items.length;
    },
  };
})();
