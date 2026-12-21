/**
 * ═══════════════════════════════════════════════════════════════════════════
 * LaTeX PDF tool: fix the maths in a PDF made by Word, on the page (roadmap 8.12; D-271, D-274)
 * ═══════════════════════════════════════════════════════════════════════════
 *
 * A person chooses a Word PDF (tags on). The tested Python (latex-pdf-tool/python/) runs in a Web Worker through
 * Pyodide and gives each Word equation MathML tags with their own glyphs. The PDF never leaves the computer, and this
 * needs no sign-in and no service.
 *
 * THE QUALITY BAR. Before a download is offered the page renders every page of the original and of the fixed copy
 * with pdf.js at one fixed scale and REFUSES unless every pixel is equal. It also refuses on any leafcheck fault or any
 * consistency difference reported by the worker (a wrong glyph on a leaf leaves the drawing unchanged, so only
 * leafcheck can see it). A refusal offers no file and says why in plain words.
 *
 * ANNOUNCEMENTS. One for the start and one for the end, through the shared announcer (the say() pattern of
 * latex-pdf-ui.js). The status line and the result are plain text, not live regions; no region is created here
 * (AGENTS.md § Announcements).
 *
 * FOCUS. The button stays enabled and carries aria-busy during a run, with a re-entry flag. When the run ends, focus
 * moves to the result heading, which says whether the file was fixed, refused or had nothing to fix.
 *
 * TEST HOOK. Under ?dev=1 only, window.LatexPdfWordMaths._plant(spec) damages the NEXT run before the checks:
 * { kind: "drawing" } moves one glyph, { kind: "leaf", equation: N } swaps two leaves' glyphs.
 *
 * Architecture: IIFE with a window global, no import/export. Load it before the page's other latex-pdf scripts.
 * ═══════════════════════════════════════════════════════════════════════════
 */

window.LatexPdfWordMaths = (function () {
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
    if (shouldLog(LOG_LEVELS.ERROR)) console.error("[LatexPdfWordMaths]", message, ...args);
  }
  function logWarn(message, ...args) {
    if (shouldLog(LOG_LEVELS.WARN)) console.warn("[LatexPdfWordMaths]", message, ...args);
  }
  function logInfo(message, ...args) {
    if (shouldLog(LOG_LEVELS.INFO)) console.log("[LatexPdfWordMaths]", message, ...args);
  }
  function logDebug(message, ...args) {
    if (shouldLog(LOG_LEVELS.DEBUG)) console.log("[LatexPdfWordMaths]", message, ...args);
  }

  const IDS = Object.freeze({
    FILE: "latex-pdf-wm-file",
    BUTTON: "latex-pdf-wm-btn",
    STATUS: "latex-pdf-wm-status",
    RESULT: "latex-pdf-wm-result",
    HEADING: "latex-pdf-wm-result-heading",
    TEXT: "latex-pdf-wm-result-text",
    COUNTS: "latex-pdf-wm-counts",
    ACTIONS: "latex-pdf-wm-actions",
    LINK: "latex-pdf-wm-download",
  });

  // pdf.js 3.11.174 is already on the page (tools.html); its worker comes from the same CDN build.
  const PDFJS_WORKER_URL = "https://cdnjs.cloudflare.com/ajax/libs/pdf.js/3.11.174/pdf.worker.min.js";
  const RENDER_SCALE = 2; // one fixed scale for both files; a 3 pt move is several pixels at this scale
  const OUTPUT_SUFFIX = "-maths-tagged.pdf";
  const PDF_MIME = "application/pdf";
  const WORKER_FILE = "latex-pdf-wordmaths-worker.js";
  const DEV_FLAG_KEY = "dev-test-harnesses";

  const OUTCOME = Object.freeze({ FIXED: "fixed", REFUSED: "refused", NO_MATHS: "no-maths", NO_FILE: "no-file" });

  // The worker script sits beside this one.
  const WORKER_URL = document.currentScript ? new URL(WORKER_FILE, document.currentScript.src).href : WORKER_FILE;

  let worker = null;
  let running = false;
  let runSeq = 0;
  let blobUrl = null;
  let nextPlant = null;
  let lastOutcome = null;

  function byId(id) {
    return document.getElementById(id);
  }

  function say(message) {
    const announcer = window.accessibilityHelpers;
    if (announcer && typeof announcer.announce === "function") announcer.announce(message, "polite");
  }

  function setText(id, text) {
    const node = byId(id);
    if (node) node.textContent = text;
  }

  function plural(n, one, many) {
    return n + " " + (n === 1 ? one : many);
  }

  /** The dev flag, read the way tools.html's loader reads it: ?dev=0 wins, then ?dev / ?test, then the stored flag. */
  function devEnabled() {
    const params = new URLSearchParams(location.search);
    if (params.get("dev") === "0") return false;
    if (params.has("dev") || params.has("test")) return true;
    try {
      return localStorage.getItem(DEV_FLAG_KEY) === "true";
    } catch (error) {
      return false;
    }
  }

  // ── The worker ────────────────────────────────────────────────────────────
  function getWorker() {
    if (!worker) worker = new Worker(WORKER_URL);
    return worker;
  }

  /** Runs the worker on a copy of the bytes. Resolves with its result; rejects with its message. */
  function runWorker(bytes, plant, onStage) {
    return new Promise(function (resolve, reject) {
      const w = getWorker();
      const id = ++runSeq;
      function handle(event) {
        const msg = event.data || {};
        if (msg.id !== id) return;
        if (msg.type === "stage") return onStage(msg.text);
        w.removeEventListener("message", handle);
        w.removeEventListener("error", fail);
        if (msg.type === "done") resolve(msg.result);
        else reject(new Error(msg.message || "The worker stopped"));
      }
      function fail(event) {
        w.removeEventListener("message", handle);
        w.removeEventListener("error", fail);
        worker = null; // a worker that threw is not reused
        reject(new Error(event.message || "The worker could not start"));
      }
      w.addEventListener("message", handle);
      w.addEventListener("error", fail);
      const copy = bytes.slice().buffer;
      w.postMessage({ type: "run", id: id, pdf: copy, plant: plant }, [copy]);
    });
  }

  // ── The pixel check ───────────────────────────────────────────────────────
  function pdfLib() {
    const lib = window.pdfjsLib;
    if (!lib) throw new Error("The PDF viewer library did not load");
    if (lib.GlobalWorkerOptions && !lib.GlobalWorkerOptions.workerSrc) lib.GlobalWorkerOptions.workerSrc = PDFJS_WORKER_URL;
    return lib;
  }

  async function renderPixels(pdfPage) {
    const viewport = pdfPage.getViewport({ scale: RENDER_SCALE });
    const canvas = document.createElement("canvas");
    canvas.width = Math.ceil(viewport.width);
    canvas.height = Math.ceil(viewport.height);
    const context = canvas.getContext("2d", { willReadFrequently: true });
    await pdfPage.render({ canvasContext: context, viewport: viewport }).promise;
    return context.getImageData(0, 0, canvas.width, canvas.height);
  }

  function countDifferingPixels(a, b) {
    if (a.width !== b.width || a.height !== b.height) return Math.max(a.width * a.height, b.width * b.height);
    const x = a.data;
    const y = b.data;
    let differing = 0;
    for (let i = 0; i < x.length; i += 4) {
      if (x[i] !== y[i] || x[i + 1] !== y[i + 1] || x[i + 2] !== y[i + 2] || x[i + 3] !== y[i + 3]) differing++;
    }
    return differing;
  }

  /**
   * Renders every page of both files, one pair at a time, and counts the pixels that differ.
   * @returns {Promise<{pages: number, pagesOut: number, differing: number, firstPage: number|null}>}
   */
  async function comparePages(originalBytes, fixedBytes) {
    const lib = pdfLib();
    const before = await lib.getDocument({ data: originalBytes.slice() }).promise;
    const after = await lib.getDocument({ data: fixedBytes.slice() }).promise;
    const result = { pages: before.numPages, pagesOut: after.numPages, differing: 0, firstPage: null };
    if (before.numPages !== after.numPages) return result;
    for (let n = 1; n <= before.numPages; n++) {
      const differing = countDifferingPixels(await renderPixels(await before.getPage(n)), await renderPixels(await after.getPage(n)));
      if (differing > 0 && result.firstPage === null) result.firstPage = n;
      result.differing += differing;
    }
    return result;
  }

  // ── The decision ──────────────────────────────────────────────────────────
  /** @returns {string[]} the reasons to refuse, in plain words; empty means the fixed copy may be offered */
  function refusalReasons(result, compare) {
    const reasons = [];
    if (compare.pages !== compare.pagesOut) {
      reasons.push("The fixed copy has " + plural(compare.pagesOut, "page", "pages") + " and your original has " + compare.pages + ".");
    } else if (compare.differing > 0) {
      reasons.push(
        "The fixed copy does not look exactly the same as your original: " + plural(compare.differing, "pixel differs", "pixels differ") + ", first on page " + compare.firstPage + ".",
      );
    }
    if (result.faults > 0) reasons.push("A check on the maths tags found " + plural(result.faults, "problem", "problems") + ".");
    if (!result.consistent) reasons.push("The tags and the page content do not agree with each other.");
    return reasons;
  }

  // ── The result ────────────────────────────────────────────────────────────
  function releaseBlob() {
    if (blobUrl) URL.revokeObjectURL(blobUrl);
    blobUrl = null;
  }

  function outputName(originalName) {
    return (originalName || "document").replace(/\.pdf$/i, "") + OUTPUT_SUFFIX;
  }

  function showResult(outcome, heading, text, counts, link) {
    lastOutcome = outcome;
    setText(IDS.HEADING, heading);
    setText(IDS.TEXT, text);
    setText(IDS.COUNTS, counts || "");
    const countsNode = byId(IDS.COUNTS);
    if (countsNode) countsNode.hidden = !counts;
    const actions = byId(IDS.ACTIONS);
    const anchor = byId(IDS.LINK);
    if (actions) actions.hidden = !link;
    if (anchor) {
      if (link) {
        anchor.href = link.href;
        anchor.setAttribute("download", link.name);
        anchor.textContent = "";
        const label = document.createElement("span");
        label.textContent = "Download " + link.name;
        anchor.appendChild(label);
      } else {
        anchor.removeAttribute("href");
        anchor.removeAttribute("download");
        anchor.textContent = "";
      }
    }
    const result = byId(IDS.RESULT);
    if (result) result.hidden = false;
    logInfo("Outcome", outcome);
  }

  function finish(announcement) {
    const heading = byId(IDS.HEADING);
    if (heading) heading.focus();
    say(announcement);
  }

  // ── A run ─────────────────────────────────────────────────────────────────
  async function fix(file) {
    if (running) return null; // re-entry: the button stays enabled, so a second press is ignored, not queued
    running = true;
    const button = byId(IDS.BUTTON);
    if (button) button.setAttribute("aria-busy", "true");
    releaseBlob();
    const plant = nextPlant;
    nextPlant = null;
    say("Fixing the maths. This can take a few seconds.");
    let announcement = "";
    try {
      setText(IDS.STATUS, "Reading your PDF.");
      const original = new Uint8Array(await file.arrayBuffer());
      const result = await runWorker(original, plant, function (text) {
        setText(IDS.STATUS, text);
      });
      if (result.noMaths) {
        showResult(OUTCOME.NO_MATHS, "Nothing to fix", "This PDF has no Word equations with their maths attached, so there is nothing to change. Your file has not been changed.", "", null);
        announcement = "Nothing to fix. This PDF has no Word equations.";
      } else {
        setText(IDS.STATUS, "Checking that every page looks exactly the same.");
        const fixed = new Uint8Array(result.bytes);
        const compare = await comparePages(original, fixed);
        const reasons = refusalReasons(result, compare);
        const simpler = result.fallback + result.refused;
        const counts = plural(result.matched, "equation", "equations") + " tagged symbol by symbol. " + (simpler ? plural(simpler, "equation kept", "equations kept") + " a simpler tag for the whole equation. " : "") + "Pages checked: " + compare.pages + ".";
        if (reasons.length) {
          showResult(OUTCOME.REFUSED, "Your PDF has not been changed", "No fixed file is offered, because: " + reasons.join(" "), counts, null);
          announcement = "Not fixed. " + reasons[0];
        } else {
          blobUrl = URL.createObjectURL(new Blob([fixed], { type: PDF_MIME }));
          showResult(OUTCOME.FIXED, "Maths fixed", "Every page looks exactly the same as your original. The fixed copy is ready.", counts, { href: blobUrl, name: outputName(file.name) });
          announcement = "Maths fixed. " + plural(result.matched, "equation", "equations") + " tagged. Your PDF is ready to download.";
        }
      }
    } catch (error) {
      logError("Run failed", error);
      showResult(OUTCOME.REFUSED, "Your PDF has not been changed", "No fixed file is offered, because the fix could not finish: " + String((error && error.message) || error), "", null);
      announcement = "Not fixed. The fix could not finish.";
    } finally {
      running = false;
      if (button) button.removeAttribute("aria-busy");
      setText(IDS.STATUS, "");
    }
    finish(announcement);
    return lastOutcome;
  }

  function onPress() {
    const input = byId(IDS.FILE);
    const file = input && input.files && input.files[0];
    if (!file) {
      setText(IDS.STATUS, "Choose a PDF first.");
      if (input) input.focus();
      return;
    }
    fix(file);
  }

  function wire() {
    const button = byId(IDS.BUTTON);
    if (!button) {
      logWarn("Markup missing: #" + IDS.BUTTON);
      return;
    }
    button.addEventListener("click", onPress);
    logDebug("Wired");
  }

  wire();

  const api = { fix: fix, isRunning: function () { return running; }, lastOutcome: function () { return lastOutcome; } };
  if (devEnabled()) {
    api._plant = function (spec) {
      nextPlant = spec || null;
    };
  }
  return Object.freeze(api);
})();
