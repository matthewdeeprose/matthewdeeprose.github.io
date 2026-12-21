/**
 * LaTeX PDF tool: the Word-maths fix, in a Web Worker (roadmap 8.12).
 *
 * Runs the TESTED Python from latex-pdf-tool/python/ (retag.py, split.py, formula_pages.py, leafcheck.py, consist.py,
 * plant.py) through Pyodide, unchanged and byte for byte. Nothing leaves the browser: the only network calls are
 * Pyodide's own files from jsDelivr and the pinned pypdf wheel from our own origin.
 *
 * Messages in:  { type: "run", id, pdf: ArrayBuffer, plant: null | { kind: "leaf"|"drawing", equation?: number } }
 * Messages out: { type: "stage", id, text }                       progress words for the status line
 *               { type: "done", id, result }                      see run() for the result's fields
 *               { type: "error", id, message }                    the Python or the loading failed
 *
 * Plain script (importScripts), no import/export. Not a live region and not an announcer: the page speaks.
 */

/* global importScripts, loadPyodide, self */
(function () {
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
    if (shouldLog(LOG_LEVELS.ERROR)) console.error("[LatexPdfWordMathsWorker]", message, ...args);
  }
  function logWarn(message, ...args) {
    if (shouldLog(LOG_LEVELS.WARN)) console.warn("[LatexPdfWordMathsWorker]", message, ...args);
  }
  function logInfo(message, ...args) {
    if (shouldLog(LOG_LEVELS.INFO)) console.log("[LatexPdfWordMathsWorker]", message, ...args);
  }
  function logDebug(message, ...args) {
    if (shouldLog(LOG_LEVELS.DEBUG)) console.log("[LatexPdfWordMathsWorker]", message, ...args);
  }

  // 8.10 measured this exact version (Python 3.13.2 inside) against native Python 3.12 and found byte-identical output.
  const PYODIDE_VERSION = "0.29.5";
  const PYODIDE_URL = "https://cdn.jsdelivr.net/pyodide/v" + PYODIDE_VERSION + "/full/pyodide.js";
  const WHEEL_NAME = "pypdf-7.1.1-py3-none-any.whl";
  const PYTHON_FILES = Object.freeze(["common.py", "step1.py", "retag.py", "split.py", "formula_pages.py", "leafcheck.py", "consist.py", "plant.py"]);
  const WORK = "/work";
  const DEFAULT_LEAF_PLANT_EQUATION = 20; // the 20-equation corpus: plant c needs a leaf that is a run of glyphs, and equation 20 has them

  // The scripts are run the way `python script.py args` runs them (8.10's runner). common.py reads A89_PAGE once, when it
  // is imported, so the modules it and step1.py live in are dropped before each run: a second page would otherwise
  // reuse the first page's index.
  const RUNNER = [
    "import runpy, sys, io, os, contextlib",
    "def run(script, args, page=None):",
    "    for name in ('common', 'step1'):",
    "        sys.modules.pop(name, None)",
    "    if page is None:",
    "        os.environ.pop('A89_PAGE', None)",
    "    else:",
    "        os.environ['A89_PAGE'] = str(page)",
    "    sys.argv = [script] + args",
    "    buf = io.StringIO()",
    "    try:",
    "        with contextlib.redirect_stdout(buf):",
    "            runpy.run_path(script, run_name='__main__')",
    "    except SystemExit:",
    "        pass",
    "    return buf.getvalue()",
  ].join("\n");

  let pyodide = null;
  let loading = null;

  function post(message, transfer) {
    self.postMessage(message, transfer || []);
  }

  async function fetchBytes(url) {
    const response = await fetch(url);
    if (!response.ok) throw new Error("Could not fetch " + url + " (" + response.status + ")");
    return new Uint8Array(await response.arrayBuffer());
  }

  /** Loads Pyodide, installs the pinned wheel from our own origin and writes the Python files, once per worker. */
  function ensureReady(id) {
    if (loading) return loading;
    loading = (async function () {
      post({ type: "stage", id, text: "Loading the Python the fix runs on. The first time this downloads about 6 MB." });
      importScripts(PYODIDE_URL);
      pyodide = await loadPyodide();
      await pyodide.loadPackage("micropip");
      const micropip = pyodide.pyimport("micropip");
      await micropip.install(new URL("python/" + WHEEL_NAME, self.location.href).href);
      pyodide.FS.mkdirTree(WORK);
      for (const name of PYTHON_FILES) {
        pyodide.FS.writeFile(WORK + "/" + name, await fetchBytes(new URL("python/" + name, self.location.href).href));
      }
      pyodide.runPython(RUNNER);
      pyodide.runPython("os.chdir('" + WORK + "')");
      logInfo("Ready");
    })();
    loading.catch(function () {
      loading = null; // let the next press try again rather than keep a failed load
    });
    return loading;
  }

  function py(script, args, page) {
    pyodide.globals.set("_script", WORK + "/" + script);
    pyodide.globals.set("_args", pyodide.toPy(args));
    pyodide.globals.set("_page", page === undefined ? null : page);
    try {
      return pyodide.runPython("run(_script, list(_args), _page)");
    } finally {
      pyodide.runPython("del _script, _args, _page");
    }
  }

  /** consist.py prints counts and lists of differences; it is consistent when all are equal and every list is empty. */
  function readConsistency(text) {
    const counts = text.match(/content MCIDs (\d+) duplicates (\d+)\s+tree MCRs on page (\d+) \| ParentTree entries (\d+)/);
    const lists = [
      /in content, not in tree: (\[.*?\])/,
      /in tree, not in content: (\[.*?\])/,
      /in content, not in ParentTree: (\[.*?\])/,
      /in ParentTree, not in content: (\[.*?\])/,
      /ParentTree owner differs from tree owner: (\[.*?\])/,
    ].map(function (re) {
      const m = text.match(re);
      return m ? m[1] : null;
    });
    if (!counts || lists.some(function (l) { return l === null; })) return { ok: false, reason: "unreadable" };
    const content = Number(counts[1]);
    const ok =
      Number(counts[2]) === 0 &&
      content === Number(counts[3]) &&
      content === Number(counts[4]) &&
      lists.every(function (l) { return l === "[]"; });
    return { ok: ok, reason: ok ? "" : "differs", content: content };
  }

  function readFaults(text) {
    const m = text.match(/equations split (\d+) \| equations in the 8\.7 shape (\d+) \| faults (\d+)/);
    if (!m) return { faults: -1, split: 0, shape87: 0 };
    return { faults: Number(m[3]), split: Number(m[1]), shape87: Number(m[2]) };
  }

  async function run(id, pdfBuffer, plant) {
    await ensureReady(id);
    post({ type: "stage", id, text: "Finding the equations." });
    pyodide.FS.writeFile(WORK + "/in.pdf", new Uint8Array(pdfBuffer));

    const pagesOut = py("formula_pages.py", [WORK + "/in.pdf"]).trim();
    const pages = pagesOut ? pagesOut.split(/\s+/).map(Number) : [];
    if (!pages.length) return { noMaths: true, pages: [] };

    post({ type: "stage", id, text: "Adding the maths tags." });
    const retagOut = py("retag.py", [WORK + "/in.pdf", WORK + "/s0.pdf", "--leaf-actualtext", "--all-pdf2-ns"]);

    let current = WORK + "/s0.pdf";
    let matched = 0;
    let fallback = 0;
    let refused = 0;
    for (let i = 0; i < pages.length; i++) {
      post({ type: "stage", id, text: "Giving each symbol its own glyphs (page " + (i + 1) + " of " + pages.length + " with equations)." });
      const next = WORK + "/s" + (i + 1) + ".pdf";
      const args = [current, next];
      if (plant && plant.kind === "leaf" && i === 0) args.push("--plant-c", String(plant.equation || DEFAULT_LEAF_PLANT_EQUATION));
      const out = py("split.py", args, pages[i]);
      const m = out.match(/TOTAL \{'matched': (\d+), 'fallback': (\d+), 'refused': (\d+)\}/);
      if (!m) throw new Error("split.py gave no totals for page " + pages[i]);
      matched += Number(m[1]);
      fallback += Number(m[2]);
      refused += Number(m[3]);
      current = next;
    }

    // A planted drawing fault is made last, on the finished file, so only the pixel check can see it.
    if (plant && plant.kind === "drawing") {
      py("plant.py", [current, WORK + "/planted.pdf"], pages[0]);
      current = WORK + "/planted.pdf";
    }

    post({ type: "stage", id, text: "Checking the tags." });
    let faults = 0;
    let consistent = true;
    const pageChecks = [];
    for (const pg of pages) {
      const leaf = readFaults(py("leafcheck.py", [current], pg));
      const cons = readConsistency(py("consist.py", [current], pg));
      if (leaf.faults !== 0) faults += leaf.faults < 0 ? 1 : leaf.faults;
      if (!cons.ok) consistent = false;
      pageChecks.push({ page: pg, faults: leaf.faults, consistent: cons.ok, consistencyReason: cons.reason });
    }

    const bytes = pyodide.FS.readFile(current);
    const copy = bytes.slice().buffer; // a copy we own, so the Pyodide file system can be reused
    return {
      noMaths: false,
      pages: pages,
      matched: matched,
      fallback: fallback,
      refused: refused,
      faults: faults,
      consistent: consistent,
      pageChecks: pageChecks,
      retagLine: retagOut.trim(),
      bytes: copy,
    };
  }

  self.onmessage = function (event) {
    const msg = event.data || {};
    if (msg.type !== "run") return;
    run(msg.id, msg.pdf, msg.plant || null).then(
      function (result) {
        post({ type: "done", id: msg.id, result: result }, result.bytes ? [result.bytes] : []);
      },
      function (error) {
        logError("Run failed", error);
        post({ type: "error", id: msg.id, message: String((error && error.message) || error) });
      },
    );
  };

  logDebug("Worker started");
})();
