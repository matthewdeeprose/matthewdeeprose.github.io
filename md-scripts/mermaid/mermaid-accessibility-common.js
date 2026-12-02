/**
 * Mermaid Accessibility Common Utilities
 * Shared functions for all diagram accessibility modules
 */
window.MermaidAccessibilityCommon = (function () {
  // Logging configuration (inside module scope)
  const LOG_LEVELS = {
    ERROR: 0,
    WARN: 1,
    INFO: 2,
    DEBUG: 3,
  };

  const DEFAULT_LOG_LEVEL = LOG_LEVELS.WARN;
  const ENABLE_ALL_LOGGING = false;
  const DISABLE_ALL_LOGGING = false;

  // Current logging level - can be modified at runtime
  let currentLogLevel = DEFAULT_LOG_LEVEL;

  /**
   * Set the current logging level
   * @param {number} level - The logging level (0-3)
   */
  function setLogLevel(level) {
    if (level >= LOG_LEVELS.ERROR && level <= LOG_LEVELS.DEBUG) {
      currentLogLevel = level;
    }
  }

  /**
   * Check if logging should occur based on current level
   * @param {number} level - The level to check
   * @returns {boolean} True if logging should occur
   */
  function shouldLog(level) {
    if (DISABLE_ALL_LOGGING) return false;
    if (ENABLE_ALL_LOGGING) return true;
    return level <= currentLogLevel;
  }

  /**
   * Log an error message
   * @param {string} message - The error message
   * @param {...any} args - Additional arguments
   */
  function logError(message, ...args) {
    if (shouldLog(LOG_LEVELS.ERROR)) {
      console.error(
        `[Mermaid Accessibility Common] ERROR: ${message}`,
        ...args
      );
    }
  }

  /**
   * Log a warning message
   * @param {string} message - The warning message
   * @param {...any} args - Additional arguments
   */
  function logWarn(message, ...args) {
    if (shouldLog(LOG_LEVELS.WARN)) {
      console.warn(`[Mermaid Accessibility Common] WARN: ${message}`, ...args);
    }
  }

  /**
   * Log an info message
   * @param {string} message - The info message
   * @param {...any} args - Additional arguments
   */
  function logInfo(message, ...args) {
    if (shouldLog(LOG_LEVELS.INFO)) {
      console.log(`[Mermaid Accessibility Common] INFO: ${message}`, ...args);
    }
  }

  /**
   * Log a debug message
   * @param {string} message - The debug message
   * @param {...any} args - Additional arguments
   */
  function logDebug(message, ...args) {
    if (shouldLog(LOG_LEVELS.DEBUG)) {
      console.log(`[Mermaid Accessibility Common] DEBUG: ${message}`, ...args);
    }
  }

  // Aliases for existing utilities
  const Utils = window.MermaidAccessibilityUtils || {};

  /**
   * Format a list of items with proper grammar (Oxford comma)
   * @param {Array} items - Array of item strings
   * @returns {string} Formatted list
   */
  function formatList(items) {
    logDebug("Formatting list with items:", items);

    if (!items || items.length === 0) {
      logDebug("Empty or null items array provided");
      return "";
    }

    if (items.length === 1) {
      logDebug("Single item list");
      return items[0];
    }

    if (items.length === 2) {
      logDebug("Two item list");
      return `${items[0]} and ${items[1]}`;
    }

    // For 3 or more items, use Oxford comma
    logDebug("Multiple item list, using Oxford comma");
    const lastItem = items[items.length - 1];
    const otherItems = items.slice(0, -1);
    return `${otherItems.join(", ")}, and ${lastItem}`;
  }

  /**
   * Clean node text to remove Mermaid formatting characters
   * @param {string} text - The node text with formatting
   * @returns {string} Cleaned text
   */
  function cleanNodeText(text) {
    logDebug("Cleaning node text:", text);

    if (!text) {
      logDebug("Empty or null text provided");
      return "";
    }

    // Remove Mermaid formatting characters for different node types
    const cleanedText = text
      .replace(/^\[\[|\]\]$/g, "") // Remove [[ and ]] (subprocess)
      .replace(/^\[\/?|\/?\]$/g, "") // Remove [, /, and ] (process and I/O nodes)
      .replace(/^\(\[|\]\)$/g, "") // Remove ([ and ]) (start/end nodes)
      .replace(/^\(\(|\)\)$/g, "") // Remove (( and )) (circle)
      .replace(/^\)\)|\(\($/g, "") // Remove )) and (( (bang)
      .replace(/^\)\($/g, "") // Remove )( (cloud)
      .replace(/^\(|\)$/g, "") // Remove ( and ) (rounded square)
      .replace(/^\{\{|\}\}$/g, "") // Remove {{ and }} (hexagon)
      .replace(/^\{|\}$/g, "") // Remove { and } (decision nodes)
      .replace(/^"`|`"$/g, "") // Remove "` and `" (markdown strings)
      // Process markdown formatting if present
      .replace(/\*\*(.*?)\*\*/g, "$1") // Remove ** for bold formatting
      .replace(/\*(.*?)\*/g, "$1") // Remove * for italic formatting
      // Remove class styling syntax
      .replace(/:::\s*[\w\s]+/g, "")
      .replace(/:::$/g, ""); // Remove ::: class styling

    logDebug("Cleaned text result:", cleanedText);
    return cleanedText;
  }

  /**
   * Create a standard section structure for descriptions
   * @param {string} type - The section type (e.g., 'overview', 'insights')
   * @param {string} diagramType - The diagram type (e.g., 'flowchart', 'gantt')
   * @param {string} title - The section heading
   * @param {string} content - The section content (HTML)
   * @param {Object} options - Additional options (e.g., ARIA roles)
   * @returns {string} HTML section element
   */
  function createSection(type, diagramType, title, content, options = {}) {
    logDebug(`Creating section: ${type} for ${diagramType} diagram`);

    const role = options.role || "";
    const roleAttr = role ? ` role="${role}"` : "";

    const sectionHtml = `<section class="mermaid-section ${diagramType}-${type}"${roleAttr}>
        <h4 class="mermaid-section-heading" id="${diagramType}-${type}-heading">${title}</h4>
        ${content}
      </section>`;

    logDebug("Section created successfully");
    return sectionHtml;
  }

  /**
   * Format a count with the appropriate singular/plural form of a noun
   * @param {number} count - The count
   * @param {string} singular - Singular form of the noun
   * @param {string} plural - Plural form of the noun (defaults to singular + 's')
   * @returns {string} Formatted count with noun
   */
  function formatCountNoun(count, singular, plural = null) {
    logDebug(
      `Formatting count: ${count} with singular: ${singular}, plural: ${plural}`
    );

    // Handle undefined, null or NaN cases
    if (count === undefined || count === null || isNaN(count)) {
      logWarn("Invalid count provided, defaulting to 0");
      return `0 ${plural || singular + "s"}`;
    }

    // Generate plural form if not provided
    if (!plural) {
      logDebug("Generating plural form automatically");
      // Handle special English plural forms
      if (
        singular.endsWith("y") &&
        !singular.endsWith("ay") &&
        !singular.endsWith("ey") &&
        !singular.endsWith("oy") &&
        !singular.endsWith("uy")
      ) {
        plural = singular.slice(0, -1) + "ies";
      } else if (
        singular.endsWith("s") ||
        singular.endsWith("x") ||
        singular.endsWith("z") ||
        singular.endsWith("ch") ||
        singular.endsWith("sh")
      ) {
        plural = singular + "es";
      } else {
        plural = singular + "s";
      }
    }

    // Format the count for better readability
    const formattedCount = count.toLocaleString("en-GB");

    // Choose appropriate form based on count
    const result = `${formattedCount} ${count === 1 ? singular : plural}`;
    logDebug("Formatted count result:", result);
    return result;
  }

  /**
   * Create a standard insights section
   * @param {string} diagramType - The diagram type
   * @param {Array} insights - Array of insight text/objects
   * @returns {string} HTML section
   */
  function createInsightsSection(diagramType, insights) {
    logDebug(`Creating insights section for ${diagramType}`);

    if (!insights || insights.length === 0) {
      logDebug("No insights provided, skipping section");
      return "";
    }

    let content = `<ul class="${diagramType}-insights-list">`;

    insights.forEach((insight) => {
      const insightText = typeof insight === "string" ? insight : insight.text;
      const insightClass =
        typeof insight === "string" ? "" : ` ${insight.class || ""}`;

      content += `<li class="${diagramType}-insight${insightClass}">${insightText}</li>`;
    });

    content += `</ul>`;

    logDebug(`Created insights section with ${insights.length} insights`);
    return createSection("insights", diagramType, "Key Insights", content);
  }

  /**
   * Parse diagram title from code or SVG
   * @param {string} code - The mermaid code
   * @param {HTMLElement} svgElement - The SVG element
   * @param {string} diagramType - The diagram type
   * @returns {string} The diagram title
   */
  function parseDiagramTitle(code, svgElement, diagramType) {
    logDebug(`Parsing diagram title for ${diagramType}`);

    // First try to extract from code
    const titleMatch = code.match(/title\s+([^\n]+)/i);
    if (titleMatch) {
      logDebug("Title found in code:", titleMatch[1].trim());
      return titleMatch[1].trim();
    }

    // Then try to extract from SVG
    const title = Utils.extractTitleFromSVG
      ? Utils.extractTitleFromSVG(svgElement)
      : null;

    if (title) {
      logDebug("Title found in SVG:", title);
      return title;
    }

    // Default titles by diagram type
    const defaultTitles = {
      flowchart: "Flowchart",
      pieChart: "Pie Chart",
      gantt: "Gantt Chart",
      sequenceDiagram: "Sequence Diagram",
      classDiagram: "Class Diagram",
      stateDiagram: "State Diagram",
      entityRelationshipDiagram: "Entity Relationship Diagram",
      userJourney: "User Journey",
      mindmap: "Mind Map",
      timeline: "Timeline",
      gitGraph: "Git Graph",
    };

    const defaultTitle = defaultTitles[diagramType] || "Diagram";
    logDebug("Using default title:", defaultTitle);
    return defaultTitle;
  }

  /**
   * Count diagram elements
   * @param {HTMLElement} svgElement - The SVG element
   * @param {string} code - The diagram code
   * @param {Object} options - Counting options
   * @returns {Object} Count statistics
   */
  function countDiagramElements(svgElement, code, options) {
    logDebug("Counting diagram elements with options:", options);

    const { elementSelector, codePattern, defaultCount } = options;

    // First try to count from the SVG
    if (svgElement && elementSelector) {
      logDebug("Attempting to count from SVG using selector:", elementSelector);
      const elements = svgElement.querySelectorAll(elementSelector);
      if (elements.length > 0) {
        logDebug(`Found ${elements.length} elements in SVG`);
        return elements.length;
      }
    }

    // Then try to count from the code
    if (code && codePattern) {
      logDebug("Attempting to count from code using pattern");
      const matches = code.match(codePattern);
      if (matches) {
        logDebug(`Found ${matches.length} elements in code`);
        return matches.length;
      }
    }

    // Return default count if provided
    logDebug(`Using default count: ${defaultCount || 0}`);
    return defaultCount || 0;
  }

  /**
   * Simple string capitalisation
   * @param {string} str - The string to capitalise
   * @returns {string} Capitalised string
   */
  function capitalize(str) {
    if (!str) {
      logDebug("Empty string provided for capitalisation");
      return "";
    }
    return str.charAt(0).toUpperCase() + str.slice(1);
  }

  // Numbers policy (docs/mermaid-flowchart-narration-spec.md): narration
  // counts and step references are words for one to nine, digits from 10.
  const NARRATION_NUMBER_WORDS = Object.freeze([
    "zero",
    "one",
    "two",
    "three",
    "four",
    "five",
    "six",
    "seven",
    "eight",
    "nine",
  ]);

  /**
   * A number as narration: a word for zero to nine, digits from 10. A number
   * between 0 and 9 that is not whole (2.5, an autonumber step of 0.5) has no
   * word, so it reads as its positional digits as written, never in exponent
   * form (1e-7 reads "0.0000001"). Self-contained on purpose: the chart
   * describer copies this function byte for byte into its own text.js, which
   * has no other helper to call (item 137).
   * @param {number} value - The number to express
   * @returns {string} The narration form
   */
  function narrationNumber(value) {
    logDebug("Narration number for:", value);
    if (!(value >= 0 && value <= 9)) return String(value);
    // A whole number, or a value that is not a number at all ("5", null).
    if (typeof value !== "number" || Number.isInteger(value)) {
      return NARRATION_NUMBER_WORDS[value];
    }
    const digits = String(value);
    const markAt = digits.indexOf("e");
    if (markAt < 0) return digits;
    // Below 1e-6 String() switches to exponent form; move the point back.
    const mantissa = digits.slice(0, markAt).replace(".", "");
    const zeros = -Number(digits.slice(markAt + 1)) - 1;
    return `0.${"0".repeat(zeros)}${mantissa}`;
  }

  /** The letter String(number) puts between the digits and the exponent. */
  const EXPONENT_MARK = "e";

  /**
   * A number as positional digits at every magnitude, never in exponent form
   * (treemap TM9, venn VN9; moved here at item 121 session 7, VR15, so the two
   * modules share ONE writer). JavaScript's own String() switches to exponent
   * form at 1e21 and above and below 1e-6 (measured, 22 October 2026), and a
   * screen reader announces "1e+24" as letters and symbols. The digits
   * String() already chose (the shortest that round-trips) are kept and the
   * point is moved.
   * @param {number} n - A value, a total or a declared size
   * @returns {string} The number as positional digits
   */
  function positionalDigits(n) {
    const text = String(n);
    const exponentAt = text.indexOf(EXPONENT_MARK);
    if (exponentAt < 0) return text;
    const [whole, fraction = ""] = text.slice(0, exponentAt).split(".");
    const mantissa = whole + fraction;
    const pointAt = whole.length + Number(text.slice(exponentAt + 1));
    if (pointAt <= 0) return `0.${"0".repeat(-pointAt)}${mantissa}`;
    if (pointAt >= mantissa.length) return mantissa + "0".repeat(pointAt - mantissa.length);
    return `${mantissa.slice(0, pointAt)}.${mantissa.slice(pointAt)}`;
  }

  // pluraliseName was deleted here on 12 August 2026, with its last two
  // callers (register item 26). Author names are never inflected: the plural
  // now attaches to a noun the generator owns — "records" in the ER module,
  // "instances" in the class module — so no transform touches author text.

  /**
   * A full stop after a label, unless the label already ends a sentence
   * ("Is it raining?" must not become "Is it raining?.").
   * @param {string} label - The label just rendered
   * @returns {string} "." or ""
   */
  function labelFullStop(label) {
    return /[.!?]$/.test(label) ? "" : ".";
  }

  /**
   * Escape the characters that are significant in HTML, so diagram-source text
   * can be interpolated into a description without being parsed as markup.
   *
   * The ampersand must be replaced FIRST, or the entities introduced by the
   * later replacements would themselves be re-escaped.
   *
   * Apply this to DIAGRAM-SOURCE TEXT at the interpolation site — a node
   * label, a title, an entity or participant name, a note body. Never apply
   * it to a whole generator-output string: those mix diagram text with the
   * span, strong and heading markup the modules write themselves, and
   * escaping the lot would turn that furniture into visible angle brackets.
   *
   * @param {string} text - The diagram-source text to escape
   * @returns {string} The text with HTML-significant characters replaced
   */
  function escapeHtml(text) {
    return String(text)
      .replace(/&/g, "&amp;")
      .replace(/</g, "&lt;")
      .replace(/>/g, "&gt;")
      .replace(/"/g, "&quot;")
      .replace(/'/g, "&#39;");
  }

  /**
   * Render one author label for the detailed tier, carrying any link the
   * picture draws on it (item 82, L2: a link the picture draws is a working
   * link in the words).
   *
   * THE ONLY PLACE A MODULE WRITES AN ANCHOR. Every other site keeps
   * escapeHtml, so a link can only ever appear where a module calls this, and
   * the adapter alone decides which hrefs reach it (it delivers admitted
   * segments only). This function never reads `window` and never inspects an
   * href. It writes no `target`, `rel` or `title`, and no attribute but
   * `href`. A linked segment whose text is empty contributes nothing: an
   * anchor with no words in it would be a link with no name.
   *
   * With no segments (not an array, or empty) it returns exactly
   * escapeHtml(plainText), so a caller may adopt it with no change of bytes.
   *
   * @param {Array<{text: string, href?: string}>} [segments] - The delivered
   *   label as ordered pieces; a piece with an `href` is a link
   * @param {string} plainText - The delivered plain label, for the no-segment
   *   case
   * @returns {string} HTML for the label: escaped text with anchors
   */
  function renderSegmentsHtml(segments, plainText) {
    if (!Array.isArray(segments) || segments.length === 0) {
      return escapeHtml(plainText);
    }
    return segments
      .map((segment) => {
        if (typeof segment.href !== "string") {
          return escapeHtml(segment.text);
        }
        if (segment.text === "") {
          return "";
        }
        return `<a href="${escapeHtml(segment.href)}">${escapeHtml(segment.text)}</a>`;
      })
      .join("");
  }

  /**
   * Handle errors gracefully with fallback descriptions
   * @param {Error} error - The error object
   * @param {string} diagramType - The diagram type
   * @returns {string} Fallback description
   */
  function handleParsingError(error, diagramType) {
    logError(`Error parsing ${diagramType}:`, error);

    return `<div class="mermaid-error">
        <p>This appears to be a ${diagramType} diagram, but it could not be fully parsed for accessibility.</p>
        <p>Consider adding a custom description using the <code>accDescr</code> directive in your Mermaid code.</p>
      </div>`;
  }

  /**
   * Convert a technical term to plain language
   * @param {string} term - The technical term
   * @returns {string} Plain language equivalent
   */
  function plainLanguageTerms(term) {
    logDebug("Converting technical term:", term);

    const terms = {
      TB: "top to bottom",
      BT: "bottom to top",
      LR: "left to right",
      RL: "right to left",
      sync: "synchronous",
      async: "asynchronous",
      init: "initialisation",
      func: "function",
      var: "variable",
      param: "parameter",
      arg: "argument",
      prop: "property",
      attr: "attribute",
      elem: "element",
      obj: "object",
      arr: "array",
      bool: "boolean",
      str: "string",
      num: "number",
      int: "integer",
      float: "floating-point number",
      const: "constant",
      ref: "reference",
    };

    const result = terms[term] || term;
    logDebug("Converted term result:", result);
    return result;
  }

  // Log successful module initialisation
  logInfo("Common utilities module initialised successfully");

  // Public API
  return {
    formatList,
    cleanNodeText,
    createSection,
    createInsightsSection,
    parseDiagramTitle,
    countDiagramElements,
    capitalize,
    narrationNumber,
    positionalDigits,
    labelFullStop,
    escapeHtml,
    renderSegmentsHtml,
    handleParsingError,
    plainLanguageTerms,
    formatCountNoun,
    // Expose logging functions for use by other modules
    setLogLevel,
    logError,
    logWarn,
    logInfo,
    logDebug,
    LOG_LEVELS,
  };
})();
