/**
 * ═══════════════════════════════════════════════════════════════════════════
 * LATEX PDF TOOL — pure helpers (window.LatexPdfUtils)
 * ═══════════════════════════════════════════════════════════════════════════
 *
 * No DOM, no network, no state. Everything here takes values and returns
 * values, so latex-pdf-tests.js can test it without a page. The rules are
 * API.md § "What a front end … needs to know", item 9 (D-44):
 *
 *   - match an upload to a reference BY NAME, ignoring case;
 *   - send it under one of the reference's CANDIDATE paths, never under the
 *     upload's own name;
 *   - ignore folders and anything that is not a PNG, JPEG or PDF in a ZIP;
 *   - keep to the limits before sending.
 *
 * Architecture: IIFE with a window global, no import/export.
 * ═══════════════════════════════════════════════════════════════════════════
 */

window.LatexPdfUtils = (function () {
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
    if (shouldLog(LOG_LEVELS.ERROR)) console.error("[LatexPdfUtils]", message, ...args);
  }
  function logWarn(message, ...args) {
    if (shouldLog(LOG_LEVELS.WARN)) console.warn("[LatexPdfUtils]", message, ...args);
  }
  function logInfo(message, ...args) {
    if (shouldLog(LOG_LEVELS.INFO)) console.log("[LatexPdfUtils]", message, ...args);
  }
  function logDebug(message, ...args) {
    if (shouldLog(LOG_LEVELS.DEBUG)) console.log("[LatexPdfUtils]", message, ...args);
  }

  /** The extensions LuaLaTeX tries for a name with none, in its order (API.md). */
  const EXTENSION_ORDER = Object.freeze(["pdf", "png", "jpg", "jpeg"]);
  // Both as tools/latex-pdf/build.mjs has them (GRAPHICS_MISSING_PATTERN, NOT_YOURS_TAGGED and NOT_YOURS_PLAIN).
  const GRAPHICS_MISSING_PATTERN = /^LaTeX Error: File [`']/;
  // With no line at all these stop: ltx-talk asks for \DocumentMetadata, and the tagging code's commands are undefined.
  const NEEDS_LINE_PATTERN = /\\documentclass\s*(?:\[[^\]]*\])?\s*\{\s*ltx-talk\s*\}|\\(?:tagpdf|tagstruct|tagmc|tagtool)[A-Za-z]*/;
  const NOT_YOURS_OPENING =/^This stopped inside LaTeX's own (?:tagging )?code, not in your file\.\s*/;

  /** Names in a ZIP that are never pictures, whatever their extension. */
  const JUNK_FOLDERS = Object.freeze(["__macosx"]);
  const JUNK_FILES = Object.freeze([".ds_store", "thumbs.db", "desktop.ini"]);

  /** Fixed parts of the JSON body, for the exact size sum. */
  const BODY_PREFIX = '{"source":';
  const BODY_MIDDLE = ',"files":{';
  const BODY_SUFFIX = "}}";

  // ── Names ─────────────────────────────────────────────────────────────────

  /** The last part of a path, either slash. */
  function lastPart(path) {
    const parts = String(path).split(/[\\/]/);
    return parts[parts.length - 1];
  }

  /** The lower-case extension without its dot, or "" when there is none. */
  function extensionOf(name) {
    const last = lastPart(name);
    const dot = last.lastIndexOf(".");
    if (dot <= 0 || dot === last.length - 1) return "";
    return last.slice(dot + 1).toLowerCase();
  }

  /** True for a name ending .pdf, .png, .jpg or .jpeg, in any case. */
  function isImageName(name) {
    return EXTENSION_ORDER.indexOf(extensionOf(name)) !== -1;
  }

  /**
   * The download name: the .tex file's own base name with .pdf.
   * "paper.tex" gives "paper.pdf"; a name with no .tex keeps all of it.
   */
  function downloadName(texName) {
    const last = lastPart(texName || "");
    const base = last.replace(/\.tex$/i, "");
    return (base || "document") + ".pdf";
  }

  // ── Matching an upload to a reference ─────────────────────────────────────

  /**
   * The lower-case upload names that would satisfy one reference.
   * A target whose last part already ends in a known extension needs exactly
   * that name. Any other (no extension, or one LuaLaTeX does not know, such as
   * pic.v2) needs the name with each known extension added.
   *
   * @param {{target:string}} ref - one entry of /check's `images`
   * @returns {string[]}
   */
  function namesFor(ref) {
    const last = lastPart(ref.target || "");
    if (!last) return [];
    if (isImageName(last)) return [last.toLowerCase()];
    return EXTENSION_ORDER.map(function (ext) {
      return last.toLowerCase() + "." + ext;
    });
  }

  /**
   * The path to send an upload under: the first candidate whose extension
   * matches the upload's own, ignoring case. For {figs/dot} and "Dot.PNG"
   * that is "figs/dot.png"; for a name that already has an extension it is
   * candidates[0]. Null when no candidate has that extension.
   *
   * @param {{candidates:string[]}} ref
   * @param {string} uploadName
   * @returns {string|null}
   */
  function pathFor(ref, uploadName) {
    const want = extensionOf(uploadName);
    if (!want) return null;
    const list = ref.candidates || [];
    for (let i = 0; i < list.length; i++) {
      if (extensionOf(list[i]) === want) return list[i];
    }
    return null;
  }

  /**
   * Which uploads could satisfy each reference.
   *
   * @param {Array<{target:string,candidates:string[]}>} refs - resolvable references only
   * @param {Array<{name:string}>} uploads
   * @param {Object<number,number>} [chosen] - refIndex -> upload index, the person's pick
   *   where more than one upload fits
   * @returns {{
   *   matches: Array<{refIndex:number, uploadIndex:number, path:string}>,
   *   ambiguous: Array<{refIndex:number, uploadIndexes:number[]}>,
   *   unmatchedRefs: number[],
   *   unusedUploads: number[],
   *   conflicts: Array<{path:string, uploadIndexes:number[]}>
   * }}
   */
  function matchUploads(refs, uploads, chosen) {
    const picks = chosen || {};
    const matches = [];
    const ambiguous = [];
    const unmatchedRefs = [];
    const usedUploads = new Set();

    refs.forEach(function (ref, refIndex) {
      const wanted = namesFor(ref);
      const fits = [];
      uploads.forEach(function (upload, uploadIndex) {
        if (wanted.indexOf(String(upload.name).toLowerCase()) !== -1) fits.push(uploadIndex);
      });
      if (fits.length === 0) {
        unmatchedRefs.push(refIndex);
        return;
      }
      let uploadIndex = fits[0];
      if (fits.length > 1) {
        const pick = picks[refIndex];
        if (typeof pick !== "number" || fits.indexOf(pick) === -1) {
          ambiguous.push({ refIndex: refIndex, uploadIndexes: fits });
          return;
        }
        uploadIndex = pick;
      }
      const path = pathFor(ref, uploads[uploadIndex].name);
      if (path === null) {
        unmatchedRefs.push(refIndex);
        return;
      }
      matches.push({ refIndex: refIndex, uploadIndex: uploadIndex, path: path });
      usedUploads.add(uploadIndex);
    });

    // Two references can resolve to one path; only a different upload for the
    // same path is a clash (the same picture used twice is fine).
    const byPath = {};
    matches.forEach(function (m) {
      (byPath[m.path] = byPath[m.path] || []).push(m.uploadIndex);
    });
    const conflicts = Object.keys(byPath)
      .map(function (path) {
        const distinct = Array.from(new Set(byPath[path]));
        return { path: path, uploadIndexes: distinct };
      })
      .filter(function (c) {
        return c.uploadIndexes.length > 1;
      });

    const unusedUploads = [];
    uploads.forEach(function (_u, i) {
      if (!usedUploads.has(i)) unusedUploads.push(i);
    });

    return {
      matches: matches,
      ambiguous: ambiguous,
      unmatchedRefs: unmatchedRefs,
      unusedUploads: unusedUploads,
      conflicts: conflicts,
    };
  }

  /**
   * The `files` map for /build from the matches: one entry per distinct path.
   *
   * @returns {Array<{path:string, uploadIndex:number}>}
   */
  function filesToSend(matches) {
    const seen = new Set();
    const out = [];
    matches.forEach(function (m) {
      if (seen.has(m.path)) return;
      seen.add(m.path);
      out.push({ path: m.path, uploadIndex: m.uploadIndex });
    });
    return out;
  }

  // ── ZIP ───────────────────────────────────────────────────────────────────

  /**
   * Which entries of a ZIP are pictures worth offering. Folders, hidden files,
   * macOS and Windows litter, and anything that is not a PNG, JPEG or PDF are
   * dropped. The returned name is the entry's last part, which is what the
   * matching reads.
   *
   * @param {Array<{name:string, dir?:boolean}>} entries - JSZip entry names
   * @returns {Array<{entryName:string, name:string}>}
   */
  function filterZipEntries(entries) {
    const kept = [];
    entries.forEach(function (entry) {
      const full = String(entry.name || "");
      if (entry.dir || /[\\/]$/.test(full)) return;
      const segments = full.split(/[\\/]/);
      const name = segments[segments.length - 1];
      if (!name || name.charAt(0) === ".") return; // hidden, and ._ resource forks
      const lower = name.toLowerCase();
      if (JUNK_FILES.indexOf(lower) !== -1) return;
      const insideJunk = segments.slice(0, -1).some(function (s) {
        return JUNK_FOLDERS.indexOf(s.toLowerCase()) !== -1;
      });
      if (insideJunk) return;
      if (!isImageName(name)) return;
      kept.push({ entryName: full, name: name });
    });
    return kept;
  }

  // ── Limits ────────────────────────────────────────────────────────────────

  /** Bytes in a string once written as UTF-8. */
  function utf8Length(text) {
    if (typeof TextEncoder === "function") return new TextEncoder().encode(text).length;
    return unescape(encodeURIComponent(text)).length;
  }

  /** Characters base64 takes for n bytes: 4 for every 3, padded. */
  function base64Length(byteCount) {
    return 4 * Math.ceil(byteCount / 3);
  }

  /**
   * The exact size of the JSON body /build would receive, in bytes, worked out
   * the way JSON.stringify writes it (so a backslash or line end in the source
   * counts double, as API.md D-38 explains).
   *
   * @param {string} sourceText
   * @param {Array<{path:string, bytes:number}>} files - decoded size of each file
   * @returns {number}
   */
  function estimateBodyBytes(sourceText, files) {
    let total =
      utf8Length(BODY_PREFIX) + utf8Length(JSON.stringify(sourceText)) + utf8Length(BODY_MIDDLE) + utf8Length(BODY_SUFFIX);
    files.forEach(function (f, i) {
      // "path":"<base64>" plus the comma between entries
      total += utf8Length(JSON.stringify(f.path)) + 1 + 2 + base64Length(f.bytes) + (i > 0 ? 1 : 0);
    });
    return total;
  }

  /**
   * What is over a limit, in plain words, before anything is sent.
   * An empty list means the set may be sent. Each limit is "over" only when
   * it is passed: exactly the limit is allowed, as the server allows it.
   *
   * @param {string} sourceText
   * @param {Array<{path:string, bytes:number}>} files
   * @param {{UPLOAD_BYTES:number, FILES_TOTAL_BYTES:number, MAX_FILES:number, PATH_CHARS:number, BODY_BYTES:number}} limits
   * @returns {Array<{code:string, message:string, path?:string}>}
   */
  function limitProblems(sourceText, files, limits) {
    const problems = [];
    const sourceBytes = utf8Length(sourceText);
    // B2c (D-151): each message says which limit it is and its size, in the words tooLargeSentence uses for the service's own 413.
    if (sourceBytes > limits.UPLOAD_BYTES) {
      problems.push({
        code: "source-too-large",
        message: "The main .tex file is " + formatBytes(sourceBytes) + ", over its limit of " + formatLimit(limits.UPLOAD_BYTES) + ".",
      });
    }
    if (files.length > limits.MAX_FILES) {
      problems.push({
        code: "too-many-files",
        message: "You have added " + files.length + " files. The limit is " + limits.MAX_FILES + " files in all.",
      });
    }
    const filesTotal = files.reduce(function (sum, f) {
      return sum + f.bytes;
    }, 0);
    if (filesTotal > limits.FILES_TOTAL_BYTES) {
      problems.push({
        code: "files-too-large",
        message: "All the added files together come to " + formatBytes(filesTotal) + ", over their limit of " + formatLimit(limits.FILES_TOTAL_BYTES) + ".",
      });
    }
    files.forEach(function (f) {
      if (f.path.length > limits.PATH_CHARS) {
        problems.push({
          code: "path-too-long",
          path: f.path,
          message: "The file path " + f.path.slice(0, 40) + "… is " + f.path.length + " characters. The service takes at most " + limits.PATH_CHARS + ".",
        });
      }
    });
    const body = estimateBodyBytes(sourceText, files);
    if (body > limits.BODY_BYTES) {
      problems.push({
        code: "body-too-large",
        message: "The whole upload comes to " + formatBytes(body) + ", over its limit of " + formatLimit(limits.BODY_BYTES) + ".",
      });
    }
    return problems;
  }

  /** A limit in megabytes, as a whole number where it is one: "1 MB", "40 MB", "56 MB". */
  function formatLimit(n) {
    const mb = n / 1048576;
    return (Number.isInteger(mb) ? String(mb) : mb.toFixed(1)) + " MB";
  }

  /**
   * Which limit the service's 413 `too-large` refused, in plain words (API.md § Errors: `limitBytes`, or `limit` for the
   * number of files). The figure is read against the limits the page was told, so a service with other limits is still
   * named correctly, and a figure that matches none is said as it is and never taken for another limit.
   *
   * @param {{limitBytes?:number, limit?:number}} err
   * @param {{UPLOAD_BYTES:number, FILES_TOTAL_BYTES:number, BODY_BYTES:number}} limits
   */
  function tooLargeSentence(err, limits) {
    const e = err || {};
    const l = limits || {};
    if (typeof e.limitBytes === "number") {
      if (e.limitBytes === l.UPLOAD_BYTES) return "The main .tex file is over its limit of " + formatLimit(e.limitBytes) + ".";
      if (e.limitBytes === l.FILES_TOTAL_BYTES) return "All the added files together are over their limit of " + formatLimit(e.limitBytes) + ".";
      if (e.limitBytes === l.BODY_BYTES) return "The whole upload is over its limit of " + formatLimit(e.limitBytes) + ".";
      return "The service says this is too large (limit " + formatLimit(e.limitBytes) + ").";
    }
    if (typeof e.limit === "number") return "You added more files than the limit of " + e.limit + " files in all.";
    return "The service says this is too large.";
  }

  /** "3.2 MB", "840 KB", "12 bytes". */
  function formatBytes(n) {
    if (n >= 1048576) return (n / 1048576).toFixed(1) + " MB";
    if (n >= 1024) return Math.round(n / 1024) + " KB";
    return n + " bytes";
  }

  // ── Findings ──────────────────────────────────────────────────────────────

  const SEVERITY_ORDER = Object.freeze(["error", "warning", "suggestion"]);

  /**
   * Findings grouped by severity, each group in line order. An unknown
   * severity is kept, in a group of its own after the three known ones, so
   * nothing the service reports is dropped.
   *
   * @param {Array<{severity:string, line:number}>} findings
   * @returns {Array<{severity:string, items:Array}>}
   */
  function groupFindings(findings) {
    const groups = {};
    (findings || []).forEach(function (f) {
      const key = f.severity || "unknown";
      (groups[key] = groups[key] || []).push(f);
    });
    const keys = SEVERITY_ORDER.filter(function (k) {
      return groups[k];
    }).concat(
      Object.keys(groups).filter(function (k) {
        return SEVERITY_ORDER.indexOf(k) === -1;
      }),
    );
    return keys.map(function (k) {
      return {
        severity: k,
        items: groups[k].slice().sort(function (a, b) {
          return (a.line || 0) - (b.line || 0) || (a.rule || 0) - (b.rule || 0);
        }),
      };
    });
  }

  // ── What your file needs (roadmap 2.4f, parcel 1) ─────────────────────────

  const ALT_RULE = 12; // the service's "picture has no alt text" rule

  /** True for a name ending .tex (any case) with something before the dot. */
  function isTexName(name) {
    const last = lastPart(name || "");
    return last.length > 4 && /\.tex$/i.test(last);
  }

  // ── Picture cards (roadmap 2.4f, parcel 2) ────────────────────────────────

  /** True for a name ending .zip (any case) with something before the dot. */
  function isZipName(name) {
    return extensionOf(name) === "zip";
  }

  /** The name the page is looking for, without its folder or extension: "figs/apparatus" gives "apparatus". */
  function lookingForName(ref) {
    const last = lastPart((ref && ref.target) || "");
    return isImageName(last) ? last.slice(0, last.lastIndexOf(".")) : last;
  }

  /**
   * The chip on a picture card: a word, never a colour alone, with the icon that goes beside it.
   * The states are the plan's table (UX-PLAN.md § 3, "The picture card").
   *
   * @param {{added:boolean, ambiguous:boolean, isArtifact:boolean, hasAlt:boolean, confirmed:boolean}} s
   * @returns {{key:string, label:string, icon:string, done:boolean}}
   */
  function pictureChip(s) {
    if (s.ambiguous) return { key: "choose", label: "Choose which file", icon: "warning", done: false };
    if (!s.added) return { key: "needs-file", label: "Needs its file", icon: "upload", done: false };
    if (s.isArtifact) return { key: "decoration", label: "Decoration", icon: "checkCircle", done: true };
    if (s.hasAlt) return { key: "has-alt", label: "Has alt text in your file", icon: "checkCircle", done: true };
    if (s.confirmed) return { key: "ready", label: "Ready", icon: "checkCircle", done: true };
    return { key: "needs-alt", label: "Needs alt text", icon: "missingAlt", done: false };
  }

  /**
   * The bold count above the picture cards (UX-PLAN.md § 3, step 2): "2 of 3 added. 1 of 2 described."
   * The second sentence appears only when some picture is waiting for alt text. A plain sentence,
   * never a live region.
   *
   * @param {{total:number, added:number, describable:number, described:number}} c
   */
  function altCountSentence(c) {
    if (!c || !c.total) return "";
    const added = c.added + " of " + c.total + " added.";
    return c.describable > 0 ? added + " " + c.described + " of " + c.describable + " described." : added;
  }

  /**
   * How many findings are things to fix in the person's own file. A rule 12
   * finding on a line where the page shows a picture card is dealt with on that
   * card, so it is not counted here.
   *
   * @param {Array<{rule:number, line:number}>} findings
   * @param {number[]} cardLines - lines of the pictures that have a card to describe them
   */
  function thingsToFix(findings, cardLines) {
    return listedFindings(findings, cardLines).length;
  }

  /** The findings step 3 lists: every finding except a rule 12 one a picture card already deals with. */
  function listedFindings(findings, cardLines) {
    const cards = cardLines || [];
    return (findings || []).filter(function (f) {
      // A picture's card is in the main file's list, so a finding in an added file (it names its file) is never that card's.
      return !(f.rule === ALT_RULE && !f.file && cards.indexOf(f.line) !== -1);
    });
  }

  /** Where a finding sorts: the main file first (no `file`), then each added file by name. */
  function fileOrder(a, b) {
    const x = a.file || "";
    const y = b.file || "";
    if (x === y) return 0;
    if (!x) return -1;
    if (!y) return 1;
    return x < y ? -1 : 1;
  }

  /**
   * Step 3's cards (2.4f parcel 4, UX-PLAN.md § 3): one card for each rule, however many lines break it.
   * Errors first, then warnings, then suggestions (an unknown severity after them); rules in number order
   * within a severity; the lines of a card in line order. A rule 12 finding on a picture card's line is not
   * listed (the card is where it is dealt with).
   *
   * @param {Array<{rule:number, line:number, severity:string, title:string, explanation:string, fix:string, kind:string}>} findings
   * @param {number[]} cardLines - lines of the pictures that have a card to describe them
   * @returns {Array<{rule:number, severity:string, title:string, kind:string, explanation:string, fix:string, items:Array}>}
   */
  // ── Grouping by what happens (2.12) ───────────────────────────────────────
  const GROUP = Object.freeze({ HIDDEN: "hidden", ACCESS: "access", STOP: "stop", CHECK: "check", SUGGESTION: "suggestion" });

  /** Rules whose fault leaves the PDF unusable with a screen reader, but does not stop the build. */
  const ACCESS_RULES = Object.freeze([1, 4, 12, 16, 22, 28, 39, 117]);

  /** 2.13: something that is not on the page and is still in the PDF (hidden answers, an unused box, hidden slide content). */
  const HIDDEN_RULES = Object.freeze([37, 41, 120]);

  const GROUP_LABEL = Object.freeze({ hidden: "Still in the PDF", access: "Stops the PDF being accessible", stop: "Can stop the build", check: "Check this", suggestion: "Suggestion" });

  /** The one order everywhere: step 3's cards, the needs list and every line of counts (2.18: what can stop the build before what stops access). */
  const GROUP_ORDER = Object.freeze([GROUP.HIDDEN, GROUP.STOP, GROUP.ACCESS, GROUP.CHECK, GROUP.SUGGESTION]);

  /**
   * 2.18: the rules converting a beamer deck deals with: each was gone after every conversion that had it (measured on
   * the decks in fixtures/slides, research/2-18-counts-buttons-lists). 102, 103 and 113 sometimes stay, so they are not here.
   * 2.19 (D-415): on more awkward decks 17, 105, 106, 108 and 117 were sometimes still there too. They stay in the list,
   * because they usually go and the converter lists every one it leaves; the words only say converting "should".
   */
  const CONVERT_DEALS_RULES = Object.freeze([17, 101, 104, 105, 106, 107, 108, 109, 112, 114, 117]);

  /** A finding is counted once, in the first group that fits: hidden, then can stop the build, then accessible, then to check, then suggestion. */
  const GROUP_PRIORITY = Object.freeze([GROUP.HIDDEN, GROUP.STOP, GROUP.ACCESS, GROUP.CHECK, GROUP.SUGGESTION]);

  /**
   * 2.15: what the checker says our build does about a finding (check.mjs, OUR_BUILD), and the group it then goes in.
   * The checker says it and the page reads it: a service from before 2.15 sends no field, so a rule number alone never
   * decides this, and such a finding groups as it did.
   */
  const OUR_BUILD_GROUP = Object.freeze({ mends: GROUP.SUGGESTION, "mends-check": GROUP.CHECK, "builds-but-fails": GROUP.ACCESS });

  function ourBuildGroup(finding) {
    const said = finding && finding.ourBuild;
    return Object.prototype.hasOwnProperty.call(OUR_BUILD_GROUP, said) ? OUR_BUILD_GROUP[said] : null;
  }

  function groupOf(finding) {
    const said = ourBuildGroup(finding);
    if (said) return said;
    const rule = finding && finding.rule;
    if (HIDDEN_RULES.indexOf(rule) !== -1) return GROUP.HIDDEN;
    if (CAN_STOP_RULES.indexOf(rule) !== -1) return GROUP.STOP;
    if (ACCESS_RULES.indexOf(rule) !== -1) return GROUP.ACCESS;
    return finding && finding.severity === "suggestion" ? GROUP.SUGGESTION : GROUP.CHECK;
  }

  /** True for a finding whose fix is made in the copy. A finding in an added file is never fixed by the page. */
  function isFixed(finding, madeKeys, keyOf) {
    if (finding.titleAdded) return true; // 2.19: the title the person typed is in the copy (latex-pdf-title-ui.js)
    return Boolean(finding.edit && !finding.file && madeKeys && madeKeys.length && madeKeys.indexOf(keyOf(finding.edit)) !== -1);
  }

  /**
   * How many of the findings fall in each group, leaving out what is already fixed in the copy (2.18).
   *
   * @param {Array<object>} findings
   * @param {string[]} [madeKeys] - the keys of the fixes switched on
   * @param {function(object):string} [keyOf] - the key of a finding's edit
   */
  function groupCounts(findings, madeKeys, keyOf) {
    const out = { hidden: 0, access: 0, stop: 0, check: 0, suggestion: 0 };
    (findings || []).forEach(function (f) {
      if (!isFixed(f, madeKeys, keyOf)) out[groupOf(f)] += 1;
    });
    return out;
  }

  /** How many of the findings have their fix made in the copy: with the groups, every finding listed. */
  function fixedCount(findings, madeKeys, keyOf) {
    return (findings || []).filter(function (f) {
      return isFixed(f, madeKeys, keyOf);
    }).length;
  }

  /**
   * 2.18: a beamer deck's findings, split into those converting deals with and the rest.
   *
   * @returns {{deals:Array<object>, rest:Array<object>}} with `beamer` false, everything is in `rest`
   */
  function splitByConvert(findings, beamer) {
    const deals = [];
    const rest = [];
    (findings || []).forEach(function (f) {
      (beamer && !f.file && CONVERT_DEALS_RULES.indexOf(f.rule) !== -1 ? deals : rest).push(f);
    });
    return { deals: deals, rest: rest };
  }

  /** "7 things about Beamer. Converting should deal with them." */
  function convertDealsSentence(n) {
    return countPhrase(n, "thing", "things") + " about Beamer. Converting should deal with " + (n === 1 ? "it" : "them") + ".";
  }

  /** "1 fixed in a copy." and the sentence that follows it. */
  function fixedParts(n) {
    return { lead: n + " fixed in a copy.", rest: "Your own file still has " + (n === 1 ? "it" : "them") + "." };
  }

  // 2.13: one card for each rule AND title, because one rule may say different things (two KOMA faults, say).
  function ruleCards(findings, cardLines) {
    const byKey = {};
    const order = [];
    listedFindings(findings, cardLines).forEach(function (f) {
      const key = f.rule + "|" + f.title;
      if (!byKey[key]) {
        byKey[key] = { rule: f.rule, severity: f.severity || "unknown", title: f.title, kind: f.kind, explanation: f.explanation, fix: f.fix, items: [] };
        order.push(key);
      }
      byKey[key].items.push(f);
    });
    return order
      .map(function (key) {
        const card = byKey[key];
        card.items.sort(function (a, b) {
          return fileOrder(a, b) || (a.line || 0) - (b.line || 0);
        });
        const groups = card.items.map(groupOf);
        card.group = GROUP_PRIORITY.filter(function (g) {
          return groups.indexOf(g) !== -1;
        })[0];
        return card;
      })
      .sort(function (a, b) {
        return GROUP_ORDER.indexOf(a.group) - GROUP_ORDER.indexOf(b.group) || a.rule - b.rule;
      });
  }

  function countPhrase(n, one, many) {
    return n + " " + (n === 1 ? one : many);
  }

  /** The bibliography panel's heading in tools.html (5.4b), named by the needs list's lines. */
  const BIB_PANEL_NAME = "Add your bibliography files";

  /** The other-files panel's heading (B2c, latex-pdf-files-ui.js), named by the needs list's lines and the refusal's. */
  const FILES_PANEL_NAME = "Add your paper's other files";

  /**
   * The short list under "What your file needs": one entry for each thing that
   * applies, in the order the steps follow. Empty when nothing applies.
   *
   * The bibliography lines (4.18) sit between the pictures and the fixes, because the bibliography panel
   * sits between the pictures step and step 3. They are plain list items: the check's one announcement
   * already carries the bibliography sentence, so nothing here is spoken by itself.
   *
   * @param {{pictures:number, noAlt:number, fixes:number, bibFiles?:number, biber?:boolean}} counts
   *   bibFiles: .bib files the source names that are not added yet (0 when a .bbl is added);
   *   biber: the source needs Biber and no .bbl is added.
   * @returns {Array<{key:string, icon:string, lead:string, rest:string}>}
   */
  function needsLines(counts) {
    const out = [];
    if (counts.pictures > 0) {
      out.push({
        key: "pictures",
        icon: "upload",
        lead: countPhrase(counts.pictures, "picture", "pictures") + " to add.",
        rest: "The build needs the " + (counts.pictures === 1 ? "file" : "files") + ".",
      });
    }
    if (counts.noAlt > 0) {
      out.push({
        key: "alt",
        icon: "missingAlt",
        lead: countPhrase(counts.noAlt, "needs", "need") + " alt text.",
        rest: "",
      });
    }
    // 2.13: before every other count but the pictures, because the person cannot see it on the page.
    const hidden = (counts.groups || {}).hidden;
    if (hidden > 0) {
      out.push({ key: "hidden", icon: "eyeOff", lead: hiddenSentence(hidden), rest: "" });
    }
    if (counts.bibFiles > 0) {
      const one = counts.bibFiles === 1;
      out.push({
        key: "bib",
        icon: "upload",
        lead: countPhrase(counts.bibFiles, "bibliography file", "bibliography files") + " to add.",
        rest: "Add the .bib " + (one ? "file" : "files") + " your file names, or a .bbl file instead, under " + BIB_PANEL_NAME + ".",
      });
    }
    if (counts.biber) {
      out.push({
        key: "biber",
        icon: "warning",
        lead: "Your file needs Biber.",
        rest: "This tool cannot run Biber yet. Add the .bbl file Biber makes, under " + BIB_PANEL_NAME + ", or the PDF builds with its citations missing.",
      });
    }
    if (counts.otherFiles > 0) {
      const one = counts.otherFiles === 1;
      out.push({
        key: "files",
        icon: "upload",
        lead: countPhrase(counts.otherFiles, "other file", "other files") + " to add.",
        rest: "Your file names " + (one ? "it" : "them") + ", and the service does not have " + (one ? "it" : "them") + ". Add " + (one ? "it" : "them") + " under " + FILES_PANEL_NAME + ".",
      });
    }
    // 2.18: what converting deals with, and what is already fixed, each on a line of its own. With the groups they add up to the findings.
    if (counts.convertDeals > 0) out.push({ key: "beamer", icon: "refresh", lead: convertDealsSentence(counts.convertDeals), rest: "" });
    if (counts.fixed > 0) out.push(Object.assign({ key: "fixed", icon: "check" }, fixedParts(counts.fixed)));
    // 2.12: the things in the person's own file are counted by what happens (groupOf), not as one "to fix" figure.
    const groups = counts.groups || {};
    const line = {
      stop: function (n) {
        return { icon: "warning", lead: countPhrase(n, "thing", "things") + " can stop the build.", rest: "" };
      },
      access: function (n) {
        return { icon: "error", lead: countPhrase(n, "thing stops", "things stop") + " the PDF being accessible.", rest: "" };
      },
      check: function (n) {
        return { icon: "search", lead: n + " to check.", rest: n === 1 ? "You decide." : "You decide each one." };
      },
      suggestion: function (n) {
        // Beamer slides cannot be built (D-78), so "the build carries on" would be untrue for them (6.6b).
        return { icon: "pencil", lead: countPhrase(n, "suggestion", "suggestions") + ".", rest: counts.convert ? "" : "The build carries on without " + (n === 1 ? "it" : "them") + "." };
      },
    };
    GROUP_ORDER.forEach(function (group) {
      // Hidden content has its line above, before the bibliography.
      if (line[group] && groups[group] > 0) out.push(Object.assign({ key: group }, line[group](groups[group])));
    });
    if (counts.fixable > 0) out.push({ key: "fixable", icon: "wrench", lead: "The page can fix " + counts.fixable + " of these for you.", rest: "" });
    return out;
  }

  /** "1 thing is hidden on the page but still in the PDF." */
  function hiddenSentence(n) {
    return countPhrase(n, "thing is", "things are") + " hidden on the page but still in the PDF.";
  }

  /** The counts by what happens, as clauses of one sentence: the check's announcement and step 3's first line say these. */
  function groupClauses(groups) {
    return clausesInOrder(groups, {
      hidden: function (n) {
        return hiddenSentence(n).replace(/\.$/, "");
      },
      stop: function (n) {
        return countPhrase(n, "thing", "things") + " can stop the build";
      },
      access: function (n) {
        return countPhrase(n, "thing stops", "things stop") + " the PDF being accessible";
      },
      check: function (n) {
        return n + " to check";
      },
      suggestion: function (n) {
        return countPhrase(n, "suggestion", "suggestions");
      },
    });
  }

  /** The words for each group that has any, in the one order. */
  function clausesInOrder(groups, words) {
    const g = groups || {};
    return GROUP_ORDER.filter(function (group) {
      return g[group] > 0;
    }).map(function (group) {
      return words[group](g[group]);
    });
  }

  /**
   * The same groups for step 4's one line (2.14): step 3's words cut short, so that all five still fit on one line at
   * 1280 px (the list is about 690 px wide, measured; drive-ui S25 (3) counts the lines).
   */
  function shortGroupClauses(groups) {
    return clausesInOrder(groups, {
      hidden: function (n) {
        return n + " hidden";
      },
      stop: function (n) {
        return n + " can stop a build";
      },
      access: function (n) {
        return countPhrase(n, "stops", "stop") + " access";
      },
      check: function (n) {
        return n + " to check";
      },
      suggestion: function (n) {
        return countPhrase(n, "suggestion", "suggestions");
      },
    });
  }

  /** The line under the needs list while a picture is missing (2.12). "" when nothing is missing, or when something else stops the build too. */
  function needsNote(counts) {
    if (counts.convert || !(counts.pictures > 0) || counts.bibFiles > 0 || counts.otherFiles > 0) return "";
    return "You can build once the " + (counts.pictures === 1 ? "picture is" : "pictures are") + " added.";
  }

  const NEXT_LINKS = Object.freeze({ result: "Go to Your PDF", card: "Go to that card", findings: "Go to step 3" });

  /** The "Next" words while the built PDF is still current (2.17). `rest` follows in normal weight. */
  function nextAfterBuild(c, buildLink, pdf) {
    const step = function (text, rest, to) {
      return { text: "Next: " + text + ".", rest: rest, to: to, link: NEXT_LINKS[to] || buildLink };
    };
    // "Build without tags" is only offered in the stopped-build box, so this PDF followed a stop.
    if (c.builtUntagged) {
      return step("fix what stopped the tagged build, then build again", "", c.stopCard ? "card" : c.findingsShown ? "findings" : "build");
    }
    if (!c.builtTagged) return step("build " + pdf, "", "build");
    // 2.17's "things left" is what stops access and what can stop the build: the two groups, which leave out what is fixed or mended.
    const left = ((c.groups && c.groups.stop) || 0) + ((c.groups && c.groups.access) || 0);
    if (left > 0) {
      const things = countPhrase(left, "thing", "things");
      return step("download your PDF, or change " + things + " in your file and choose it again", "The page keeps your pictures and alt text while it stays open.", "result");
    }
    return step("download your PDF", "Then check the lists below it yourself.", "result");
  }

  /**
   * The one thing to do next (2.12), as words and where its link goes, or null when there is nothing to say
   * (a converted deck that still names a .tex, whose advice says what to do).
   *
   * @param {{convert?:boolean, pictures:number, noAlt:number, bibFiles?:number, otherFiles?:number, deckTexFiles?:number,
   *   groups?:object, built?:boolean, tagged?:boolean, builtTagged?:boolean, builtUntagged?:boolean,
   *   stopped?:boolean, stopCard?:boolean, findingsShown?:boolean}} c
   *   groups: what is still to do (groupCounts), so a thing fixed in the copy or mended by our build is not there.
   *   tagged: the next build will be tagged, so the words name the button "Build tagged PDF" (2.13).
   *   built: the PDF on the page is current. builtTagged and builtUntagged say how that build went (2.17).
   *   stopped: the stopped-build box is on screen (2.18).
   * @returns {{text:string, rest:string, to:string, link:string}|null}
   */
  function nextStep(c) {
    const step = function (text, to, link) {
      return { text: "Next: " + text + ".", rest: "", to: to, link: link };
    };
    const buildLink = "Go to " + (c.tagged ? "Build tagged PDF" : "Build PDF");
    const pdf = c.tagged ? "the tagged PDF" : "the PDF";
    if (c.built) return nextAfterBuild(c, buildLink, pdf);
    const pictures = function (n) {
      return countPhrase(n, "picture", "pictures");
    };
    const addOther = function () {
      return step("add " + countPhrase(c.otherFiles, "other file", "other files"), "files", "Go to your other files");
    };
    if (c.convert) return c.otherFiles > 0 ? addOther() : step("convert your slides", "slides", "Go to Convert your slides");
    if (c.deckTexFiles > 0) return null;
    if (c.pictures > 0) return step("add " + pictures(c.pictures), "pictures", "Go to step 2");
    // 2.18: with the stopped-build box on screen, "build" would be untrue. A missing picture is named above.
    if (c.stopped) {
      const to = c.stopCard ? "card" : c.findingsShown ? "findings" : "build";
      return { text: "Next: fix what stopped the build, then build again.", rest: "", to: to, link: NEXT_LINKS[to] || buildLink };
    }
    if (c.bibFiles > 0) return step("add " + countPhrase(c.bibFiles, "bibliography file", "bibliography files"), "bib", "Go to your bibliography files");
    if (c.otherFiles > 0) return addOther();
    // 2.12: what the slides converter left for the person comes before "build", or the line would contradict the
    // "things need you before the build" announcement.
    if (c.decide > 0) return step("decide the " + (c.decide === 1 ? "thing" : c.decide + " things") + " left for you, then build " + pdf, "converted", "Go to What the converter changed");
    if (c.noAlt > 0) return step("describe " + pictures(c.noAlt), "pictures", "Go to step 2");
    // 2.18: whether or not the page has a ready-made change for it. "Or build now and see." is shown and not spoken.
    const stops = (c.groups && c.groups.stop) || 0;
    if (stops > 0) {
      const found = step("look at the " + (stops === 1 ? "1 thing" : stops + " things") + " that can stop the build", "findings", "Go to step 3");
      found.rest = "Or build now and see.";
      return found;
    }
    return step("build " + pdf, "build", buildLink);
  }

  /**
   * Failed machine checks the page can say in its own words, each with the card that fixes it (2.17). A row is added
   * only where an invented file has been built that fails the check and has that card.
   */
  const FAILED_CHECK_CARDS = Object.freeze([
    Object.freeze({ clause: "8.11.1", test: 1, rule: 39, title: "No document title", lead: "Your file has no title.", rest: "A screen reader reads the title when the PDF opens." }),
  ]);

  /**
   * The page's words and the open finding for one failed check, or null when the page has no card for it.
   * The title is matched as well as the rule number, because one rule can give several cards.
   *
   * @param {{clause:string, test:number}} failed - one of the validator's failedRules
   * @param {Array<object>} openFindings
   * @returns {{lead:string, rest:string, finding:object}|null}
   */
  function failedCheckCard(failed, openFindings) {
    const row = FAILED_CHECK_CARDS.filter(function (r) {
      return failed && String(failed.clause) === r.clause && Number(failed.test) === r.test;
    })[0];
    if (!row) return null;
    const finding = (openFindings || []).filter(function (f) {
      return f.rule === row.rule && f.title === row.title;
    })[0];
    return finding ? { lead: row.lead, rest: row.rest, finding: finding } : null;
  }

  /**
   * The counts of the check's one announcement. The caller adds the sentences about kept work, the bibliography and other
   * files, and ends with nextStep()'s words (2.12), so the announcement ends with what the "Next" line says.
   */
  function checkAnnouncement(counts) {
    const parts = [];
    if (counts.pictures > 0) parts.push(countPhrase(counts.pictures, "picture", "pictures") + " to add");
    if (counts.noAlt > 0) parts.push(counts.noAlt + (counts.noAlt === 1 ? " needs" : " need") + " alt text");
    groupClauses(counts.groups).forEach(function (clause) {
      parts.push(clause);
    });
    // 2.18: what converting deals with is a sentence of its own, after the counts.
    const deals = counts.convertDeals > 0 ? " " + convertDealsSentence(counts.convertDeals) : "";
    const slides = deals + (counts.convert ? " These are beamer slides." : "");
    // 6.18c: a converted deck that still names a .tex nobody folded in cannot build yet; the caller adds what to do about it.
    if (parts.length === 0 && counts.convertDeals > 0) return "Check finished." + slides;
    if (parts.length === 0 && counts.deckTexFiles > 0) return "Check finished. Your file is not ready to build yet." + slides;
    if (parts.length === 0) return "Check finished. Your file is ready to build." + slides;
    return "Check finished. " + parts.join(", ") + "." + slides;
  }

  // ── Slides (6.6b, D-94): the beamer panel, the converted file, the projector PDF ──

  /** The rule the check reports for a deck that uses the beamer class (check.mjs, CLASS). */
  const BEAMER_RULE = 101;

  /** True when the check's findings include rule 101, "Slides that use beamer". */
  function isBeamerDeck(findings) {
    return (findings || []).some(function (f) {
      return f.rule === BEAMER_RULE;
    });
  }

  /** "talk.tex" gives "talk-ltx-talk.tex"; a name that already ends that way keeps it. */
  function convertedName(texName) {
    const last = lastPart(texName || "");
    const base = last.replace(/\.tex$/i, "") || "slides";
    return (/-ltx-talk$/i.test(base) ? base : base + "-ltx-talk") + ".tex";
  }

  /** "talk-ltx-talk.tex" gives "talk-ltx-talk-projector.pdf". */
  function projectorName(texName) {
    return downloadName(texName).replace(/\.pdf$/i, "") + "-projector.pdf";
  }

  /** The words of the one announcement after a conversion. The check that follows adds its own sentence to it. */
  function convertedAnnouncement(changes, left) {
    return "Converted to ltx-talk. " + countPhrase(changes, "change", "changes") + " made" + (left > 0 ? ", " + left + " left for you to decide." : ".");
  }

  /** When "Convert and build PDF" stops after converting (2.12): how many things need the person. Missing alt text is not one. */
  function mustStopSentence(count) {
    return "Converted. " + countPhrase(count, "thing needs", "things need") + " you before the build.";
  }

  /**
   * What to do about the .tex files a converted deck still names (6.18b). A converted deck is built as one file, so a .tex
   * cannot be sent beside it: it has to be folded in, which happens when Convert is given the file. `hasZip` is true when the
   * deck came from a ZIP, and then the file goes into the ZIP; otherwise it is added under the other-files panel's heading.
   *
   * @param {string[]} names the file names, e.g. ["part-two.tex"]
   * @param {boolean} hasZip
   * @returns {string} one sentence, or "" when there are no names
   */
  function deckTexAdvice(names, hasZip) {
    const list = names || [];
    if (list.length === 0) return "";
    const words = list.length === 1 ? list[0] : list.slice(0, -1).join(", ") + " and " + list[list.length - 1];
    return hasZip
      ? "Put " + words + " in your ZIP, choose the ZIP again, then press Convert and build PDF."
      : "Choose your beamer file again, add " + words + " under Add your paper's other files, then press Convert and build PDF.";
  }

  /**
   * One line of the converter's lists for a person to read, as parts so the page can set the line number in bold.
   * `leftForAPerson` items carry `outputLine`, the line in the CONVERTED file (the one the person now holds), and
   * `line`, the line in the beamer file; the page shows `outputLine` only (D-95). A `changes` item has no
   * `outputLine`, so it shows no line at all rather than a line in the wrong file. `what` can be null, and then
   * only `why` is shown. No rule number is written (2.12): nobody needs "(Rule 113)".
   *
   * @param {{rule?:number, outputLine?:number, what?:string|null, why?:string|null}} item
   * @returns {{lead:string, rest:string}} lead is "Line 57." or ""; rest is the words
   */
  function convertItemParts(item) {
    const it = item || {};
    const lead = typeof it.outputLine === "number" ? "Line " + it.outputLine + "." : "";
    const words = [];
    if (it.what) words.push(/[.!?]$/.test(it.what) ? it.what : it.what + ".");
    if (it.why) words.push(it.why);
    return { lead: lead, rest: capitaliseFirst(words.join(" ")) };
  }

  /** A sentence starts with a capital on the page (6.6c). A backslash start is LaTeX and stays as written. */
  function capitaliseFirst(text) {
    const s = String(text || "");
    if (s === "" || s.charAt(0) === "\\") return s;
    return s.charAt(0).toUpperCase() + s.slice(1);
  }

  // ── Parcel 7: stop a build for a missing picture (D-64), keep work across a same-named file (D-66) ──

  /**
   * What the page says when Build is pressed with pictures it listed still missing (D-64). The count and the
   * first path; the wording for one picture is the plan's.
   *
   * @param {string[]} targets - the paths of the pictures with no file, in the order of the file
   */
  function missingPicturesMessage(targets) {
    const list = targets || [];
    if (list.length === 0) return "";
    if (list.length === 1) return "Add 1 more picture before you build: " + list[0] + ". The build cannot finish without it.";
    const others = list.length - 1;
    return "Add " + list.length + " more pictures before you build: " + list[0] + " and " + others + " other" + (others === 1 ? "" : "s") + ". The build cannot finish without them.";
  }

  /**
   * "Kept 3 pictures and 2 alt texts." (D-66), or "" when nothing was kept.
   *
   * @param {number} pictures
   * @param {number} alts
   */
  function keptSentence(pictures, alts) {
    const parts = [];
    if (pictures > 0) parts.push(countPhrase(pictures, "picture", "pictures"));
    if (alts > 0) parts.push(countPhrase(alts, "alt text", "alt texts"));
    return parts.length ? "Kept " + parts.join(" and ") + "." : "";
  }

  /**
   * Moves what was held for the pictures of the last check onto the pictures of a new check of a file with
   * the same name (D-66). A picture is the same picture when its line and path are both unchanged; failing
   * that, when its path occurs once in each check (the person added a line above it). Each old picture is
   * used once and each new picture is given at most one.
   *
   * @param {Array<{line:number, target:string}>} oldRefs
   * @param {Array<{line:number, target:string}>} newRefs
   * @param {Object<string, *>} byOldIndex - values keyed by the old picture's index
   * @returns {Object<string, *>} the same values keyed by the new picture's index
   */
  function mapByRef(oldRefs, newRefs, byOldIndex) {
    const out = {};
    const taken = new Set();
    Object.keys(byOldIndex || {}).forEach(function (key) {
      const old = (oldRefs || [])[Number(key)];
      if (!old) return;
      // B2c: a picture in an added .tex names that file, so the same line and path in another file is another picture.
      const same = function (r) {
        return r.target === old.target && (r.file || "") === (old.file || "");
      };
      let at = (newRefs || []).findIndex(function (r, i) {
        return !taken.has(i) && r.line === old.line && same(r);
      });
      if (at === -1) {
        const oldCount = oldRefs.filter(same).length;
        const candidates = [];
        (newRefs || []).forEach(function (r, i) {
          if (same(r) && !taken.has(i)) candidates.push(i);
        });
        if (oldCount === 1 && candidates.length === 1) at = candidates[0];
      }
      if (at === -1) return;
      taken.add(at);
      out[at] = byOldIndex[key];
    });
    return out;
  }

  // ── Step 4 and the result (2.4f parcel 5, UX-PLAN.md § 3) ─────────────────

  /**
   * The short list above the Build button: what is and is not ready, one entry for each thing that
   * applies, or the one "Everything is in place." entry when nothing does.
   *
   * @param {{pictures:number, added:number, noAlt:number, groups?:object, bibTotal?:number, bibMissing?:number, biber?:boolean}} c
   *   pictures: how many the file uses; added: how many of those have a file; noAlt: how many still have no
   *   alt text; groups: what step 3 lists, counted by groupCounts; bibTotal: .bib files the source names;
   *   bibMissing: how many of those are not added (0 when a .bbl is added); biber: needs Biber and no .bbl.
   * @returns {Array<{key:string, icon:string, lead:string, rest:string}>}
   */
  function readinessLines(c) {
    const out = [];
    if (c.convert) {
      out.push({
        key: "convert",
        icon: "warning",
        lead: "Convert the slides to ltx-talk first.",
        rest: "The service cannot build beamer slides. Press Convert and build PDF, under Convert your slides.",
      });
    }
    if (c.pictures > c.added) {
      out.push({
        key: "pictures",
        icon: "upload",
        lead: c.added + " of " + countPhrase(c.pictures, "picture", "pictures") + " added.",
        rest: "The build stops if a picture is missing.",
      });
    }
    if (c.noAlt > 0) {
      out.push({
        key: "alt",
        icon: "missingAlt",
        lead: countPhrase(c.noAlt, "picture still has", "pictures still have") + " no alt text.",
        rest: "You can still build.",
      });
    }
    // 4.18b: the bibliography, as in the needs list (4.18), after the alt text line and before the fixes line.
    // A .bib the source names and the person has not added stops the build (the service refuses it, 422); a Biber
    // source with no .bbl still builds, with its citations missing. Measured against the local service, 11 December 2026.
    if (c.bibMissing > 0) {
      out.push({
        key: "bib",
        icon: "upload",
        lead: c.bibTotal - c.bibMissing + " of " + countPhrase(c.bibTotal, "bibliography file", "bibliography files") + " added.",
        rest: "The build stops if a bibliography file is missing. A .bbl file can stand in for them.",
      });
    }
    if (c.biber) {
      out.push({
        key: "biber",
        icon: "warning",
        lead: "Your file needs Biber.",
        rest: "The PDF builds with its citations missing unless you add the .bbl file Biber makes, under " + BIB_PANEL_NAME + ".",
      });
    }
    // B2c: the other files the check asked for. The service refuses a build with one missing (422 missing-file).
    if (c.filesMissing > 0) {
      out.push({
        key: "files",
        icon: "upload",
        lead: c.filesTotal - c.filesMissing + " of " + countPhrase(c.filesTotal, "other file", "other files") + " added.",
        rest: "The build stops if one is missing.",
      });
    }
    const left = shortGroupClauses(c.groups);
    if (left.length > 0) {
      // "You can still build" is not said beside something that stops the build, or that may (2.14).
      const blocked = c.convert || c.pictures > c.added || c.bibMissing > 0 || c.filesMissing > 0 || c.groups.stop > 0;
      out.push({
        key: "fixes",
        icon: "pencil",
        lead: "Left: " + left.join(", ") + ".",
        rest: blocked ? "" : "You can still build.",
      });
    }
    if (out.length === 0) out.push({ key: "ok", icon: "checkCircle", lead: "Everything is in place.", rest: "" });
    return out;
  }

  /** A small, stable string hash (djb2) of a string or byte array. Not for security: only to tell two builds' inputs apart. */
  function hashOf(value) {
    let h = 5381;
    const isText = typeof value === "string";
    for (let i = 0; i < value.length; i++) {
      h = ((h << 5) + h + (isText ? value.charCodeAt(i) : value[i])) | 0;
    }
    return String(h >>> 0);
  }

  /**
   * What a build was made from: the text sent and each file sent (path, size, hash), so the page can tell
   * later that a picture or the alt text has changed since. Two builds from the same inputs give the same string.
   *
   * @param {string} text
   * @param {Array<{path:string, bytes:Uint8Array}>} files
   */
  function buildSignature(text, files) {
    const parts = [String(text.length) + ":" + hashOf(text)];
    (files || [])
      .slice()
      .sort(function (a, b) {
        return a.path < b.path ? -1 : a.path > b.path ? 1 : 0;
      })
      .forEach(function (f) {
        parts.push(f.path + ":" + f.bytes.length + ":" + hashOf(f.bytes));
      });
    return parts.join("|");
  }

  /** Why an untagged PDF has no tags: "asked" (the person built without), "off" (never switched on) or "on". */
  const UNTAGGED_WHY = Object.freeze({
    asked: "Tagging was switched off for this build.",
    off: "Tagging was not switched on.",
    on: "Tagging was switched on, but it did not work for this file.",
  });

  /**
   * The outcome box at the top of "Your PDF". Words and an icon, never colour alone.
   *
   * @param {{status:string, failedRules:Array}} validation
   * @param {{tagged?:boolean}} [tags] - the build's `tags`; `tagged === false` is a PDF with no tags
   * @param {{tagging?:string, noAlt?:number, tagged?:boolean}} [options] - tagging: a key of UNTAGGED_WHY; noAlt: pictures
   *   with no alt text; tagged: tagging was on for this build, so the words say "with tags" (2.13)
   * @returns {{key:string, icon:string, lead:string, rest:string, announcement:string, untagged:boolean, noAlt:number}}
   */
  function outcomeSummary(validation, tags, options) {
    const v = validation || {};
    const opts = options || {};
    const failed = (v.failedRules || []).length;
    const untagged = Boolean(tags) && tags.tagged === false;
    if (untagged) {
      const why = UNTAGGED_WHY[opts.tagging] || UNTAGGED_WHY.off;
      return {
        key: "failed",
        icon: "warning",
        lead: "Built, but the PDF has no tags.",
        rest: "A screen reader cannot read its headings, pictures or maths. " + why,
        announcement: "PDF built, but it has no tags, so a screen reader cannot read its headings, pictures or maths.",
        untagged: true,
        noAlt: 0,
      };
    }
    // 2.13: the end sentence says "tagged" when the build was.
    const built = opts.tagged ? "Built with tags" : "Built";
    const spoken = opts.tagged ? "Tagged PDF built" : "PDF built";
    if (v.status === "PASSED") {
      const noAlt = opts.noAlt > 0 ? opts.noAlt : 0;
      return {
        key: "passed",
        icon: "checkCircle",
        lead: built + ". It passed the PDF/UA-2 machine checks.",
        rest: "A pass is not a screen reader test. Check the lists below yourself.",
        announcement: spoken + ". It passed the PDF/UA-2 machine checks. This is not a screen reader test." + (noAlt ? " " + noAltSentence(noAlt) : ""),
        untagged: false,
        noAlt: noAlt,
      };
    }
    if (v.status === "FAILED") {
      const lead = built + ", but it failed " + countPhrase(failed, "PDF/UA-2 machine check", "PDF/UA-2 machine checks") + ".";
      return { key: "failed", icon: "warning", lead: lead, rest: "The checks it failed are listed below.", announcement: spoken + ", but it failed " + countPhrase(failed, "PDF/UA-2 machine check", "PDF/UA-2 machine checks") + ".", untagged: false, noAlt: 0 };
    }
    return {
      key: "skipped",
      icon: "warning",
      lead: built + ". The PDF/UA-2 checker was not available, so the PDF was not checked.",
      rest: "Check the lists below yourself.",
      announcement: spoken + ". The PDF/UA-2 checker was not available, so it was not checked.",
      untagged: false,
      noAlt: 0,
    };
  }

  /**
   * The numbered list "Pictures and their alt text". LaTeX falls back to the file name when a picture has no
   * alt text (API.md item 269), so a figure whose alt text is empty or is the name of a file the build used is
   * "No alt text", and says which picture it is.
   *
   * @param {Array<{alt:string}>} figures - from the PDF's tags, in document order
   * @param {Array<{line:number, target:string, path:string}>} used - the pictures the build read
   * @returns {Array<{missing:boolean, alt:string, where:string}>}
   */
  function figureRows(figures, used) {
    const list = used || [];
    return (figures || []).map(function (f) {
      const alt = f && typeof f.alt === "string" ? f.alt.trim() : "";
      if (alt) {
        const hit = list.filter(function (u) {
          return u.path === alt || u.target === alt;
        })[0];
        if (!hit) return { missing: false, alt: alt, where: "" };
        return { missing: true, alt: "", where: hit.target + ", line " + hit.line + "." };
      }
      return { missing: true, alt: "", where: "" };
    });
  }

  /**
   * LaTeX's warnings in plain words (UX-PLAN.md § 3, "Notes from LaTeX"). Package notes (`notMarkedCompatible`)
   * need no action and are grouped into two short lists. The other three kinds can point at a real fault, so
   * they go in a second group that is shown first.
   *
   * @param {{tagpdf?:string[], luamml?:string[], missingCharacters?:string[], notMarkedCompatible?:string[]}} warnings
   * @param {string} status - the validation status: PASSED, FAILED or anything else for "not checked"
   * @returns {{none:boolean, open:boolean, label:string, lookAt:Array<{kind:string, lead:string, lines:string[]}>,
   *            packages:{lead:string, partly:string[], unrated:string[], other:string[]}|null}}
   */
  function latexNotes(warnings, status, explained) {
    const w = warnings || {};
    const LOOK_KINDS = [
      { key: "missingCharacters", lead: "LaTeX could not find these characters in the font, so they may be missing from the PDF:" },
      { key: "tagpdf", lead: "LaTeX reported a problem with how the PDF is tagged:" },
      { key: "luamml", lead: "LaTeX reported a problem turning a formula into MathML:" },
    ];
    const lookAt = [];
    LOOK_KINDS.forEach(function (k) {
      const seen = {};
      const lines = [];
      (w[k.key] || []).forEach(function (raw) {
        // LaTeX repeats a missing-character line on every pass, so each one is listed once. Real example:
        // "Missing character: There is no ☃ (U+2603) in font [lmroman12-regular]:+tlig;!" (a local build, 4 December 2026; it came three times).
        const m = k.key === "missingCharacters" ? /There is no (.+?) \((U\+[0-9A-Fa-f]+)\) in font/.exec(String(raw)) : null;
        const line = m ? m[1] + " (" + m[2] + ")" : String(raw);
        if (seen[line]) return;
        seen[line] = true;
        lines.push(line);
      });
      if (lines.length) lookAt.push({ kind: k.key, lead: k.lead, lines: lines });
    });

    const partly = [];
    const unrated = [];
    const other = [];
    (w.notMarkedCompatible || []).forEach(function (raw) {
      const m = /^\s*(.+?)\s*\(([^)]*)\)\s*$/.exec(String(raw));
      if (!m) {
        other.push(String(raw));
        return;
      }
      const name = m[1].replace(/\.sty$/i, "");
      const rating = m[2].toLowerCase();
      if (rating === "partially compatible") partly.push(name);
      else if (rating === "unknown") unrated.push(name);
      else other.push(name + " (" + m[2] + ")");
    });
    const hasPackages = partly.length + unrated.length + other.length > 0;

    const passed = status === "PASSED";
    const failed = status === "FAILED";
    let packages = null;
    if (hasPackages) {
      const base = "The LaTeX team has not yet marked these packages as fully tested with tagging. ";
      // 2.11: "nothing to change" is about the list of packages only, so it is not said under a warning.
      const tail = passed
        ? lookAt.length === 0
          ? "Your PDF passed its checks, so there is nothing to change."
          : ""
        : failed
          ? explained ? "" : "They could be related to the checks the PDF failed." // 2.18: every failed check is already said, so the packages are not the cause
          : "The PDF was not checked, so this page cannot say whether they matter.";
      packages = { lead: (base + tail).trim(), partly: partly, unrated: unrated, other: other };
    }

    const none = lookAt.length === 0 && !hasPackages;
    const lookCount = lookAt.reduce(function (n, g) {
      return n + g.lines.length;
    }, 0);
    let label = "Notes from LaTeX";
    let open = false;
    if (failed && !explained) {
      label = "Notes from LaTeX: these may be the cause";
      open = true;
    } else if (lookCount > 0) {
      label = "Notes from LaTeX: " + lookCount + " to look at";
      open = true;
    } else if (passed) {
      label = "Notes from LaTeX: nothing you need to do";
    }
    return { none: none, open: open, label: label, lookAt: lookAt, packages: packages };
  }

  // ── A stopped build, and a build without tags (roadmap 2.11) ──────────────

  /**
   * The check rules whose own words in check-rules.mjs (or, for rule 35, missing-packages.mjs) say the build stops
   * or errors, or that a command or environment does not exist: 3 a \title or \author command; 6 \\ after a display;
   * 7 fleqn-style options; 8 a redefined command; 14 fleqn; 17 a TikZ maths matrix; 18 \kill or tabbing;
   * 19 pdfTeX commands; 20 inputenc; 21 \DeclareUnicodeCharacter; 23 a list of contents in an AMS class;
   * 25 microtype; 26 enumitem options; 27 xy; 29 LaTeX's own tagging code; 31 minted; 32 verbatim;
   * 33 \flushleft on its own; 35 a missing package; 36 list, float or proof. Slides: 103 to 107, 109, 112 to 114, 118.
   */
  const CAN_STOP_RULES = Object.freeze([3, 6, 7, 8, 14, 17, 18, 19, 20, 21, 23, 25, 26, 27, 29, 31, 32, 33, 35, 36, 103, 104, 105, 106, 107, 109, 112, 113, 114, 118]);

  const MISSING_PACKAGE_RULE = 35;
  const PACKAGE_EXTENSIONS = Object.freeze({ class: ".cls", package: ".sty" });
  const DEFAULT_LANGUAGE = "en-GB";
  const DIFF_LIMIT = 4000; // more line changes than this and no line is mapped: none shown rather than a wrong one
  const COMMON_COMMANDS = Object.freeze(["begin", "end", "item", "par", "documentclass", "usepackage", "relax"]);

  function splitLines(text) {
    return String(text).split(/\r\n|\r|\n/);
  }

  /**
   * For each line of `copy`, the line of `original` it came from. Myers' diff over whole lines.
   * @returns {Array<{line:number}|{added:true}|null>|null} 1-based; `added` is a line the copy has and the
   *   original has not; null is a line that cannot be told. The whole answer is null past DIFF_LIMIT changes.
   */
  function lineMap(original, copy) {
    const a = splitLines(original);
    const b = splitLines(copy);
    const n = a.length;
    const m = b.length;
    const max = Math.min(n + m, DIFF_LIMIT);
    const v = { 1: 0 };
    const trace = [];
    let found = false;
    for (let d = 0; d <= max && !found; d += 1) {
      trace.push(Object.assign({}, v));
      for (let k = -d; k <= d; k += 2) {
        let x = k === -d || (k !== d && v[k - 1] < v[k + 1]) ? v[k + 1] : v[k - 1] + 1;
        let y = x - k;
        while (x < n && y < m && a[x] === b[y]) {
          x += 1;
          y += 1;
        }
        v[k] = x;
        if (x >= n && y >= m) {
          found = true;
          break;
        }
      }
    }
    if (!found) return null;

    // Walk the trace back, noting for each copy line whether it was kept (and from where) or inserted.
    const steps = []; // in reverse order: ["same", x, y], ["ins", y], ["del", x]
    let x = n;
    let y = m;
    for (let d = trace.length - 1; d >= 0; d -= 1) {
      const at = trace[d];
      const k = x - y;
      const down = k === -d || (k !== d && at[k - 1] < at[k + 1]);
      const prevK = down ? k + 1 : k - 1;
      const prevX = d === 0 ? 0 : at[prevK];
      const prevY = d === 0 ? 0 : prevX - prevK;
      while (x > prevX && y > prevY) {
        steps.push(["same", x, y]);
        x -= 1;
        y -= 1;
      }
      if (d > 0) {
        steps.push(down ? ["ins", y] : ["del", x]);
        x = prevX;
        y = prevY;
      }
    }
    steps.reverse();

    const out = new Array(m).fill(null);
    let removed = [];
    let inserted = [];
    // A run of changes between two kept lines: equal counts are lines the page changed, in place. Only insertions are
    // the page's own lines. Anything else cannot be told.
    const flush = function () {
      inserted.forEach(function (copyLine, i) {
        if (removed.length === inserted.length) out[copyLine - 1] = { line: removed[i] };
        else if (removed.length === 0) out[copyLine - 1] = { added: true };
      });
      removed = [];
      inserted = [];
    };
    steps.forEach(function (step) {
      if (step[0] === "same") {
        flush();
        out[step[2] - 1] = { line: step[1] };
      } else if (step[0] === "ins") inserted.push(step[1]);
      else removed.push(step[1]);
    });
    flush();
    return out;
  }

  /** The person's line for line `copyLine` of the copy that was built: {line}, {added:true} or null (unknown). */
  function mapCopyLine(original, copy, copyLine) {
    if (!copyLine) return null;
    if (original === copy) return { line: copyLine };
    const map = lineMap(original, copy);
    return map ? map[copyLine - 1] || null : null;
  }

  /** LaTeX's stop that only the end of the file shows (4.64): tagpdf's count of paragraphs. */
  function isCountStop(message) {
    return /number of automatic begin/.test(String(message || ""));
  }

  /**
   * The service's count-stop sentence with its line numbers (of the copy) turned into the person's, or unchanged when
   * it cannot be done safely: only when the sentence names "your file" alone and every number maps to a person's line.
   */
  function mapCountSentence(sentence, original, copy) {
    const text = String(sentence || "");
    const places = text.match(/ of (?!the document\b)[^.,;]+?(?=[ .,;])/g) || [];
    if (original === copy || places.length === 0) return text;
    if (!places.every(function (p) { return p === " of your"; })) return text;
    const map = lineMap(original, copy);
    let ok = Boolean(map);
    const out = text.replace(/\bline (\d+)/g, function (whole, number) {
      const at = map && map[Number(number) - 1];
      if (!at || !at.line) ok = false;
      return at && at.line ? "line " + at.line : whole;
    });
    return ok ? out : text;
  }

  /**
   * Is the file LaTeX names one the person gave the page? The service gives a base name, or "your file" for the main
   * one; `sentPaths` are the added files' paths. Anything else is LaTeX's own.
   */
  function isPersonsFile(file, sentPaths) {
    if (!file || file === "your file") return true;
    return (sentPaths || []).some(function (path) {
      return lastPart(path) === file;
    });
  }

  /** The `\DocumentMetadata{...}` that is not in a comment: {start, end} of the braces' contents and the whole, or null. */
  function findMetadata(text) {
    const source = String(text);
    let i = 0;
    while (i < source.length) {
      const ch = source[i];
      if (ch === "%") {
        const end = source.indexOf("\n", i);
        i = end === -1 ? source.length : end;
      } else if (ch !== "\\") {
        i += 1;
      } else if (source.startsWith("\\DocumentMetadata", i) && !/[A-Za-z@]/.test(source[i + 17] || "")) {
        let at = i + 17;
        while (/\s/.test(source[at] || "")) at += 1;
        if (source[at] !== "{") return null;
        let depth = 0;
        for (let j = at; j < source.length; j += 1) {
          if (source[j] === "\\") j += 1;
          else if (source[j] === "%") {
            const end = source.indexOf("\n", j);
            j = end === -1 ? source.length : end - 1;
          } else if (source[j] === "{") depth += 1;
          else if (source[j] === "}") {
            depth -= 1;
            if (depth === 0) return { start: i, end: j + 1, body: source.slice(at + 1, j) };
          }
        }
        return null;
      } else {
        i += 2; // an escaped character, so \% is not a comment
      }
    }
    return null;
  }

  /** True when the build of this source would tag the PDF: \DocumentMetadata asks for it. */
  function tagsSwitchedOn(text) {
    const found = findMetadata(text);
    if (!found) return false;
    const body = found.body.replace(/(^|[^\\])%.*$/gm, "$1");
    return /(^|[,{\s])testphase\s*=/.test(body) || /(^|[,{\s])tagging\s*=\s*\{?\s*on\b/.test(body);
  }

  /**
   * The same source built without tags: the whole \DocumentMetadata is taken out, because many real papers stop as
   * soon as there is such a line of any kind (2.14: of 20 papers, 17 gave a PDF with no line and 7 with `tagging=off`).
   * A file that cannot build with no line (an ltx-talk deck, or one using the tagging code's own commands) keeps the
   * language and `tagging=off`. Either way no PDF/UA claim is made, and the number of lines is unchanged, so LaTeX's
   * line numbers still point at the same lines.
   *
   * @returns {string|null} null when there is no tagging to switch off
   */
  function sourceWithoutTags(text) {
    if (!tagsSwitchedOn(text)) return null;
    const source = String(text);
    const found = findMetadata(source);
    const breaks = (source.slice(found.start, found.end).match(/\r\n|\r|\n/g) || []).join("");
    const code = source.replace(/(^|[^\\])%.*$/gm, "$1");
    if (!NEEDS_LINE_PATTERN.test(code)) return source.slice(0, found.start) + breaks + source.slice(found.end);
    const lang = /(^|[,{\s])lang\s*=\s*\{?\s*([A-Za-z]{2,3}(?:-[A-Za-z0-9]+)*)/.exec(found.body);
    const next = "\\DocumentMetadata{lang=" + (lang ? lang[2] : DEFAULT_LANGUAGE) + ", tagging=off}" + breaks;
    return source.slice(0, found.start) + next + source.slice(found.end);
  }

  /**
   * The service's "What to try" without its opening "not in your file" sentence, which the box's first line has
   * already said (2.14). A service that does not send it, or any other sentence, is returned as it was.
   */
  function withoutNotYours(fix) {
    return String(fix || "").replace(NOT_YOURS_OPENING, "");
  }

  /**
   * The picture LaTeX could not find, as it wrote it, or null when the message is not about a missing picture. With
   * no ending only a picture is named so (the service's rule since 4.74): a missing \input, class or package has one.
   */
  function missingPictureFile(message) {
    const text = String(message || "");
    const m = /File [`']([^'`]+)' not found/.exec(text);
    if (!m) return null;
    const target = m[1];
    const ext = extensionOf(target);
    if (ext ? EXTENSION_ORDER.indexOf(ext) !== -1 : /using draft setting/.test(text) || GRAPHICS_MISSING_PATTERN.test(text)) return target;
    return null;
  }

  /** The path to send an upload under for a picture LaTeX asked for by `target`, or null when the names differ. */
  function latePicturePath(target, uploadName) {
    const ref = { target: target };
    if (namesFor(ref).indexOf(String(uploadName).toLowerCase()) === -1) return null;
    return isImageName(target) ? target : target + "." + extensionOf(uploadName);
  }

  /** The missing-package need that has a card in the other-files panel for this finding, or undefined (D-368). */
  function cardNeedFor(finding, body, isBeamer) {
    if (!finding || finding.rule !== MISSING_PACKAGE_RULE || !body || !Array.isArray(body.loads)) return undefined;
    return (body.needs || []).filter(function (need) {
      const ext = PACKAGE_EXTENSIONS[need.kind];
      if (!ext || !need.name || (isBeamer && need.kind === "class" && need.name.toLowerCase() === "beamer")) return false;
      return need.line === finding.line && (need.from || "") === (finding.file || "") && String(finding.fix || "").indexOf(need.name + ext) !== -1;
    })[0];
  }

  /** The findings without those that a missing-file card already says, so each is counted and drawn once. */
  function findingsWithoutCards(body, isBeamer) {
    return ((body && body.findings) || []).filter(function (f) {
      return !cardNeedFor(f, body, isBeamer);
    });
  }

  function commandsIn(text) {
    return (String(text || "").match(/\\[A-Za-z@]+/g) || []).filter(function (c) {
      return COMMON_COMMANDS.indexOf(c.slice(1)) === -1;
    });
  }

  /**
   * The open card to offer in the stopped-build box: one whose line or command is the stop's (matched), else the
   * first that can stop a build (not matched, so the words do not claim it was the cause). Null when there is none.
   *
   * @param {Array<object>} findings - open findings, in the order step 3 lists them
   * @param {{line:number|null, file:string, context:string[]}} stop - the person's line, the file ("" for the main one)
   * @param {function(object):string} lineTextOf - a finding's source line
   * @returns {{finding:object, matched:boolean}|null}
   */
  function pickStopCard(findings, stop, lineTextOf) {
    // 2.15: a finding our build does something about is never offered as the cause of a stop.
    const can = (findings || []).filter(function (f) {
      return CAN_STOP_RULES.indexOf(f.rule) !== -1 && !ourBuildGroup(f);
    });
    if (can.length === 0) return null;
    const head = (stop.context || [])[0] || "";
    const read = commandsIn(head);
    const last = read.length ? read[read.length - 1] : "";
    const byLine = can.filter(function (f) {
      return stop.line && f.line === stop.line && (f.file || "") === (stop.file || "");
    })[0];
    const byCommand =
      last &&
      can.filter(function (f) {
        return commandsIn(lineTextOf(f) + " " + (f.explanation || "")).indexOf(last) !== -1;
      })[0];
    if (byLine || byCommand) return { finding: byLine || byCommand, matched: true };
    const error = can.filter(function (f) {
      return f.severity === "error";
    })[0];
    return { finding: error || can[0], matched: false };
  }

  /** "2 pictures have no alt text. A screen reader will say nothing useful for them." */
  function noAltSentence(count) {
    return countPhrase(count, "picture has", "pictures have") + " no alt text.";
  }

  /**
   * 4.80: the notes to show for the service's `pictureFonts`: the faulty pictures first, then any that could not be
   * looked at. `before` and `after` stand round one name; with several, `before` leads a list of `names`.
   */
  function pictureFontNotes(found) {
    const words = window.LatexPdfConfig.PICTURE_FONT_WORDS;
    return ["faulty", "unchecked"]
      .map(function (kind) {
        const names = ((found && found[kind]) || []).filter(function (name) {
          return typeof name === "string" && name !== "";
        });
        if (!names.length) return null;
        const w = words[kind];
        const one = names.length === 1;
        return { kind: kind, names: names, before: one ? w.one[0] : w.many, after: one ? w.one[1] : "", advice: one ? w.adviceOne : w.adviceMany };
      })
      .filter(Boolean);
  }

  // ── Bytes and base64 ──────────────────────────────────────────────────────

  /** Base64 of an ArrayBuffer or Uint8Array, in chunks so a big file cannot overflow the call stack. */
  function bytesToBase64(bytes) {
    const view = bytes instanceof Uint8Array ? bytes : new Uint8Array(bytes);
    const CHUNK = 0x8000;
    let binary = "";
    for (let i = 0; i < view.length; i += CHUNK) {
      binary += String.fromCharCode.apply(null, view.subarray(i, i + CHUNK));
    }
    return btoa(binary);
  }

  /** A Blob of the given type from a base64 string. */
  function base64ToBlob(base64, type) {
    const binary = atob(base64);
    const out = new Uint8Array(binary.length);
    for (let i = 0; i < binary.length; i++) out[i] = binary.charCodeAt(i);
    return new Blob([out], { type: type });
  }

  /**
   * Highlight a person's own LaTeX with the site's Prism (D-90). The class goes on the code
   * element only, so the box keeps its own look. When Prism or its LaTeX grammar is absent the
   * plain text stays and nothing is shown. Highlighting adds spans, never text.
   */
  function highlightLatex(codeEl) {
    if (!codeEl) return;
    codeEl.classList.add("language-latex");
    const prism = window.Prism;
    if (!prism || !prism.languages || !prism.languages.latex) return;
    try {
      prism.highlightElement(codeEl);
      // Prism also puts the language class on the parent pre, and pre[class*="language-"] would restyle the box.
      // The box keeps its own look, so the class stays on the code element only.
      if (codeEl.parentElement) codeEl.parentElement.classList.remove("language-latex");
      // 2.12: Prism also makes the parent pre a Tab stop, for a box that scrolls. This box wraps its lines
      // (latex-pdf.css, .latex-pdf-context), so it never scrolls and the stop would do nothing.
      if (codeEl.parentElement) codeEl.parentElement.removeAttribute("tabindex");
    } catch (error) {
      logWarn("Prism could not highlight a line; the plain text stays", error);
    }
  }

  /** A pre.latex-pdf-context holding the person's LaTeX in a highlighted code child. */
  function latexBox(text, attrs) {
    const pre = document.createElement("pre");
    // code-block-container gives the site's code-block background, which the Prism colours were chosen against (D-92).
    pre.className = "latex-pdf-context code-block-container";
    if (attrs && attrs.id) pre.id = attrs.id;
    const code = document.createElement("code");
    code.textContent = text;
    pre.appendChild(code);
    highlightLatex(code);
    return pre;
  }

  logDebug("Utils loaded");

  return {
    highlightLatex: highlightLatex,
    latexBox: latexBox,
    EXTENSION_ORDER: EXTENSION_ORDER,
    lastPart: lastPart,
    extensionOf: extensionOf,
    isImageName: isImageName,
    downloadName: downloadName,
    namesFor: namesFor,
    pathFor: pathFor,
    matchUploads: matchUploads,
    filesToSend: filesToSend,
    filterZipEntries: filterZipEntries,
    utf8Length: utf8Length,
    base64Length: base64Length,
    estimateBodyBytes: estimateBodyBytes,
    limitProblems: limitProblems,
    tooLargeSentence: tooLargeSentence,
    FILES_PANEL_NAME: FILES_PANEL_NAME,
    formatBytes: formatBytes,
    groupFindings: groupFindings,
    isTexName: isTexName,
    isZipName: isZipName,
    lookingForName: lookingForName,
    pictureChip: pictureChip,
    altCountSentence: altCountSentence,
    thingsToFix: thingsToFix,
    listedFindings: listedFindings,
    ruleCards: ruleCards,
    needsLines: needsLines,
    needsNote: needsNote,
    nextStep: nextStep,
    fixedCount: fixedCount,
    splitByConvert: splitByConvert,
    convertDealsSentence: convertDealsSentence,
    fixedParts: fixedParts,
    failedCheckCard: failedCheckCard,
    checkAnnouncement: checkAnnouncement,
    mustStopSentence: mustStopSentence,
    ALT_RULE: ALT_RULE,
    groupOf: groupOf,
    groupCounts: groupCounts,
    groupClauses: groupClauses,
    hiddenSentence: hiddenSentence,
    findMetadata: findMetadata,
    GROUP_LABEL: GROUP_LABEL,
    isBeamerDeck: isBeamerDeck,
    convertedName: convertedName,
    projectorName: projectorName,
    convertedAnnouncement: convertedAnnouncement,
    deckTexAdvice: deckTexAdvice,
    convertItemParts: convertItemParts,
    capitaliseFirst: capitaliseFirst,
    missingPicturesMessage: missingPicturesMessage,
    keptSentence: keptSentence,
    mapByRef: mapByRef,
    readinessLines: readinessLines,
    buildSignature: buildSignature,
    outcomeSummary: outcomeSummary,
    CAN_STOP_RULES: CAN_STOP_RULES,
    lineMap: lineMap,
    mapCopyLine: mapCopyLine,
    isCountStop: isCountStop,
    mapCountSentence: mapCountSentence,
    isPersonsFile: isPersonsFile,
    tagsSwitchedOn: tagsSwitchedOn,
    sourceWithoutTags: sourceWithoutTags,
    missingPictureFile: missingPictureFile,
    withoutNotYours: withoutNotYours,
    latePicturePath: latePicturePath,
    cardNeedFor: cardNeedFor,
    findingsWithoutCards: findingsWithoutCards,
    pickStopCard: pickStopCard,
    noAltSentence: noAltSentence,
    pictureFontNotes: pictureFontNotes,
    figureRows: figureRows,
    latexNotes: latexNotes,
    bytesToBase64: bytesToBase64,
    base64ToBlob: base64ToBlob,
  };
})();
