/**
 * Make a chart from a rendered table.
 *
 * A button under each data table hands the table to the Graph Builder through
 * that tool's own "Paste CSV" tab and textarea, so its own parser and toasts do
 * the rest. Nothing is sent to a model. Chat replies use it today.
 *
 * The button sits inside the output it was added to, so every copy, export and
 * read-aloud path of that output has to skip HOLDER_CLASS ("table-to-chart").
 *
 * Plain script, no imports. Publishes window.TableToChart.
 */
(function () {
  "use strict";

  // ── Logging configuration ───────────────────────────────────────────────
  const LOG_LEVELS = { ERROR: 0, WARN: 1, INFO: 2, DEBUG: 3 };
  const DEFAULT_LOG_LEVEL = LOG_LEVELS.WARN;
  const ENABLE_ALL_LOGGING = false;
  const DISABLE_ALL_LOGGING = false;

  function shouldLog(level) {
    if (DISABLE_ALL_LOGGING) return false;
    if (ENABLE_ALL_LOGGING) return true;
    return level <= DEFAULT_LOG_LEVEL;
  }

  function logError(message) {
    if (shouldLog(LOG_LEVELS.ERROR)) {
      const args = Array.prototype.slice.call(arguments);
      args.unshift("[TableToChart]");
      console.error.apply(console, args);
    }
  }

  function logWarn(message) {
    if (shouldLog(LOG_LEVELS.WARN)) {
      const args = Array.prototype.slice.call(arguments);
      args.unshift("[TableToChart]");
      console.warn.apply(console, args);
    }
  }

  function logInfo(message) {
    if (shouldLog(LOG_LEVELS.INFO)) {
      const args = Array.prototype.slice.call(arguments);
      args.unshift("[TableToChart]");
      console.log.apply(console, args);
    }
  }

  function logDebug(message) {
    if (shouldLog(LOG_LEVELS.DEBUG)) {
      const args = Array.prototype.slice.call(arguments);
      args.unshift("[TableToChart]");
      console.log.apply(console, args);
    }
  }

  const HOLDER_CLASS = "table-to-chart";
  const BUTTON_LABEL = "Make a chart";
  const HOLDS_CHART_MESSAGE =
    "The Graph Builder has a chart in progress, so nothing was changed. " +
    "To chart this table, finish there and choose Create Another Chart.";
  const HOLDS_DATA_MESSAGE =
    "The Graph Builder already has data in it, so nothing was changed. " +
    "To chart this table, delete that data there first.";
  const DEFAULT_NOT_READY_MESSAGE = "The Graph Builder did not open.";
  // Markdown pipe tables only: the bridge gives them this class, and they become
  // the second selector's table once the sortable enhancement has replaced them.
  const DEFAULT_TABLE_SELECTOR =
    "table.sortable-table, table.mdSortableTable-data-table";
  const SORTABLE_CONTAINER_SELECTOR = ".mdSortableTable-table-container";
  const GRAPH_BUILDER_RADIO_ID = "GraphBuilder";
  const GRAPH_BUILDER_POLL_MS = 100;
  const GRAPH_BUILDER_READY_TIMEOUT_MS = 8000;
  // Past the tool switcher's own delayed focus moves (100ms and 250ms).
  const GRAPH_BUILDER_SWITCH_FOCUS_MS = 400;
  // Past the tab's own 50ms focus move, so the data heading keeps the focus.
  const GRAPH_BUILDER_TAB_FOCUS_MS = 120;

  // What goes between the parts of a two- or three-part MathML element.
  const MATH_JOINERS = Object.freeze({
    msup: ["^"],
    msub: ["_"],
    msubsup: ["_", "^"],
    mfrac: ["/"],
  });

  /** MathML as one line of plain text, keeping powers and fractions ("10^6", not "106"). */
  function mathPlainText(node) {
    if (node.nodeType !== Node.ELEMENT_NODE) return node.textContent;
    const parts = Array.from(node.childNodes).map(mathPlainText);
    const joiners = MATH_JOINERS[node.localName];
    if (joiners) {
      return parts.reduce(function (text, part, i) { return text + joiners[i - 1] + part; });
    }
    return (node.localName === "msqrt" ? "√" : "") + parts.join("");
  }

  /** The visible text of a table cell as one line: no hidden text, icons or MathJax internals. */
  function cellText(cell) {
    const clone = cell.cloneNode(true);
    clone.querySelectorAll("mjx-container").forEach(function (math) {
      const mml = math.querySelector("mjx-assistive-mml math");
      const text = mml ? mathPlainText(mml).trim() : math.getAttribute("aria-label") || "";
      math.replaceWith(document.createTextNode(text.replace(/[\u2061-\u2064]/g, "")));
    });
    clone
      .querySelectorAll(
        "sup.footnote-ref, .sr-only, .mdSortableTable-sr-only, .visually-hidden, [aria-hidden='true']",
      )
      .forEach(function (el) { el.remove(); });
    clone.querySelectorAll("sup").forEach(function (sup) { sup.prepend("^"); });
    clone.querySelectorAll("br").forEach(function (br) { br.replaceWith(" "); });
    return clone.textContent.replace(/\s+/g, " ").trim();
  }

  function bodyRows(table) {
    return Array.from(table.querySelectorAll("tbody tr")).map(function (row) {
      return Array.from(row.children).map(cellText);
    });
  }

  /** { headers, rows } when the table can be charted, otherwise null. */
  function readTable(table) {
    const headerRow = table.querySelector("thead tr");
    if (!headerRow) return null;
    const headers = Array.from(headerRow.querySelectorAll("th")).map(cellText);
    const rows = bodyRows(table);
    if (headers.length < 2 || !rows.length || !headers.some(Boolean)) return null;
    return { headers: headers, rows: rows };
  }

  /**
   * CSV for the Graph Builder's parser. In value columns, thousands separators are
   * dropped ("1,200" → "1200") so the number never depends on how that parser
   * reads a comma.
   */
  function tableToCsv(data) {
    function field(value) {
      return /[",;|\t\r\n]/.test(value) ? '"' + value.replace(/"/g, '""') + '"' : value;
    }
    function number(value, column) {
      if (column === 0) return value;
      return value.replace(/^([-+]?)(\d{1,3}(?:,\d{3})+)(?![\d,])/, function (m, sign, digits) {
        return sign + digits.replace(/,/g, "");
      });
    }
    const lines = [data.headers.map(field).join(",")];
    data.rows.forEach(function (row) {
      lines.push(row.map(function (value, i) { return field(number(value, i)); }).join(","));
    });
    return lines.join("\n");
  }

  /**
   * The table as it is on screen now (so a sorted order carries over), or as it was
   * first rendered when the sortable table is showing only some of its rows.
   */
  function currentData(holder, snapshot) {
    const before = holder.previousElementSibling;
    if (!before) return snapshot;
    const table = before.matches("table") ? before : before.querySelector("table");
    if (!table) return snapshot;
    const rows = bodyRows(table);
    if (rows.length !== snapshot.rows.length) return snapshot;
    return { headers: snapshot.headers, rows: rows };
  }

  /** Why a paste would overwrite the person's work, or "" when the Graph Builder is empty. */
  function graphBuilderRefusal() {
    const dataScreen = document.getElementById("gb-data-input");
    if (dataScreen && !dataScreen.classList.contains("active")) return HOLDS_CHART_MESSAGE;
    const builder = window.GraphBuilder;
    const state = builder && typeof builder.getState === "function" ? builder.getState() : null;
    const filled = function (input) { return !!input.value.trim(); };
    const preview = document.getElementById("gb-data-preview");
    const holdsData =
      !!(state && state.chartData) ||
      Array.from(document.querySelectorAll("#gb-csv-input, #gb-data-rows input")).some(filled) ||
      Array.from(document.querySelectorAll("#gb-file-input, #gb-image-input")).some(function (input) {
        return input.files && input.files.length > 0;
      }) ||
      !!(preview && preview.style.display !== "none");
    return holdsData ? HOLDS_DATA_MESSAGE : "";
  }

  function pause(ms) {
    return new Promise(function (resolve) { window.setTimeout(resolve, ms); });
  }

  async function waitForGraphBuilder() {
    const until = Date.now() + GRAPH_BUILDER_READY_TIMEOUT_MS;
    while (Date.now() < until) {
      const builder = window.GraphBuilder;
      if (builder && typeof builder.getState === "function" && builder.getState().initialized) {
        return true;
      }
      await pause(GRAPH_BUILDER_POLL_MS);
    }
    return false;
  }

  let openingGraphBuilder = false; // a second press while the hand-off is under way does nothing

  async function openInGraphBuilder(csv, notReadyMessage) {
    if (openingGraphBuilder) return;
    const radio = document.getElementById(GRAPH_BUILDER_RADIO_ID);
    if (!radio) {
      logWarn("openInGraphBuilder: the Graph Builder radio was not found");
      return;
    }
    const refusal = graphBuilderRefusal();
    if (refusal) {
      if (typeof window.notifyWarning === "function") {
        window.notifyWarning(refusal, { duration: 0 });
      }
      return;
    }

    openingGraphBuilder = true;
    try {
      radio.click(); // the existing mode switcher
      radio.focus(); // straight away, so focus does not rest on <body>
      const ready = await waitForGraphBuilder();
      if (ready) await pause(GRAPH_BUILDER_SWITCH_FOCUS_MS);
      if (!radio.checked) return; // the person has moved to another tool
      const tab = document.getElementById("gb-tab-paste");
      const input = document.getElementById("gb-csv-input");
      const heading = document.getElementById("gb-data-heading");
      if (!ready || !tab || !input || !heading) {
        if (typeof window.notifyError === "function") {
          window.notifyError(notReadyMessage);
        }
        return;
      }
      tab.click();
      await pause(GRAPH_BUILDER_TAB_FOCUS_MS);
      if (!radio.checked) return;
      // Focus first: the parse toast follows the input event after a short delay.
      heading.focus();
      input.value = csv;
      input.dispatchEvent(new Event("input", { bubbles: true }));
    } finally {
      openingGraphBuilder = false;
    }
  }

  /**
   * Add one "Make a chart" button directly after each chartable table in the
   * container. A table that already has its button gets no second one. Call it
   * with every row still in the table (before the sortable enhancement, which
   * leaves the button after the new table).
   * @param {HTMLElement} container the rendered output
   * @param {{ tableSelector?: string, notReadyMessage?: string }} [options]
   * @returns {number} how many buttons were added
   */
  function addButtons(container, options) {
    if (!container) return 0;
    const tableSelector = (options && options.tableSelector) || DEFAULT_TABLE_SELECTOR;
    const notReadyMessage =
      (options && options.notReadyMessage) || DEFAULT_NOT_READY_MESSAGE;
    const tables = container.querySelectorAll(tableSelector);
    let added = 0;
    tables.forEach(function (table, i) {
      const anchor = table.closest(SORTABLE_CONTAINER_SELECTOR) || table;
      const next = anchor.nextElementSibling;
      if (next && next.classList.contains(HOLDER_CLASS)) return;
      const snapshot = readTable(table);
      if (!snapshot) return;

      const holder = document.createElement("div");
      holder.className = HOLDER_CLASS;
      const button = document.createElement("button");
      button.type = "button";
      button.innerHTML = '<span aria-hidden="true" data-icon="chart"></span> ' + BUTTON_LABEL;
      if (tables.length > 1) {
        const position = document.createElement("span");
        position.className = "visually-hidden";
        position.textContent = " from table " + (i + 1);
        button.appendChild(position);
      }
      button.addEventListener("click", function () {
        openInGraphBuilder(tableToCsv(currentData(holder, snapshot)), notReadyMessage);
      });
      holder.appendChild(button);
      anchor.after(holder);
      if (typeof window.refreshIcons === "function") window.refreshIcons(holder);
      added += 1;
    });
    return added;
  }

  window.TableToChart = Object.freeze({
    addButtons: addButtons,
    HOLDER_CLASS: HOLDER_CLASS,
  });
})();
