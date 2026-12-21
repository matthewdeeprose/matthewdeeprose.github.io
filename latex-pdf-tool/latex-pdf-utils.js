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

  /** The rule that checks the \DocumentMetadata line (the service's rule 1). */
  const DOCUMENT_METADATA_RULE = 1;

  /**
   * What to say about a PDF the service built with no tags at all (`tags.tagged === false`), and where to look. It is an
   * untagged PDF, not a tagging attempt that failed (D-143: all 15 such builds in B2e). Points at the \DocumentMetadata
   * finding when the check gave one.
   *
   * @param {Array<{rule:number}>} findings - the check's findings
   */
  function untaggedNote(findings) {
    const lead = "The PDF has no tags at all, so a screen reader cannot read its structure. ";
    const given = (findings || []).some(function (f) {
      return f.rule === DOCUMENT_METADATA_RULE;
    });
    return lead + (given ? "The check found a \\DocumentMetadata problem, listed in Step 3. Fix that first." : "Tagging is switched on by a \\DocumentMetadata line at the top of your file.");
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
  function ruleCards(findings, cardLines) {
    const byRule = {};
    const order = [];
    listedFindings(findings, cardLines).forEach(function (f) {
      if (!byRule[f.rule]) {
        byRule[f.rule] = { rule: f.rule, severity: f.severity || "unknown", title: f.title, kind: f.kind, explanation: f.explanation, fix: f.fix, items: [] };
        order.push(f.rule);
      }
      byRule[f.rule].items.push(f);
    });
    const rank = function (severity) {
      const at = SEVERITY_ORDER.indexOf(severity);
      return at === -1 ? SEVERITY_ORDER.length : at;
    };
    return order
      .map(function (rule) {
        const card = byRule[rule];
        card.items.sort(function (a, b) {
          return fileOrder(a, b) || (a.line || 0) - (b.line || 0);
        });
        return card;
      })
      .sort(function (a, b) {
        return rank(a.severity) - rank(b.severity) || a.rule - b.rule;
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
        rest: "Your file uses " + (counts.pictures === 1 ? "it" : "them") + ", and the build needs the " + (counts.pictures === 1 ? "file" : "files") + ".",
      });
    }
    if (counts.noAlt > 0) {
      out.push({
        key: "alt",
        icon: "missingAlt",
        lead: countPhrase(counts.noAlt, "picture needs", "pictures need") + " alt text.",
        rest: "You can write it here.",
      });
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
    if (counts.fixes > 0) {
      out.push({
        key: "fixes",
        icon: "pencil",
        lead: countPhrase(counts.fixes, "issue", "issues") + " to fix in your file.",
        // Beamer slides cannot be built (D-78), so "the build carries on" would be untrue for them (6.6b).
        rest: counts.convert ? "Press Convert and build PDF first. The check then runs again by itself." : "The build carries on without " + (counts.fixes === 1 ? "it" : "them") + ".",
      });
    }
    return out;
  }

  /** The one announcement when a check finishes. A beamer deck adds the one thing to do next (6.6b). */
  function checkAnnouncement(counts) {
    const parts = [];
    if (counts.pictures > 0) parts.push(countPhrase(counts.pictures, "picture", "pictures") + " to add");
    if (counts.noAlt > 0) parts.push(counts.noAlt + (counts.noAlt === 1 ? " needs" : " need") + " alt text");
    if (counts.fixes > 0) parts.push(countPhrase(counts.fixes, "issue", "issues") + " to fix in your file");
    // 6.17: with other files to add, the slides sentence stops at "slides" and the caller adds convertAfterFilesSentence() once
    // the "It names ... to add." sentence has been said, so the steps come in the order the page shows them.
    const slidesFirst = " These are beamer slides.";
    const next = counts.convert ? (counts.otherFiles > 0 ? slidesFirst : slidesFirst + " Press Convert and build PDF.") : "";
    // 6.18c: a converted deck that still names a .tex nobody folded in cannot build yet; the caller adds what to do about it.
    if (parts.length === 0 && counts.deckTexFiles > 0) return "Check finished. Your file is not ready to build yet." + next;
    if (parts.length === 0) return "Check finished. Your file is ready to build." + next;
    return "Check finished. " + parts.join(", ") + "." + next;
  }

  /** The sentence that ends a beamer deck's check announcement when it names other files to add (6.17). "" for any other check. */
  function convertAfterFilesSentence(counts) {
    if (!counts.convert || !(counts.otherFiles > 0)) return "";
    return " Add " + (counts.otherFiles === 1 ? "it" : "them") + ", then press Convert and build PDF.";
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
    return "Converted to ltx-talk. " + countPhrase(changes, "change", "changes") + " made, " + left + " left for you to decide.";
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
   * only `why` is shown. `rule` 0 means no rule of the check names it, and then no "(Rule N)" is written.
   *
   * @param {{rule?:number, outputLine?:number, what?:string|null, why?:string|null}} item
   * @returns {{lead:string, rest:string}} lead is "Line 57." or ""; rest is the words and the rule number
   */
  function convertItemParts(item) {
    const it = item || {};
    const lead = typeof it.outputLine === "number" ? "Line " + it.outputLine + "." : "";
    const words = [];
    if (it.what) words.push(/[.!?]$/.test(it.what) ? it.what : it.what + ".");
    if (it.why) words.push(it.why);
    const tag = it.rule > 0 ? " (Rule " + it.rule + ")" : "";
    return { lead: lead, rest: capitaliseFirst(words.join(" ")) + tag };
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
   * @param {{pictures:number, added:number, noAlt:number, fixes:number, bibTotal?:number, bibMissing?:number, biber?:boolean}} c
   *   pictures: how many the file uses; added: how many of those have a file; noAlt: how many still have no
   *   alt text; fixes: things left to fix in the person's own file; bibTotal: .bib files the source names;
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
    if (c.fixes > 0) {
      out.push({
        key: "fixes",
        icon: "pencil",
        lead: countPhrase(c.fixes, "issue", "issues") + " left to fix in your file.",
        rest: "You can still build.",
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

  /**
   * The outcome box at the top of "Your PDF". Words and an icon, never colour alone.
   *
   * @param {{status:string, failedRules:Array}} validation
   * @param {{tagged?:boolean}} [tags] - the build's `tags`; with `tagged === false` the announcement adds that the PDF has no tags (B2c)
   * @returns {{key:string, icon:string, lead:string, rest:string, announcement:string, untagged:boolean}}
   */
  function outcomeSummary(validation, tags) {
    const v = validation || {};
    const failed = (v.failedRules || []).length;
    const untagged = Boolean(tags) && tags.tagged === false;
    const noTags = untagged ? " The PDF has no tags at all." : "";
    if (v.status === "PASSED") {
      return {
        key: "passed",
        icon: "checkCircle",
        lead: "Built. It passed the PDF/UA-2 machine checks.",
        rest: "A pass is not a screen reader test. Check the lists below yourself.",
        announcement: "PDF built. It passed the PDF/UA-2 machine checks. This is not a screen reader test." + noTags,
        untagged: untagged,
      };
    }
    if (v.status === "FAILED") {
      const lead = "Built, but it failed " + countPhrase(failed, "PDF/UA-2 machine check", "PDF/UA-2 machine checks") + ".";
      return { key: "failed", icon: "warning", lead: lead, rest: "The checks it failed are listed below.", announcement: "PDF built, but it failed " + countPhrase(failed, "PDF/UA-2 machine check", "PDF/UA-2 machine checks") + "." + noTags, untagged: untagged };
    }
    return {
      key: "skipped",
      icon: "warning",
      lead: "Built. The PDF/UA-2 checker was not available, so the PDF was not checked.",
      rest: "Check the lists below yourself.",
      announcement: "PDF built. The PDF/UA-2 checker was not available, so it was not checked." + noTags,
      untagged: untagged,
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
  function latexNotes(warnings, status) {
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
      const tail = passed
        ? "Your PDF passed its checks, so there is nothing to change."
        : failed
          ? "They could be related to the checks the PDF failed."
          : "The PDF was not checked, so this page cannot say whether they matter.";
      packages = { lead: base + tail, partly: partly, unrated: unrated, other: other };
    }

    const none = lookAt.length === 0 && !hasPackages;
    const lookCount = lookAt.reduce(function (n, g) {
      return n + g.lines.length;
    }, 0);
    let label = "Notes from LaTeX";
    let open = false;
    if (failed) {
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
    untaggedNote: untaggedNote,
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
    checkAnnouncement: checkAnnouncement,
    convertAfterFilesSentence: convertAfterFilesSentence,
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
    figureRows: figureRows,
    latexNotes: latexNotes,
    bytesToBase64: bytesToBase64,
    base64ToBlob: base64ToBlob,
  };
})();
