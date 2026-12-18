/**
 * Chart Accessibility Extensions
 * Adds accessibility features to Chart.js charts:
 * - CSV data export
 * - Data table generation
 * - Automated descriptions
 *
 * Dependencies:
 * - chart-controls.js (for integration with existing UI)
 * - Chart.js (for accessing chart data)
 */
const advancedAnalysisAvailable =
  window.ChartStatistics && window.ChartTrends && window.ChartPerformance;

if (advancedAnalysisAvailable) {
  console.log("[Chart Accessibility] Advanced analysis modules loaded");
} else {
  console.warn(
    "[Chart Accessibility] Advanced analysis modules not found, using basic analysis"
  );
}
// Create the ChartAccessibility module and assign it to the window object
const ChartAccessibility = (function () {
  // Configuration
  const config = {
    buttonClasses: "chart-control-button",
    copyText: "Copy Code",
    successText: "Copied",
    failText: "Failed to copy",
    csvText: "Download CSV",
    tableText: "Show Data Table",
    hideTableText: "Hide Data Table",
    showDescriptionText: "Show Description",
    hideDescriptionText: "Hide Description",
    successDuration: 2000, // Time in ms to show success message
    ariaLiveRegionId: "chart-sr-announcer",
    dataTableClass:
      "chart-data-table mdSortableTable-data-table sortable-table", // Integrate with enhanced sortable tables
    descriptionClass: "chart-description",
    detailsClass: "chart-details",
    captionsVisibleByDefault: false, // Set to false to hide captions by default
    // Defaults for automated descriptions
    descriptionTemplates: {
      bar: "Bar chart showing {yAxisTitle} by {xAxisTitle}.",
      line: "Line chart showing {yAxisTitle} over {xAxisTitle}.",
      pie: "Pie chart showing distribution of {title}.",
      doughnut: "Doughnut chart showing distribution of {title}.",
      polarArea: "Polar area chart showing distribution of {title}.",
      radar:
        "Radar chart comparing multiple data sets across different categories.",
      scatter:
        "Scatter plot showing the relationship between {xAxisTitle} and {yAxisTitle}.",
      bubble:
        "Bubble chart showing the relationship between {xAxisTitle}, {yAxisTitle}, and bubble size.",
    },
    enableAdvancedAnalysis: advancedAnalysisAvailable,
    analysisTimeout: 5000,
    minDataPointsForAdvanced: 5,
    generateAdvancedInsights: true,
  };
  // ---- Custom detailed description: sanitiser (allow-list over an inert parse) ----
  const DETAILED_FORMAT = Object.freeze({ HTML: "html", TEXT: "text" });

  // Removed together with their contents.
  const DROP_WITH_CONTENTS = Object.freeze(
    new Set([
      "script", "style", "template", "iframe", "object", "embed", "noscript",
      "svg", "math", "form", "input", "button", "select", "textarea", "link",
      "meta", "base", "img", "video", "audio", "source", "frame", "frameset",
    ])
  );

  // Kept as-is. Anything not listed here or in DROP_WITH_CONTENTS is unwrapped.
  const KEEP_ELEMENTS = Object.freeze(
    new Set([
      "p", "br", "h3", "h4", "h5", "h6", "ul", "ol", "li", "dl", "dt", "dd",
      "table", "caption", "thead", "tbody", "tfoot", "tr", "th", "td",
      "strong", "em", "b", "i", "code", "pre", "blockquote", "q", "sub", "sup",
      "abbr", "span", "a",
    ])
  );

  // The panel already owns h3 ("Detailed Description"), so author h1/h2 sit one level below it.
  const DEMOTED_HEADINGS = Object.freeze({ h1: "h4", h2: "h4" });

  const ALLOWED_HREF_SCHEMES = Object.freeze(new Set(["http", "https", "mailto"]));
  const CELL_ELEMENTS = Object.freeze(new Set(["th", "td"]));
  const CELL_ATTRIBUTE_PATTERNS = Object.freeze({
    scope: /^(row|col|rowgroup|colgroup)$/i,
    colspan: /^\d{1,4}$/,
    rowspan: /^\d{1,4}$/,
    headers: /^[\w\s-]*$/,
  });
  const GLOBAL_ATTRIBUTE_PATTERNS = Object.freeze({
    lang: /^[A-Za-z0-9-]{1,35}$/,
    dir: /^(ltr|rtl|auto)$/i,
  });
  const URL_SCHEME_PATTERN = /^([a-z][a-z0-9+.-]*):/i;
  // Whitespace and control characters that browsers ignore inside a URL scheme.
  const URL_IGNORED_CHARS = /[\u0000- \u007f-\u009f]/g;

  /**
   * Decide whether an href is safe. The DOM has already decoded entities.
   * @param {string} value - Raw attribute value
   * @returns {boolean} True for http, https, mailto or a relative URL
   */
  function isSafeHref(value) {
    const compact = String(value).replace(URL_IGNORED_CHARS, "");
    const match = URL_SCHEME_PATTERN.exec(compact);
    if (!match) return true; // relative
    return ALLOWED_HREF_SCHEMES.has(match[1].toLowerCase());
  }

  /**
   * Copy the allowed attributes of a source element onto its clean counterpart.
   * @param {Element} source - Element from the inert parse
   * @param {Element} target - Clean element being built
   */
  function copyAllowedAttributes(source, target) {
    const tag = target.localName;
    Object.keys(GLOBAL_ATTRIBUTE_PATTERNS).forEach((name) => {
      const value = source.getAttribute(name);
      if (value !== null && GLOBAL_ATTRIBUTE_PATTERNS[name].test(value)) {
        target.setAttribute(name, value);
      }
    });
    if (CELL_ELEMENTS.has(tag)) {
      Object.keys(CELL_ATTRIBUTE_PATTERNS).forEach((name) => {
        const value = source.getAttribute(name);
        if (value !== null && CELL_ATTRIBUTE_PATTERNS[name].test(value)) {
          target.setAttribute(name, value);
        }
      });
    }
    if (tag === "a") {
      const href = source.getAttribute("href");
      if (href !== null && isSafeHref(href)) {
        target.setAttribute("href", href.trim());
      }
    }
  }

  /**
   * Rebuild the children of an inert node into a clean parent, keeping only allow-listed content.
   * @param {Node} sourceParent - Node from the inert parse
   * @param {Node} targetParent - Clean node receiving the output
   */
  function sanitiseChildren(sourceParent, targetParent) {
    sourceParent.childNodes.forEach((node) => {
      if (node.nodeType === Node.TEXT_NODE) {
        targetParent.appendChild(document.createTextNode(node.nodeValue));
        return;
      }
      if (node.nodeType !== Node.ELEMENT_NODE) return; // comments etc. are dropped

      // Only HTML-namespace elements are considered; foreign content is removed with its contents.
      const tag = node.localName;
      if (node.namespaceURI !== "http://www.w3.org/1999/xhtml") return;
      if (DROP_WITH_CONTENTS.has(tag)) return;

      const outputTag = DEMOTED_HEADINGS[tag] || tag;
      if (!KEEP_ELEMENTS.has(outputTag)) {
        sanitiseChildren(node, targetParent); // unwrap
        return;
      }
      const clean = document.createElement(outputTag);
      copyAllowedAttributes(node, clean);
      sanitiseChildren(node, clean);
      targetParent.appendChild(clean);
    });
  }

  /**
   * Sanitise author HTML. The parse happens in a template, whose content is inert:
   * no script runs and no resource loads while it is built and walked.
   * @param {string} html - Author-supplied HTML
   * @returns {string} Safe HTML containing only allow-listed semantic elements
   */
  function sanitiseDetailedHtml(html) {
    const template = document.createElement("template");
    template.innerHTML = String(html);
    const holder = document.createElement("div");
    sanitiseChildren(template.content, holder);
    return holder.innerHTML;
  }

  /**
   * Turn plain text into escaped paragraphs, splitting on blank lines.
   * @param {string} text - Author-supplied text
   * @returns {string} HTML made of escaped <p> elements
   */
  function plainTextToParagraphs(text) {
    return String(text)
      .split(/\r?\n[ \t]*\r?\n/)
      .map((chunk) => chunk.trim())
      .filter((chunk) => chunk.length > 0)
      .map((chunk) => `<p>${escapeDetailedHtml(chunk)}</p>`)
      .join("");
  }

  /**
   * Prepare a custom detailed description for insertion as HTML.
   * @param {string} detailed - descriptions.detailed from the chart configuration
   * @param {string} [format] - descriptions.detailedFormat: "html" (default) or "text"
   * @returns {string} Safe HTML
   */
  function renderCustomDetailed(detailed, format) {
    if (format === DETAILED_FORMAT.TEXT) return plainTextToParagraphs(detailed);
    if (format !== undefined && format !== DETAILED_FORMAT.HTML) {
      console.warn(
        `[Chart Accessibility] Unknown detailedFormat "${format}", treating as "html"`
      );
    }
    return sanitiseDetailedHtml(detailed);
  }

  /**
   * Extract description from chart data or generate one if not provided
   * @param {Object} chartInstance - The Chart.js instance
   * @param {Object} chartData - The original chart data object
   * @param {string} chartType - The type of chart
   * @returns {Object} Object containing short and long descriptions
   */
  function getChartDescriptions(chartInstance, chartData, chartType) {
    // Check if custom descriptions are provided in the chart data
    const customDescriptions = chartData.descriptions || {};

    // Create result object with both short and detailed descriptions
    const descriptions = {
      short: null,
      detailed: null,
    };

    // Use custom short description if provided, otherwise generate one
    if (customDescriptions.short) {
      descriptions.short = customDescriptions.short;
      console.log("[Chart Accessibility] Using custom short description");
    } else {
      descriptions.short = generateShortDescription(
        chartInstance,
        chartData,
        chartType
      );
      console.log("[Chart Accessibility] Using generated short description");
    }

    // Use custom detailed description if provided, otherwise generate one
    if (customDescriptions.detailed) {
      descriptions.detailed = renderCustomDetailed(
        customDescriptions.detailed,
        customDescriptions.detailedFormat
      );
      console.log("[Chart Accessibility] Using custom detailed description");
    } else {
      descriptions.detailed = generateDetailedDescription(
        chartInstance,
        chartData,
        chartType
      );
      console.log("[Chart Accessibility] Using generated detailed description");
    }

    return descriptions;
  }
  /**
   * Create a manual retry button for failed accessibility initialization
   * @param {HTMLElement} container - The chart container
   * @param {string|number} chartId - Unique identifier for the chart
   * @returns {HTMLElement} The retry button
   */
  function createAccessibilityRetryButton(container, chartId) {
    const retryButton = document.createElement("button");
    retryButton.className = "chart-accessibility-retry-button";
    retryButton.setAttribute(
      "aria-label",
      "Retry loading chart accessibility features"
    );
    retryButton.setAttribute(
      "title",
      "Chart accessibility features failed to load. Click to retry."
    );

    // Add visual indication with icon and text
    retryButton.innerHTML = `
      <span aria-hidden="true">⚠️</span>
      <span>Retry Accessibility Features</span>
    `;

    // Track manual retry attempts
    let manualAttempts = 0;
    const maxManualAttempts = 3;

    retryButton.addEventListener("click", () => {
      manualAttempts++;

      console.log(
        `[Chart Accessibility] Manual retry ${manualAttempts}/${maxManualAttempts} triggered for chart ${chartId}`
      );

      // Clear all pending states to allow fresh initialization
      container.removeAttribute("data-accessibility-initialized");
      container.removeAttribute("data-accessibility-pending-attempts");

      // Update button state during retry
      retryButton.disabled = true;
      retryButton.innerHTML = `
        <span aria-hidden="true">⏳</span>
        <span>Retrying... (${manualAttempts}/${maxManualAttempts})</span>
      `;

      // Attempt initialization
      setTimeout(() => {
        initAccessibilityFeatures(container, chartId);

        // Check if initialization succeeded
        setTimeout(() => {
          const initialized =
            container.getAttribute("data-accessibility-initialized") === "true";

          if (initialized) {
            // Success - remove the retry button
            console.log(
              `[Chart Accessibility] ✅ Manual retry succeeded for chart ${chartId}`
            );
            retryButton.remove();
          } else if (manualAttempts >= maxManualAttempts) {
            // Max manual attempts reached
            console.warn(
              `[Chart Accessibility] Max manual retry attempts (${maxManualAttempts}) reached for chart ${chartId}`
            );
            retryButton.disabled = true;
            retryButton.innerHTML = `
              <span aria-hidden="true">❌</span>
              <span>Accessibility Features Unavailable</span>
            `;
            retryButton.setAttribute(
              "aria-label",
              "Chart accessibility features could not be loaded"
            );
          } else {
            // Re-enable button for another attempt
            retryButton.disabled = false;
            retryButton.innerHTML = `
              <span aria-hidden="true">⚠️</span>
              <span>Retry Accessibility Features (${manualAttempts}/${maxManualAttempts})</span>
            `;
          }
        }, 500); // Wait for initialization to complete
      }, 100);
    });

    return retryButton;
  }

  /**
   * Initialize accessibility features for a chart container
   * @param {HTMLElement} container - The chart container
   * @param {string|number} chartId - Unique identifier for the chart
   */
  function initAccessibilityFeatures(container, chartId) {
    if (!container) {
      console.warn("[Chart Accessibility] No container provided");
      return;
    }

    // Skip if already fully initialized
    if (container.getAttribute("data-accessibility-initialized") === "true") {
      return;
    }

    console.log(
      `[Chart Accessibility] Initializing features for chart ${chartId}`
    );

    // Get the canvas element
    const canvasElement = container.querySelector("canvas");
    if (!canvasElement) {
      console.warn("[Chart Accessibility] No canvas found in chart container");
      return;
    }

    // Get the Chart.js instance
    const chartInstance = Chart.getChart(canvasElement);
    if (!chartInstance) {
      // Chart.js instance not ready yet - this is normal in streaming mode
      // Check if we're already waiting for this chart
      const pendingAttempts = parseInt(
        container.getAttribute("data-accessibility-pending-attempts") || "0",
        10
      );
      const maxAttempts = 5;

      if (pendingAttempts >= maxAttempts) {
        console.warn(
          `[Chart Accessibility] Max retry attempts (${maxAttempts}) reached for chart ${chartId}, adding manual retry option`
        );

        // Mark as initialized to stop further automatic attempts
        container.setAttribute("data-accessibility-initialized", "true");

        // Add a manual retry button to the controls container
        const controlsContainer = container.querySelector(".chart-controls");
        if (controlsContainer) {
          const retryButton = createAccessibilityRetryButton(
            container,
            chartId
          );

          // Insert retry button at the beginning of controls for visibility
          if (controlsContainer.firstChild) {
            controlsContainer.insertBefore(
              retryButton,
              controlsContainer.firstChild
            );
          } else {
            controlsContainer.appendChild(retryButton);
          }

          console.log(
            `[Chart Accessibility] Manual retry button added for chart ${chartId}`
          );
        } else {
          console.warn(
            `[Chart Accessibility] Could not add manual retry button - no controls container found`
          );
        }

        return;
      }

      // Mark as pending and schedule a retry
      container.setAttribute(
        "data-accessibility-pending-attempts",
        (pendingAttempts + 1).toString()
      );

      console.log(
        `[Chart Accessibility] Chart.js instance not ready yet for ${chartId}, scheduling retry ${
          pendingAttempts + 1
        }/${maxAttempts}`
      );

      // Schedule retry with exponential backoff
      const retryDelay = 100 * Math.pow(1.5, pendingAttempts); // 100ms, 150ms, 225ms, 337ms, 506ms
      setTimeout(() => {
        initAccessibilityFeatures(container, chartId);
      }, retryDelay);

      return;
    }

    // Chart.js instance found - clear any pending retry markers
    container.removeAttribute("data-accessibility-pending-attempts");

    // Get the chart data from the data-chart-code attribute
    const encodedCode = container.getAttribute("data-chart-code") || "{}";
    const chartData = JSON.parse(decodeURIComponent(encodedCode));

    // Find the controls container (created by chart-controls.js)
    const controlsContainer = container.querySelector(".chart-controls");
    if (!controlsContainer) {
      console.warn("[Chart Accessibility] No controls container found");
      return;
    }

    // Add CSS styles for data tables and descriptions if not already added
    addDataTableStyles();
    addDescriptionStyles();

    // Get descriptions (either custom or generated)
    const descriptions = getChartDescriptions(
      chartInstance,
      chartData,
      chartInstance.config.type
    );

    // Create a figure element to wrap the container
    const figureElement = document.createElement("figure");
    figureElement.className = "chart-figure";

    // Check if container is already wrapped in a figure (to avoid double wrapping)
    if (
      container.parentElement &&
      container.parentElement.tagName !== "FIGURE"
    ) {
      // Get the parent element of the container
      const parent = container.parentElement;

      // Taking the container out of the document drops keyboard focus to <body>,
      // so note the focused element (if it is inside the container) to restore it below.
      const focusedBeforeWrap =
        document.activeElement && container.contains(document.activeElement)
          ? document.activeElement
          : null;

      // Replace the container with the figure element
      parent.replaceChild(figureElement, container);

      // First create the figcaption
      const figcaption = document.createElement("figcaption");
      figcaption.className = "chart-figcaption";
      figcaption.textContent = descriptions.short;

      // Add sr-only class if captions should be hidden by default
      if (!config.captionsVisibleByDefault) {
        figcaption.classList.add("sr-only");
      }

      // Store the figcaption ID in the container's dataset
      container.dataset.figcaptionId = `chart-caption-${chartId}`;
      figcaption.id = `chart-caption-${chartId}`;

      // Associate the chart with its caption using aria-describedby
      canvasElement.setAttribute(
        "aria-describedby",
        `chart-caption-${chartId}`
      );

      // Add the figcaption first, then the container
      figureElement.appendChild(figcaption);
      figureElement.appendChild(container);

      // Put keyboard focus back where the person had it, without scrolling.
      if (focusedBeforeWrap && document.activeElement !== focusedBeforeWrap) {
        focusedBeforeWrap.focus({ preventScroll: true });
      }

      // Optionally add a class to make figcaption visually hidden but accessible to screen readers
      // Uncomment the next line if you want captions to be visually hidden by default
      // figcaption.classList.add("sr-only");
    }

    // Add CSV download button
    const csvButton = createCsvButton(chartInstance, chartData, chartId);
    controlsContainer.appendChild(csvButton);

    // Add table toggle button
    const tableToggleButton = createTableToggleButton(
      container,
      chartInstance,
      chartData,
      chartId
    );
    controlsContainer.appendChild(tableToggleButton);

    // Add description toggle button
    const descriptionToggleButton = createDescriptionToggleButton(
      container,
      chartInstance,
      chartData,
      chartId,
      descriptions.detailed
    );
    controlsContainer.appendChild(descriptionToggleButton);

    // Apply short description to chart container for screen readers
    canvasElement.setAttribute("aria-label", descriptions.short);

    // Mark as initialized
    container.setAttribute("data-accessibility-initialized", "true");

    console.log(
      `[Chart Accessibility] ✅ Successfully initialized accessibility features for chart ${chartId}`
    );
  }

  /**
   * Create a button to download chart data as CSV
   * @param {Object} chartInstance - The Chart.js instance
   * @param {Object} chartData - The original chart data object
   * @param {string|number} chartId - Unique identifier for the chart
   * @returns {HTMLElement} The created button
   */
  function createCsvButton(chartInstance, chartData, chartId) {
    const csvButton = document.createElement("button");
    csvButton.className = config.buttonClasses;
    csvButton.innerHTML = `${getCsvButtonIcon()} ${config.csvText}`;
    csvButton.setAttribute("aria-label", "Download data as CSV");
    csvButton.setAttribute("type", "button");
    csvButton.setAttribute("data-chart-id", chartId);

    // Add event listener for CSV button
    csvButton.addEventListener("click", function () {
      downloadChartDataAsCsv(chartInstance, chartData, chartId);
    });

    return csvButton;
  }

  /**
   * Convert chart data to CSV and trigger download
   * @param {Object} chartInstance - The Chart.js instance
   * @param {Object} chartData - The original chart data object
   * @param {string|number} chartId - Unique identifier for the chart
   */
  function downloadChartDataAsCsv(chartInstance, chartData, chartId) {
    try {
      const chartType = chartInstance.config.type;
      const csvData = convertChartDataToCsv(
        chartInstance,
        chartData,
        chartType
      );

      // Create a Blob containing the CSV data
      const blob = new Blob([csvData], { type: "text/csv;charset=utf-8;" });

      // Create a temporary link element to trigger the download
      const link = document.createElement("a");
      const url = URL.createObjectURL(blob);

      // Set link properties
      link.setAttribute("href", url);
      link.setAttribute("download", `chart-${chartId}.csv`);
      link.style.visibility = "hidden";

      // Add to DOM, trigger click, and clean up
      document.body.appendChild(link);
      link.click();
      document.body.removeChild(link);

      // Announce to screen readers
      announceToScreenReader("CSV data downloaded successfully");
    } catch (error) {
      console.error("[Chart Accessibility] Error downloading CSV:", error);
      announceToScreenReader("Failed to download CSV data");
    }
  }

  /**
   * Convert chart data to CSV format
   * @param {Object} chartInstance - The Chart.js instance
   * @param {Object} chartData - The original chart data object
   * @param {string} chartType - The type of chart
   * @returns {string} CSV formatted string
   */
  function convertChartDataToCsv(chartInstance, chartData, chartType) {
    // Default CSV header and rows
    let csvHeader = [];
    let csvRows = [];

    // Handle different chart types
    if (chartType === "bar" || chartType === "line" || chartType === "radar") {
      // Get labels (usually x-axis labels)
      const labels = chartInstance.data.labels || [];

      // Start with 'Category' or the x-axis title if available
      let xAxisTitle = "Category";
      if (
        chartInstance.options &&
        chartInstance.options.scales &&
        chartInstance.options.scales.x &&
        chartInstance.options.scales.x.title &&
        chartInstance.options.scales.x.title.text
      ) {
        xAxisTitle = chartInstance.options.scales.x.title.text;
      }

      csvHeader = [xAxisTitle];

      // Add dataset labels to header
      chartInstance.data.datasets.forEach((dataset) => {
        csvHeader.push(dataset.label || "Dataset");
      });

      // Create rows
      labels.forEach((label, labelIndex) => {
        const row = [label];
        chartInstance.data.datasets.forEach((dataset) => {
          row.push(dataset.data[labelIndex]);
        });
        csvRows.push(row);
      });
    } else if (
      chartType === "pie" ||
      chartType === "doughnut" ||
      chartType === "polarArea"
    ) {
      // For pie/doughnut/polarArea charts, we have a single header row
      csvHeader = ["Category", "Value"];

      // There's typically only one dataset for these chart types
      const dataset = chartInstance.data.datasets[0];
      const labels = chartInstance.data.labels || [];

      // Create a row for each label and corresponding data point
      labels.forEach((label, index) => {
        csvRows.push([label, dataset.data[index]]);
      });
    } else if (chartType === "scatter" || chartType === "bubble") {
      // For scatter/bubble charts
      csvHeader = ["Dataset"];

      // Add x and y headers
      let xLabel = "X";
      let yLabel = "Y";
      if (chartInstance.options && chartInstance.options.scales) {
        if (
          chartInstance.options.scales.x &&
          chartInstance.options.scales.x.title &&
          chartInstance.options.scales.x.title.text
        ) {
          xLabel = chartInstance.options.scales.x.title.text;
        }
        if (
          chartInstance.options.scales.y &&
          chartInstance.options.scales.y.title &&
          chartInstance.options.scales.y.title.text
        ) {
          yLabel = chartInstance.options.scales.y.title.text;
        }
      }

      csvHeader.push(xLabel, yLabel);

      // Add size header for bubble charts
      if (chartType === "bubble") {
        csvHeader.push("Size");
      }

      // Create rows for each dataset and point
      chartInstance.data.datasets.forEach((dataset) => {
        const datasetLabel = dataset.label || "Dataset";

        // For scatter/bubble, data is in {x, y} format
        dataset.data.forEach((point) => {
          const row = [datasetLabel, point.x, point.y];

          // Add size for bubble charts
          if (chartType === "bubble" && point.r !== undefined) {
            row.push(point.r);
          }

          csvRows.push(row);
        });
      });
    }

    // Convert headers and rows to CSV format
    let csvContent = csvHeader.join(",") + "\n";

    csvRows.forEach((row) => {
      // Format each cell properly for CSV
      const formattedRow = row.map((cell) => {
        // If cell is a string with commas, wrap in quotes
        if (typeof cell === "string" && cell.includes(",")) {
          return `"${cell}"`;
        }
        return cell;
      });

      csvContent += formattedRow.join(",") + "\n";
    });

    return csvContent;
  }

  /**
   * Create a button to toggle data table visibility
   * @param {HTMLElement} container - The chart container
   * @param {Object} chartInstance - The Chart.js instance
   * @param {Object} chartData - The original chart data object
   * @param {string|number} chartId - Unique identifier for the chart
   * @returns {HTMLElement} The created button
   */
  function createTableToggleButton(
    container,
    chartInstance,
    chartData,
    chartId
  ) {
    // Create the toggle button
    const tableButton = document.createElement("button");
    tableButton.className = config.buttonClasses;
    tableButton.innerHTML = `${getTableButtonIcon()} ${config.tableText}`;
    tableButton.setAttribute("aria-label", "Show data table");
    tableButton.setAttribute("type", "button");
    tableButton.setAttribute("data-chart-id", chartId);
    tableButton.setAttribute("aria-expanded", "false");
    tableButton.setAttribute("aria-controls", `chart-data-table-${chartId}`);

    // Add click event listener
    tableButton.addEventListener("click", function () {
      // Check if the table exists
      let tableContainer = document.getElementById(
        `chart-data-table-container-${chartId}`
      );

      // If table container doesn't exist, create it
      if (!tableContainer) {
        console.log(
          `[Chart Accessibility] Creating new data table for chart ${chartId}`
        );

        try {
          // Create table container
          tableContainer = document.createElement("div");
          tableContainer.id = `chart-data-table-container-${chartId}`;
          tableContainer.className = "chart-data-table-container";
          tableContainer.style.display = "none"; // Hidden by default

          // Generate data table with title and wrapper
          const { titleElement, tableWrapper } = createDataTable(
            chartInstance,
            chartData,
            chartInstance.config.type,
            chartId
          );

          // Add title and table wrapper to container
          tableContainer.appendChild(titleElement);
          tableContainer.appendChild(tableWrapper);

          // Insert after the chart container
          container.parentNode.insertBefore(
            tableContainer,
            container.nextSibling
          );

          // Initialize enhanced sortable table functionality if available
          if (
            window.sortableTablesEnhanced &&
            typeof window.sortableTablesEnhanced.initSortableTables ===
              "function"
          ) {
            console.log(
              `[Chart Accessibility] Initializing enhanced sortable table for chart ${chartId}`
            );
            window.sortableTablesEnhanced.initSortableTables(tableContainer);
          } else if (typeof window.initSortableTables === "function") {
            // Fallback to old implementation
            console.log(
              `[Chart Accessibility] Falling back to legacy sortable table for chart ${chartId}`
            );
            window.initSortableTables(tableContainer);
          }
          // Note: ARIA attributes are now handled automatically by the enhanced tables
        } catch (error) {
          console.error(
            "[Chart Accessibility] Error creating data table:",
            error
          );
          announceToScreenReader("Error creating data table");
          return;
        }
      }

      // Toggle table visibility
      toggleDataTable(tableContainer, tableButton, chartId);
    });

    return tableButton;
  }

  /**
   * Toggle data table visibility
   * @param {HTMLElement} tableContainer - The table container element
   * @param {HTMLElement} toggleButton - The toggle button
   * @param {string|number} chartId - Unique identifier for the chart
   */
  function toggleDataTable(tableContainer, toggleButton, chartId) {
    // Check if table is currently visible
    const isHidden = tableContainer.style.display === "none";

    // Toggle display
    if (isHidden) {
      tableContainer.style.display = "block";
      toggleButton.innerHTML = `${getTableButtonIcon()} ${
        config.hideTableText
      }`;
      toggleButton.setAttribute("aria-expanded", "true");
      announceToScreenReader("Data table is now visible");
      // Note: ARIA attributes are now handled automatically by enhanced sortable tables
      if (window.sortableTablesEnhanced) {
        console.log(
          `[Chart Accessibility] Enhanced sortable tables handle ARIA automatically for chart ${chartId}`
        );
      } else if (typeof window.addTableARIA === "function") {
        // Fallback to old implementation
        console.log(
          `[Chart Accessibility] Applying legacy ARIA attributes to table for chart ${chartId}`
        );
        window.addTableARIA();
      }
    } else {
      tableContainer.style.display = "none";
      toggleButton.innerHTML = `${getTableButtonIcon()} ${config.tableText}`;
      toggleButton.setAttribute("aria-expanded", "false");
      announceToScreenReader("Data table is now hidden");
    }
  }

  /**
   * Create an HTML table from chart data
   * @param {Object} chartInstance - The Chart.js instance
   * @param {Object} chartData - The original chart data object
   * @param {string} chartType - The type of chart
   * @param {string|number} chartId - Unique identifier for the chart
   * @returns {HTMLElement} The created table
   */
  function createDataTable(chartInstance, chartData, chartType, chartId) {
    console.log(
      `[Chart Accessibility] Creating data table for ${chartType} chart ${chartId}`
    );

    // Extract chart data
    const tableData = extractTableData(chartInstance, chartData, chartType);

    // Create a container for the title
    const titleElement = document.createElement("h3");
    titleElement.textContent = `Data table for: ${getChartTitle(
      chartInstance,
      chartData
    )}`;
    titleElement.className = "chart-data-table-title";

    // Create HTML table
    const table = document.createElement("table");
    table.id = `chart-data-table-${chartId}`;
    table.className = config.dataTableClass;
    table.setAttribute(
      "aria-label",
      `Data table for ${getChartTitle(chartInstance, chartData)}`
    );

    // Add caption with chart title/description (hidden visually but available to screen readers)
    const caption = document.createElement("caption");
    caption.textContent = `Data table for: ${getChartTitle(
      chartInstance,
      chartData
    )}`;
    caption.style.cssText =
      "clip: rect(0 0 0 0); clip-path: inset(50%); height: 1px; overflow: hidden; position: absolute; white-space: nowrap; width: 1px;";
    table.appendChild(caption);

    // Create table header
    const thead = document.createElement("thead");
    const headerRow = document.createElement("tr");

    // Add header cells
    tableData.headers.forEach((header, index) => {
      const th = document.createElement("th");
      th.textContent = header;
      th.setAttribute("scope", "col");
      th.setAttribute("data-column-index", index.toString());
      headerRow.appendChild(th);
    });

    thead.appendChild(headerRow);
    table.appendChild(thead);

    // Create table body
    const tbody = document.createElement("tbody");

    // Add data rows
    tableData.rows.forEach((row) => {
      const tr = document.createElement("tr");

      // For each cell in the row
      row.forEach((cell, cellIndex) => {
        const cellElement = document.createElement("td");

        // Add data-label attribute for responsive tables
        cellElement.setAttribute("data-label", tableData.headers[cellIndex]);

        // Format the cell value appropriately
        cellElement.textContent = formatCellValue(cell);

        tr.appendChild(cellElement);
      });

      tbody.appendChild(tr);
    });

    table.appendChild(tbody);

    // Create a wrapper div for the table to help with alignment
    const tableWrapper = document.createElement("div");
    tableWrapper.className = "chart-data-table-wrapper";
    tableWrapper.appendChild(table);

    // Return both elements to be added to the container
    return { titleElement, tableWrapper };
  }

  /**
   * Extract data from chart for table presentation
   * @param {Object} chartInstance - The Chart.js instance
   * @param {Object} chartData - The original chart data object
   * @param {string} chartType - The type of chart
   * @returns {Object} Object with headers and rows for the table
   */
  function extractTableData(chartInstance, chartData, chartType) {
    // Default structure
    const tableData = {
      headers: [],
      rows: [],
    };

    // Extract data based on chart type
    if (chartType === "bar" || chartType === "line" || chartType === "radar") {
      // Get labels (usually x-axis labels)
      const labels = chartInstance.data.labels || [];

      // Get x-axis title if available
      let xAxisTitle = "Category";
      if (
        chartInstance.options &&
        chartInstance.options.scales &&
        chartInstance.options.scales.x &&
        chartInstance.options.scales.x.title &&
        chartInstance.options.scales.x.title.text
      ) {
        xAxisTitle = chartInstance.options.scales.x.title.text;
      }

      // First column header is the x-axis title
      tableData.headers.push(xAxisTitle);

      // Add dataset labels to headers
      chartInstance.data.datasets.forEach((dataset) => {
        tableData.headers.push(dataset.label || "Dataset");
      });

      // Create rows
      labels.forEach((label, labelIndex) => {
        const row = [label];
        chartInstance.data.datasets.forEach((dataset) => {
          row.push(dataset.data[labelIndex]);
        });
        tableData.rows.push(row);
      });
    } else if (
      chartType === "pie" ||
      chartType === "doughnut" ||
      chartType === "polarArea"
    ) {
      // For pie/doughnut/polarArea charts
      tableData.headers = ["Category", "Value"];

      // There's typically only one dataset for these chart types
      const dataset = chartInstance.data.datasets[0];
      const labels = chartInstance.data.labels || [];

      // Create a row for each label and corresponding data point
      labels.forEach((label, index) => {
        tableData.rows.push([label, dataset.data[index]]);
      });
    } else if (chartType === "scatter" || chartType === "bubble") {
      // For scatter/bubble charts
      tableData.headers = ["Dataset"];

      // Get axis titles if available
      let xLabel = "X";
      let yLabel = "Y";

      if (chartInstance.options && chartInstance.options.scales) {
        if (
          chartInstance.options.scales.x &&
          chartInstance.options.scales.x.title &&
          chartInstance.options.scales.x.title.text
        ) {
          xLabel = chartInstance.options.scales.x.title.text;
        }
        if (
          chartInstance.options.scales.y &&
          chartInstance.options.scales.y.title &&
          chartInstance.options.scales.y.title.text
        ) {
          yLabel = chartInstance.options.scales.y.title.text;
        }
      }

      tableData.headers.push(xLabel, yLabel);

      // Add size header for bubble charts
      if (chartType === "bubble") {
        tableData.headers.push("Size");
      }

      // Extract data from each dataset
      chartInstance.data.datasets.forEach((dataset) => {
        const datasetLabel = dataset.label || "Dataset";

        // For scatter/bubble, data is in {x, y} format
        dataset.data.forEach((point) => {
          const row = [datasetLabel, point.x, point.y];

          // Add size for bubble charts
          if (chartType === "bubble" && point.r !== undefined) {
            row.push(point.r);
          }

          tableData.rows.push(row);
        });
      });
    }

    return tableData;
  }

  /**
   * Format cell value appropriately based on content
   * @param {*} value - The cell value
   * @returns {string} Formatted cell value
   */
  function formatCellValue(value) {
    // Handle undefined/null
    if (value === undefined || value === null) {
      return "N/A";
    }

    // Handle numbers
    if (typeof value === "number") {
      // Format with appropriate number of decimal places
      if (Number.isInteger(value)) {
        return value.toString();
      } else {
        // Limit decimal places for readability
        return value.toFixed(2);
      }
    }

    // Handle dates
    if (value instanceof Date) {
      return value.toLocaleDateString("en-GB"); // Format for UK (DD/MM/YYYY)
    }

    // Handle objects
    if (typeof value === "object") {
      try {
        return JSON.stringify(value);
      } catch (e) {
        return Object.prototype.toString.call(value);
      }
    }

    // Default string conversion
    return value.toString();
  }

  /**
   * Analyze chart data to generate insights and key takeaways
   * @param {Object} chartInstance - The Chart.js instance
   * @param {Object} chartData - The original chart data object
   * @param {string} chartType - The type of chart
   * @returns {Object} Object containing insights array and primary takeaway string
   */
  function analyzeChartForInsights(chartInstance, chartData, chartType) {
    const insights = [];
    let primaryTakeaway = "";

    // Extract basic data
    const datasets = chartInstance.data.datasets;
    const labels = chartInstance.data.labels || [];
    const xAxisLabel = getAxisLabel(chartInstance, "x", true); // lowercase
    const yAxisLabel = getAxisLabel(chartInstance, "y", true); // lowercase

    // Check if we should use advanced analysis
    const useAdvancedAnalysis =
      config.enableAdvancedAnalysis &&
      datasets.length > 0 &&
      datasets[0].data.length >= config.minDataPointsForAdvanced;
    console.log(
      "[Chart Accessibility] Using advanced analysis:",
      useAdvancedAnalysis
    );

    // Default value descriptor if needed
    let valueDescriptor = yAxisLabel || "values";
    if (datasets.length === 1 && datasets[0].label) {
      valueDescriptor = datasets[0].label.toLowerCase();
    }

    try {
      switch (chartType) {
        case "bar":
          if (useAdvancedAnalysis) {
            return analyzeBarChartAdvanced(
              datasets,
              labels,
              valueDescriptor,
              xAxisLabel,
              yAxisLabel
            );
          } else {
            return analyzeBarChartBasic(datasets, labels, valueDescriptor);
          }

        case "line":
          if (useAdvancedAnalysis) {
            return analyzeLineChartAdvanced(
              datasets,
              labels,
              valueDescriptor,
              xAxisLabel,
              yAxisLabel
            );
          } else {
            return analyzeLineChartBasic(datasets, labels, valueDescriptor);
          }

        case "pie":
        case "doughnut":
          return analyzePieChartBasic(datasets, labels, valueDescriptor);

        case "scatter":
          return analyzeScatterChartBasic(
            datasets,
            labels,
            xAxisLabel,
            yAxisLabel
          );

        case "bubble":
          return analyzeBubbleChartBasic(
            datasets,
            labels,
            xAxisLabel,
            yAxisLabel
          );

        case "radar":
          return analyzeRadarChartBasic(datasets, labels, valueDescriptor);

        default:
          return analyzeGenericChartBasic(datasets, labels, valueDescriptor);
      }
    } catch (error) {
      console.warn("[Chart Accessibility] Error generating insights:", error);
      return {
        insights: ["Data analysis unavailable."],
        primaryTakeaway: "",
      };
    }
  }

  /**
   * Analyze bar chart data (basic version)
   * @param {Array} datasets - Chart datasets
   * @param {Array} labels - Chart labels
   * @param {string} valueDescriptor - Description of the values
   * @returns {Object} Object containing insights and primary takeaway
   */
  function analyzeBarChartBasic(datasets, labels, valueDescriptor) {
    console.log("[Chart Accessibility] Using BASIC bar chart analysis");
    const insights = [];
    let primaryTakeaway = "";

    const barStats = analyzeData(datasets);

    // Format data for insights
    insights.push(
      `Highest value: ${formatValue(barStats.max)} (${
        labels[barStats.maxIndex]
      })`
    );
    insights.push(
      `Lowest value: ${formatValue(barStats.min)} (${
        labels[barStats.minIndex]
      })`
    );
    insights.push(`Average value: ${formatValue(barStats.average)}`);

    // Determine primary takeaway for bar charts
    if (labels.length > 0) {
      const maxLabel = labels[barStats.maxIndex];
      const minLabel = labels[barStats.minIndex];

      // Compare max to average to determine significance
      const maxToAvgRatio = barStats.max / barStats.average;
      const minToAvgRatio = barStats.min / barStats.average;

      // Check for clear trends first (more insightful for time-series data)
      const firstDataset = datasets[0];
      const trend = analyzeTrend(firstDataset.data);

      if (
        trend === "consistently increasing" ||
        trend === "consistently decreasing"
      ) {
        // Calculate percentage change for consistent trends
        const percentChange = Math.round(
          ((barStats.max - barStats.min) / barStats.min) * 100
        );
        const trendDirection =
          trend === "consistently increasing" ? "increased" : "decreased";
        const capitalisedDescriptor =
          valueDescriptor.charAt(0).toUpperCase() + valueDescriptor.slice(1);

        primaryTakeaway = `${capitalisedDescriptor} ${trendDirection} by ${percentChange}% from ${formatValue(
          barStats.min
        )} (${minLabel}) to ${formatValue(barStats.max)} (${maxLabel}).`;
      } else if (maxToAvgRatio > 1.5) {
        primaryTakeaway = `${maxLabel} has the highest ${valueDescriptor} at ${formatValue(
          barStats.max
        )}, ${Math.round((maxToAvgRatio - 1) * 100)}% above the average.`;
      } else if (minToAvgRatio < 0.5) {
        primaryTakeaway = `${minLabel} has the lowest ${valueDescriptor} at ${formatValue(
          barStats.min
        )}, ${Math.round((1 - minToAvgRatio) * 100)}% below the average.`;
      } else {
        // Capitalise the first letter of valueDescriptor for better grammar
        const capitalisedDescriptor =
          valueDescriptor.charAt(0).toUpperCase() + valueDescriptor.slice(1);
        primaryTakeaway = `${capitalisedDescriptor} range from ${formatValue(
          barStats.min
        )} to ${formatValue(barStats.max)} with an average of ${formatValue(
          barStats.average
        )}.`;
      }
    }

    return {
      insights: insights,
      primaryTakeaway: primaryTakeaway,
    };
  }

  /**
   * Analyze bar chart data with advanced techniques
   * @param {Array} datasets - Chart datasets
   * @param {Array} labels - Chart labels
   * @param {string} valueDescriptor - Description of the values
   * @param {string} xAxisLabel - X-axis label
   * @param {string} yAxisLabel - Y-axis label
   * @returns {Object} Object containing insights and primary takeaway
   */
  function analyzeBarChartAdvanced(
    datasets,
    labels,
    valueDescriptor,
    xAxisLabel,
    yAxisLabel
  ) {
    console.log("[Chart Accessibility] Using ADVANCED bar chart analysis");

    // Start with basic analysis
    const basicAnalysis = analyzeBarChartBasic(
      datasets,
      labels,
      valueDescriptor
    );
    const insights = [...basicAnalysis.insights];

    // Add more advanced insights
    const barStats = analyzeData(datasets);

    // Calculate variance and distribution
    const values = [];
    datasets.forEach((dataset) => {
      dataset.data.forEach((val) => {
        if (val !== null && val !== undefined) {
          values.push(val);
        }
      });
    });

    if (values.length > 0) {
      // Calculate standard deviation
      const mean = values.reduce((sum, val) => sum + val, 0) / values.length;
      const variance =
        values.reduce((sum, val) => sum + Math.pow(val - mean, 2), 0) /
        values.length;
      const stdDev = Math.sqrt(variance);

      // Sort values first before using them
      const sortedValues = [...values].sort((a, b) => a - b);
      const median = sortedValues[Math.floor(sortedValues.length / 2)];

      // Now we can log the stats
      console.log("[Chart Accessibility] Advanced bar chart analysis stats:", {
        mean,
        median,
        stdDev,
        values,
      });

      insights.push(`Standard deviation: ${formatValue(stdDev)}`);
      insights.push(`Median value: ${formatValue(median)}`);

      // For time-series data, detect trends before commenting on distribution
      const firstDataset = datasets[0];
      const trend = analyzeTrend(firstDataset.data);

      // If there's a clear directional trend, report that instead of symmetry
      if (
        trend === "consistently increasing" ||
        trend === "consistently decreasing"
      ) {
        insights.push(`Data shows ${trend} pattern over time.`);
      } else if (
        trend === "generally increasing with fluctuations" ||
        trend === "generally decreasing with fluctuations"
      ) {
        insights.push(`Data shows ${trend}.`);
      } else {
        // For non-trending data, report distribution symmetry
        if (mean > median + stdDev * 0.2) {
          insights.push("Distribution is positively skewed (right-tailed).");
        } else if (mean < median - stdDev * 0.2) {
          insights.push("Distribution is negatively skewed (left-tailed).");
        } else {
          insights.push("Distribution is approximately symmetric.");
        }
      }

      // Detect outliers using 1.5 * IQR
      const q1Index = Math.floor(sortedValues.length * 0.25);
      const q3Index = Math.floor(sortedValues.length * 0.75);
      const q1 = sortedValues[q1Index];
      const q3 = sortedValues[q3Index];
      const iqr = q3 - q1;
      const outlierThresholdLow = q1 - 1.5 * iqr;
      const outlierThresholdHigh = q3 + 1.5 * iqr;

      const outliers = values.filter(
        (val) => val < outlierThresholdLow || val > outlierThresholdHigh
      );
      if (outliers.length > 0) {
        // Find labels for outliers
        const outlierLabels = [];
        datasets[0].data.forEach((val, i) => {
          if (val < outlierThresholdLow || val > outlierThresholdHigh) {
            outlierLabels.push(labels[i]);
          }
        });

        insights.push(
          `Outlier data points detected: ${outlierLabels.join(", ")}.`
        );
      }
    }

    // Return a combination of basic and advanced insights with advancedAnalysis flag
    return {
      insights: insights,
      primaryTakeaway: basicAnalysis.primaryTakeaway,
      advancedAnalysis: true,
    };
  }

  /**
   * Analyze line chart data (basic version)
   * @param {Array} datasets - Chart datasets
   * @param {Array} labels - Chart labels
   * @param {string} valueDescriptor - Description of the values
   * @returns {Object} Object containing insights and primary takeaway
   */
  function analyzeLineChartBasic(datasets, labels, valueDescriptor) {
    console.log("[Chart Accessibility] Using BASIC line chart analysis");
    const insights = [];
    let primaryTakeaway = "";

    // For each dataset, analyze trends and significant points
    datasets.forEach((dataset, i) => {
      const datasetLabel = dataset.label || `Dataset ${i + 1}`;
      const stats = analyzeData([dataset]);
      const trend = analyzeTrend(dataset.data);

      insights.push(`${datasetLabel} shows a ${trend} trend.`);
      insights.push(
        `${datasetLabel} peaks at ${formatValue(stats.max)} (${
          labels[stats.maxIndex]
        }).`
      );
      insights.push(
        `${datasetLabel} reaches its lowest point at ${formatValue(
          stats.min
        )} (${labels[stats.minIndex]}).`
      );

      // If this is the first or only dataset, use it for the primary takeaway
      if (i === 0 || datasets.length === 1) {
        // Determine if the trend is the most important aspect
        if (trend.includes("consistently")) {
          primaryTakeaway = `${datasetLabel} shows a ${trend} trend, ranging from ${formatValue(
            stats.min
          )} to ${formatValue(stats.max)}.`;
        }
        // Or if there's a dramatic peak or trough
        else if (stats.max / stats.average > 1.5) {
          primaryTakeaway = `${datasetLabel} peaks significantly at ${formatValue(
            stats.max
          )} during ${labels[stats.maxIndex]}.`;
        }
        // Otherwise, provide a trend summary
        else {
          primaryTakeaway = `${datasetLabel} ${trend}, with values between ${formatValue(
            stats.min
          )} and ${formatValue(stats.max)}.`;
        }
      }
    });

    // If there are multiple datasets, consider adding a comparison
    if (datasets.length > 1) {
      // Find the dataset with highest average as a simple comparison
      let highestAvgIndex = 0;
      let highestAvg = -Infinity;

      datasets.forEach((dataset, i) => {
        const values = dataset.data.filter(
          (val) => val !== null && val !== undefined
        );
        const avg = values.reduce((sum, val) => sum + val, 0) / values.length;
        if (avg > highestAvg) {
          highestAvg = avg;
          highestAvgIndex = i;
        }
      });

      primaryTakeaway = `${
        datasets[highestAvgIndex].label || `Dataset ${highestAvgIndex + 1}`
      } shows the highest overall ${valueDescriptor}.`;
    }

    return {
      insights: insights,
      primaryTakeaway: primaryTakeaway,
    };
  }

  /**
   * Analyze line chart data with advanced techniques
   * @param {Array} datasets - Chart datasets
   * @param {Array} labels - Chart labels
   * @param {string} valueDescriptor - Description of the values
   * @param {string} xAxisLabel - X-axis label
   * @param {string} yAxisLabel - Y-axis label
   * @returns {Object} Object containing insights and primary takeaway
   */
  function analyzeLineChartAdvanced(
    datasets,
    labels,
    valueDescriptor,
    xAxisLabel,
    yAxisLabel
  ) {
    console.log("[Chart Accessibility] Using ADVANCED line chart analysis");
    // Start with basic analysis
    const basicAnalysis = analyzeLineChartBasic(
      datasets,
      labels,
      valueDescriptor
    );
    const insights = [...basicAnalysis.insights];

    // Add more sophisticated trend analysis
    if (datasets.length > 0 && datasets[0].data.length > 3) {
      // Check for seasonality or patterns
      const dataset = datasets[0];
      const dataPoints = dataset.data.filter(
        (val) => val !== null && val !== undefined
      );

      if (dataPoints.length > 0) {
        // Check for cyclic patterns
        let hasCyclicPattern = false;
        let peakCount = 0;
        let troughCount = 0;

        for (let i = 1; i < dataPoints.length - 1; i++) {
          // Check for peaks (local maxima)
          if (
            dataPoints[i] > dataPoints[i - 1] &&
            dataPoints[i] > dataPoints[i + 1]
          ) {
            peakCount++;
          }
          // Check for troughs (local minima)
          if (
            dataPoints[i] < dataPoints[i - 1] &&
            dataPoints[i] < dataPoints[i + 1]
          ) {
            troughCount++;
          }
        }

        // If we have multiple peaks and troughs, there might be a cyclic pattern
        if (peakCount > 1 && troughCount > 1) {
          hasCyclicPattern = true;
          insights.push(
            `The data shows a cyclic pattern with ${peakCount} peaks and ${troughCount} troughs.`
          );
        }

        // Check for overall rate of change
        const firstValue = dataPoints[0];
        const lastValue = dataPoints[dataPoints.length - 1];
        const totalChange = lastValue - firstValue;
        const percentChange = (totalChange / Math.abs(firstValue)) * 100;

        if (Math.abs(percentChange) > 50) {
          insights.push(
            `Overall ${
              percentChange > 0 ? "increase" : "decrease"
            } of ${Math.abs(percentChange).toFixed(1)}% from start to end.`
          );
        }
      }
    }

    return {
      insights: insights,
      primaryTakeaway: basicAnalysis.primaryTakeaway,
    };
  }

  /**
   * Analyze pie chart data
   * @param {Array} datasets - Chart datasets
   * @param {Array} labels - Chart labels
   * @param {string} valueDescriptor - Description of the values
   * @returns {Object} Object containing insights and primary takeaway
   */
  function analyzePieChartBasic(datasets, labels, valueDescriptor) {
    console.log("[Chart Accessibility] Using BASIC pie chart analysis");
    const insights = [];
    let primaryTakeaway = "";

    // Calculate percentages and find the largest/smallest segments
    const pieData = datasets[0].data;
    const total = pieData.reduce((sum, value) => sum + value, 0);
    const maxIndex = pieData.indexOf(Math.max(...pieData));
    const minIndex = pieData.indexOf(Math.min(...pieData));

    const maxPercent = ((pieData[maxIndex] / total) * 100).toFixed(1);
    const minPercent = ((pieData[minIndex] / total) * 100).toFixed(1);

    insights.push(`Total: ${formatValue(total)}`);
    insights.push(
      `Largest segment: ${labels[maxIndex]} (${formatValue(
        pieData[maxIndex]
      )}, ${maxPercent}%)`
    );
    insights.push(
      `Smallest segment: ${labels[minIndex]} (${formatValue(
        pieData[minIndex]
      )}, ${minPercent}%)`
    );

    // Determine primary takeaway
    if (parseFloat(maxPercent) > 50) {
      primaryTakeaway = `${labels[maxIndex]} represents the majority at ${maxPercent}% of the total.`;
    } else if (parseFloat(maxPercent) > 33) {
      primaryTakeaway = `${labels[maxIndex]} is the largest segment at ${maxPercent}%, representing over a third of the total.`;
    } else {
      primaryTakeaway = `${
        labels[maxIndex]
      } is the largest segment at ${maxPercent}%, followed by ${
        labels[
          pieData.indexOf(
            Math.max(...pieData.filter((val) => val !== pieData[maxIndex]))
          )
        ]
      } at ${(
        (pieData[
          pieData.indexOf(
            Math.max(...pieData.filter((val) => val !== pieData[maxIndex]))
          )
        ] /
          total) *
        100
      ).toFixed(1)}%.`;
    }

    return {
      insights: insights,
      primaryTakeaway: primaryTakeaway,
    };
  }

  /**
   * Analyze scatter chart data
   * @param {Array} datasets - Chart datasets
   * @param {Array} labels - Chart labels
   * @param {string} xAxisLabel - X-axis label
   * @param {string} yAxisLabel - Y-axis label
   * @returns {Object} Object containing insights and primary takeaway
   */
  function analyzeScatterChartBasic(datasets, labels, xAxisLabel, yAxisLabel) {
    console.log("[Chart Accessibility] Using BASIC scatter chart analysis");
    const insights = [];
    let primaryTakeaway = "";

    // Handle scatter plots - analyze correlation
    datasets.forEach((dataset, i) => {
      const datasetLabel = dataset.label || `Dataset ${i + 1}`;

      if (dataset.data.length > 0 && typeof dataset.data[0] === "object") {
        const xValues = dataset.data.map((point) => point.x);
        const yValues = dataset.data.map((point) => point.y);

        const correlation = calculateCorrelation(xValues, yValues);
        const correlationDesc = describeCorrelation(correlation);

        insights.push(
          `${datasetLabel} shows a ${correlationDesc} correlation between ${
            xAxisLabel || "x"
          } and ${yAxisLabel || "y"}.`
        );

        // Use correlation as primary takeaway for the first dataset
        if (i === 0) {
          if (Math.abs(correlation) > 0.7) {
            primaryTakeaway = `There is a ${correlationDesc} correlation between ${
              xAxisLabel || "x"
            } and ${yAxisLabel || "y"}.`;
          } else if (Math.abs(correlation) > 0.3) {
            primaryTakeaway = `There is a ${correlationDesc} correlation between ${
              xAxisLabel || "x"
            } and ${yAxisLabel || "y"}.`;
          } else {
            primaryTakeaway = `There is little correlation between ${
              xAxisLabel || "x"
            } and ${yAxisLabel || "y"}.`;
          }
        }
      }
    });

    return {
      insights: insights,
      primaryTakeaway: primaryTakeaway,
    };
  }

  /**
   * Analyze bubble chart data
   * @param {Array} datasets - Chart datasets
   * @param {Array} labels - Chart labels
   * @param {string} xAxisLabel - X-axis label
   * @param {string} yAxisLabel - Y-axis label
   * @returns {Object} Object containing insights and primary takeaway
   */
  function analyzeBubbleChartBasic(datasets, labels, xAxisLabel, yAxisLabel) {
    console.log("[Chart Accessibility] Using BASIC bubble chart analysis");
    const insights = [];
    let primaryTakeaway = "";

    // Analyze bubble sizes and positions
    datasets.forEach((dataset, i) => {
      const datasetLabel = dataset.label || `Dataset ${i + 1}`;

      if (dataset.data.length > 0 && typeof dataset.data[0] === "object") {
        // Find largest bubble
        const bubbleSizes = dataset.data.map((point) => point.r);
        const maxBubbleIndex = bubbleSizes.indexOf(Math.max(...bubbleSizes));
        const maxBubble = dataset.data[maxBubbleIndex];

        insights.push(
          `${datasetLabel}'s largest bubble is at (${formatValue(
            maxBubble.x
          )}, ${formatValue(maxBubble.y)}) with size ${maxBubble.r}.`
        );

        // Use largest bubble as primary takeaway for first dataset
        if (i === 0) {
          primaryTakeaway = `The largest bubble has ${
            xAxisLabel || "x"
          } value of ${formatValue(maxBubble.x)} and ${
            yAxisLabel || "y"
          } value of ${formatValue(maxBubble.y)}.`;
        }
      }
    });

    return {
      insights: insights,
      primaryTakeaway: primaryTakeaway,
    };
  }

  /**
   * Analyze radar chart data
   * @param {Array} datasets - Chart datasets
   * @param {Array} labels - Chart labels
   * @param {string} valueDescriptor - Description of the values
   * @returns {Object} Object containing insights and primary takeaway
   */
  function analyzeRadarChartBasic(datasets, labels, valueDescriptor) {
    console.log("[Chart Accessibility] Using BASIC radar chart analysis");
    const insights = [];
    let primaryTakeaway = "";

    // Analyze radar chart strengths and weaknesses
    datasets.forEach((dataset, i) => {
      const datasetLabel = dataset.label || `Dataset ${i + 1}`;
      const dataValues = dataset.data;

      const maxValue = Math.max(...dataValues);
      const minValue = Math.min(...dataValues);
      const maxIndex = dataValues.indexOf(maxValue);
      const minIndex = dataValues.indexOf(minValue);

      insights.push(
        `${datasetLabel} is strongest in ${labels[maxIndex]} (${formatValue(
          maxValue
        )}).`
      );
      insights.push(
        `${datasetLabel} is weakest in ${labels[minIndex]} (${formatValue(
          minValue
        )}).`
      );

      if (i === 0) {
        primaryTakeaway = `${datasetLabel} shows the highest value in ${labels[maxIndex]} and lowest in ${labels[minIndex]}.`;
      }
    });

    return {
      insights: insights,
      primaryTakeaway: primaryTakeaway,
    };
  }

  /**
   * Analyze generic chart data
   * @param {Array} datasets - Chart datasets
   * @param {Array} labels - Chart labels
   * @param {string} valueDescriptor - Description of the values
   * @returns {Object} Object containing insights and primary takeaway
   */
  function analyzeGenericChartBasic(datasets, labels, valueDescriptor) {
    console.log("[Chart Accessibility] Using BASIC generic chart analysis");
    const insights = [];
    let primaryTakeaway = "";

    // Generic analysis for other chart types
    const genericStats = analyzeData(datasets);
    insights.push(`Highest value: ${formatValue(genericStats.max)}`);
    insights.push(`Lowest value: ${formatValue(genericStats.min)}`);
    insights.push(`Average value: ${formatValue(genericStats.average)}`);

    // Generic primary takeaway
    primaryTakeaway = `Values range from ${formatValue(
      genericStats.min
    )} to ${formatValue(genericStats.max)}.`;

    return {
      insights: insights,
      primaryTakeaway: primaryTakeaway,
    };
  }

  /**
   * Get the chart title or generate a suitable caption
   * @param {Object} chartInstance - The Chart.js instance
   * @param {Object} chartData - The original chart data object
   * @returns {string} The chart title
   */
  function getChartTitle(chartInstance, chartData) {
    // Try to get title from Chart.js v3+ options (rendered instance)
    if (
      chartInstance.options &&
      chartInstance.options.plugins &&
      chartInstance.options.plugins.title &&
      chartInstance.options.plugins.title.text
    ) {
      return chartInstance.options.plugins.title.text;
    }

    // Try to get title from Chart.js v3+ original chart data
    if (
      chartData.options &&
      chartData.options.plugins &&
      chartData.options.plugins.title &&
      chartData.options.plugins.title.text
    ) {
      return chartData.options.plugins.title.text;
    }

    // ✓ ADDED: Try to get title from Chart.js v2 format (backward compatibility)
    if (
      chartData.options &&
      chartData.options.title &&
      chartData.options.title.text
    ) {
      console.log(
        "[Chart Accessibility] Using legacy Chart.js v2 title format. Consider updating to v3 format: options.plugins.title.text"
      );
      return chartData.options.title.text;
    }

    // Generate a default title based on chart type
    const chartType = chartInstance.config.type;
    let title = `${
      chartType.charAt(0).toUpperCase() + chartType.slice(1)
    } Chart`;

    // Try to add more context from axis labels
    if (chartInstance.options && chartInstance.options.scales) {
      let xLabel = "";
      let yLabel = "";

      if (
        chartInstance.options.scales.x &&
        chartInstance.options.scales.x.title &&
        chartInstance.options.scales.x.title.text
      ) {
        xLabel = chartInstance.options.scales.x.title.text;
      }

      if (
        chartInstance.options.scales.y &&
        chartInstance.options.scales.y.title &&
        chartInstance.options.scales.y.title.text
      ) {
        yLabel = chartInstance.options.scales.y.title.text;
      }

      if (xLabel && yLabel) {
        title += ` of ${yLabel} by ${xLabel}`;
      } else if (yLabel) {
        title += ` of ${yLabel}`;
      } else if (xLabel) {
        title += ` by ${xLabel}`;
      }
    }

    return title;
  }

  /**
   * Add necessary CSS styles for data tables
   * Call this function once during initialization
   */
  function addDataTableStyles() {
    // Check if styles are already added
    if (document.getElementById("chart-data-table-styles")) {
      return;
    }

    // Create style element
    const style = document.createElement("style");
    style.id = "chart-data-table-styles";

    // Add CSS rules
    style.textContent = `

  `;

    // Add styles to document head
    document.head.appendChild(style);

    console.log("[Chart Accessibility] Added data table styles");
  }

  /**
   * Create a button to toggle description visibility
   * @param {HTMLElement} container - The chart container
   * @param {Object} chartInstance - The Chart.js instance
   * @param {Object} chartData - The original chart data object
   * @param {string|number} chartId - Unique identifier for the chart
   * @param {string} detailedDescription - Optional custom detailed description
   * @returns {HTMLElement} The created button
   */
  function createDescriptionToggleButton(
    container,
    chartInstance,
    chartData,
    chartId,
    detailedDescription
  ) {
    const descButton = document.createElement("button");
    descButton.className = config.buttonClasses;
    descButton.innerHTML = `${getDescriptionButtonIcon()} ${
      config.showDescriptionText
    }`;
    descButton.setAttribute("aria-label", "Show chart description");
    descButton.setAttribute("type", "button");
    descButton.setAttribute("data-chart-id", chartId);
    descButton.setAttribute("aria-expanded", "false");
    descButton.setAttribute("aria-controls", `chart-description-${chartId}`);

    // Create description container (initially hidden)
    const descContainer = createDescriptionContainer(
      chartInstance,
      chartData,
      chartId,
      detailedDescription
    );

    // Find the figure element that wraps the container
    let figureElement = container.parentElement;
    if (figureElement && figureElement.tagName === "FIGURE") {
      // Insert the detailed description after the figure
      figureElement.parentNode.insertBefore(
        descContainer,
        figureElement.nextSibling
      );
    } else {
      // Fallback: insert after container if not wrapped in figure yet
      container.parentNode.insertBefore(descContainer, container.nextSibling);
    }

    // Add event listener for description toggle button
    descButton.addEventListener("click", function () {
      const isExpanded = this.getAttribute("aria-expanded") === "true";
      const newState = !isExpanded;

      // Toggle visibility
      this.setAttribute("aria-expanded", newState.toString());
      descContainer.style.display = newState ? "block" : "none";

      // Update button text
      this.innerHTML = `${getDescriptionButtonIcon()} ${
        newState ? config.hideDescriptionText : config.showDescriptionText
      }`;

      // Announce to screen readers
      announceToScreenReader(
        newState ? "Chart description shown" : "Chart description hidden"
      );
    });

    return descButton;
  }

  /**
   * Create the description container for a chart
   * @param {Object} chartInstance - The Chart.js instance
   * @param {Object} chartData - The original chart data object
   * @param {string|number} chartId - Unique identifier for the chart
   * @returns {HTMLElement} The created description container
   */
  function createDescriptionContainer(
    chartInstance,
    chartData,
    chartId,
    detailedDescription
  ) {
    // Create the main container
    const container = document.createElement("div");
    container.id = `chart-description-${chartId}`;
    container.className = config.descriptionClass;
    container.setAttribute("aria-live", "polite");
    container.style.display = "none"; // Hidden by default

    // Generate short and detailed descriptions
    const chartType = chartInstance.config.type;
    const shortDesc = generateShortDescription(
      chartInstance,
      chartData,
      chartType
    );
    const detailedDesc =
      detailedDescription ||
      generateDetailedDescription(chartInstance, chartData, chartType);

    // Create the short description section
    const shortDescSection = document.createElement("section");
    shortDescSection.className = "chart-short-description-section";

    // Create the short description heading
    const shortDescHeading = document.createElement("h3");
    shortDescHeading.className = "chart-short-description-heading";
    shortDescHeading.textContent = "Short Description";
    shortDescSection.appendChild(shortDescHeading);

    // Create the short description paragraph
    const shortDescElem = document.createElement("p");
    shortDescElem.className = "chart-short-description";
    shortDescElem.textContent = shortDesc;
    shortDescSection.appendChild(shortDescElem);

    // Add the short description section to the container
    container.appendChild(shortDescSection);

    // Create the detailed description section
    const detailsSection = document.createElement("section");
    detailsSection.className = "chart-detailed-description-section";

    // Add detailed description heading
    const detailsHeading = document.createElement("h3");
    detailsHeading.className = "chart-details-heading";
    detailsHeading.textContent = "Detailed Description";
    detailsSection.appendChild(detailsHeading);

    // The modified generateDetailedDescription function now returns HTML with its own container
    // so we should just insert it directly into the section
    detailsSection.innerHTML += detailedDesc;

    // Add the detailed description section to the container
    container.appendChild(detailsSection);

    // Add export controls if the export module is available
    if (window.ChartAccessibilityExport) {
      try {
        const exportControls = createExportControls(container);
        if (exportControls) {
          container.appendChild(exportControls);
        }
      } catch (error) {
        console.error(
          "[Chart Accessibility] Error adding export controls:",
          error
        );
      }
    }

    return container;
  }

  /**
   * Create export control buttons for a description container
   * @param {HTMLElement} descContainer - The description container element
   * @returns {HTMLElement} The export controls container
   */
  function createExportControls(descContainer) {
    // Check if export module is loaded
    if (!window.ChartAccessibilityExport) {
      console.warn(
        "[Chart Accessibility] Export module not loaded, skipping export controls"
      );
      return null;
    }

    // Create export controls container
    const exportControls = document.createElement("div");
    exportControls.className = "chart-export-controls";
    exportControls.setAttribute("role", "toolbar");
    exportControls.setAttribute("aria-label", "Description export options");

    // Create copy group
    const copyGroup = document.createElement("div");
    copyGroup.className = "chart-export-group";

    // Copy group label
    const copyLabel = document.createElement("div");
    copyLabel.className = "chart-export-group-label";
    copyLabel.textContent = "Copy to Clipboard";
    copyGroup.appendChild(copyLabel);

    // Copy buttons container
    const copyButtons = document.createElement("div");
    copyButtons.className = "chart-export-buttons";

    // Copy as HTML button
    const copyHtmlButton = createExportButton(
      "copy-html",
      "Copy as HTML",
      "Copy description HTML to clipboard",
      getCopyHtmlIcon(),
      () => handleCopyHtml(descContainer)
    );
    copyButtons.appendChild(copyHtmlButton);

    // Copy as Formatted Text button
    const copyFormattedButton = createExportButton(
      "copy-formatted",
      "Copy formatted text",
      "Copy formatted description for pasting into Word etc",
      getCopyFormattedIcon(),
      () => handleCopyFormatted(descContainer)
    );
    copyButtons.appendChild(copyFormattedButton);

    // Copy as Text button
    const copyTextButton = createExportButton(
      "copy-text",
      "Copy plain text",
      "Copy description text to clipboard",
      getCopyTextIcon(),
      () => handleCopyText(descContainer)
    );
    copyButtons.appendChild(copyTextButton);

    copyGroup.appendChild(copyButtons);
    exportControls.appendChild(copyGroup);

    // Create download group
    const downloadGroup = document.createElement("div");
    downloadGroup.className = "chart-export-group";

    // Download group label
    const downloadLabel = document.createElement("div");
    downloadLabel.className = "chart-export-group-label";
    downloadLabel.textContent = "Download";
    downloadGroup.appendChild(downloadLabel);

    // Download buttons container
    const downloadButtons = document.createElement("div");
    downloadButtons.className = "chart-export-buttons";

    // Download as HTML button
    const downloadHtmlButton = createExportButton(
      "download-html",
      "HTML",
      "Download description as HTML file",
      getDownloadHtmlIcon(),
      () => handleDownloadHtml(descContainer)
    );
    downloadButtons.appendChild(downloadHtmlButton);

    // Download as Text button
    const downloadTextButton = createExportButton(
      "download-text",
      "Text",
      "Download description as text file",
      getDownloadTextIcon(),
      () => handleDownloadText(descContainer)
    );
    downloadButtons.appendChild(downloadTextButton);

    // Download as Markdown button
    const downloadMarkdownButton = createExportButton(
      "download-markdown",
      "Markdown",
      "Download description as Markdown file",
      getDownloadMarkdownIcon(),
      () => handleDownloadMarkdown(descContainer)
    );
    downloadButtons.appendChild(downloadMarkdownButton);

    downloadGroup.appendChild(downloadButtons);
    exportControls.appendChild(downloadGroup);

    // Create feedback tooltip
    const feedbackTooltip = document.createElement("div");
    feedbackTooltip.className = "chart-export-feedback";
    feedbackTooltip.setAttribute("aria-hidden", "true");
    exportControls.appendChild(feedbackTooltip);

    return exportControls;
  }

  /**
   * Create a button for export controls
   * @param {string} className - Button class name suffix
   * @param {string} text - Button text
   * @param {string} ariaLabel - Button ARIA label
   * @param {string} icon - Button icon SVG
   * @param {Function} onClick - Click handler
   * @returns {HTMLElement} The button element
   */
  function createExportButton(className, text, ariaLabel, icon, onClick) {
    const button = document.createElement("button");
    button.className = `chart-export-button ${className}`;
    button.setAttribute("aria-label", ariaLabel);
    button.setAttribute("type", "button");
    button.innerHTML = `${icon}<span>${text}</span>`;

    // Add click handler
    button.addEventListener("click", onClick);

    // Add keyboard support
    button.addEventListener("keydown", function (e) {
      if (e.key === "Enter" || e.key === " ") {
        e.preventDefault();
        onClick();
      }
    });

    return button;
  }

  // Id of the error toast showFeedbackTooltip last raised, so a newer error can replace it.
  let lastFeedbackErrorId = null;

  /**
   * Show feedback notification using Universal Notifications
   * Replacement for tooltip-based feedback system
   * @param {HTMLElement} exportControls - Legacy parameter (no longer used but kept for compatibility)
   * @param {string} message - The message to show
   * @param {boolean} isError - Whether it's an error message
   * @returns {string|null} Notification ID for potential dismissal
   */
  function showFeedbackTooltip(exportControls, message, isError = false) {
    // Determine notification type based on error status
    const notificationType = isError ? "error" : "success";

    // Success feedback clears itself after 3 seconds
    const options = {
      duration: 3000,
      dismissible: true, // Allow manual dismissal
      persistent: false, // Auto-dismiss after duration
    };

    // An error stays on screen until the person closes it: duration 0 keeps the
    // toast and draws its "Close notification" button, so a reader who looked
    // away still sees what failed.
    if (isError) {
      options.duration = 0;
    }

    // Show notification using UniversalNotifications
    // This automatically handles:
    // - Screen reader announcements
    // - Proper ARIA attributes
    // - Accessible styling
    // - Cross-browser compatibility
    const notificationId = UniversalNotifications.show(
      message,
      notificationType,
      options
    );

    // Only one description error stays on screen at a time: once the new error
    // has an id, the previous one goes. Dismissing after show() matters because
    // show() returns null for a repeat inside the 2-second duplicate window,
    // and then the earlier toast is still the one on screen. dismiss() takes no
    // focus option, so focus is left where it is and nothing is announced.
    if (isError && notificationId) {
      if (lastFeedbackErrorId) UniversalNotifications.dismiss(lastFeedbackErrorId);
      lastFeedbackErrorId = notificationId;
    }

    // Return notification ID in case caller wants to dismiss it manually
    return notificationId;
  }

  /**
   * Handle copy as HTML button click
   * @param {HTMLElement} descContainer - The description container
   */
  function handleCopyHtml(descContainer) {
    const exportControls = descContainer.querySelector(
      ".chart-export-controls"
    );
    if (!exportControls) return;

    window.ChartAccessibilityExport.copyHtmlToClipboard(descContainer)
      .then((success) => {
        if (success) {
          showFeedbackTooltip(exportControls, "HTML copied to clipboard");
        } else {
          showFeedbackTooltip(exportControls, "Failed to copy HTML", true);
        }
      })
      .catch((error) => {
        console.error("[Chart Accessibility] Error copying HTML:", error);
        showFeedbackTooltip(exportControls, "Failed to copy HTML", true);
      });
  }

  /**
   * Handle copy as text button click
   * @param {HTMLElement} descContainer - The description container
   */
  function handleCopyText(descContainer) {
    const exportControls = descContainer.querySelector(
      ".chart-export-controls"
    );
    if (!exportControls) return;

    window.ChartAccessibilityExport.copyTextToClipboard(descContainer)
      .then((success) => {
        if (success) {
          showFeedbackTooltip(exportControls, "Text copied to clipboard");
        } else {
          showFeedbackTooltip(exportControls, "Failed to copy text", true);
        }
      })
      .catch((error) => {
        console.error("[Chart Accessibility] Error copying text:", error);
        showFeedbackTooltip(exportControls, "Failed to copy text", true);
      });
  }

  /**
   * Handle copy as formatted text button click
   * @param {HTMLElement} descContainer - The description container
   */
  function handleCopyFormatted(descContainer) {
    const exportControls = descContainer.querySelector(
      ".chart-export-controls"
    );
    if (!exportControls) return;

    window.ChartAccessibilityExport.copyFormattedTextForWord(descContainer)
      .then((success) => {
        if (success) {
          showFeedbackTooltip(exportControls, "Formatted text copied for Word");
        } else {
          showFeedbackTooltip(
            exportControls,
            "Failed to copy formatted text",
            true
          );
        }
      })
      .catch((error) => {
        console.error(
          "[Chart Accessibility] Error copying formatted text:",
          error
        );
        showFeedbackTooltip(
          exportControls,
          "Failed to copy formatted text",
          true
        );
      });
  }

  /**
   * Handle download as HTML button click
   * @param {HTMLElement} descContainer - The description container
   */
  function handleDownloadHtml(descContainer) {
    const exportControls = descContainer.querySelector(
      ".chart-export-controls"
    );
    if (!exportControls) return;

    try {
      // Extract chart ID from container ID
      const containerIdMatch = descContainer.id.match(
        /chart-description-([\w-]+)/
      );
      const chartId = containerIdMatch ? containerIdMatch[1] : "chart";

      window.ChartAccessibilityExport.downloadAsHtml(
        descContainer,
        `chart-description-${chartId}.html`
      );

      showFeedbackTooltip(exportControls, "HTML downloaded");
    } catch (error) {
      console.error("[Chart Accessibility] Error downloading HTML:", error);
      showFeedbackTooltip(exportControls, "Failed to download HTML", true);
    }
  }

  /**
   * Handle download as text button click
   * @param {HTMLElement} descContainer - The description container
   */
  function handleDownloadText(descContainer) {
    const exportControls = descContainer.querySelector(
      ".chart-export-controls"
    );
    if (!exportControls) return;

    try {
      // Extract chart ID from container ID
      const containerIdMatch = descContainer.id.match(
        /chart-description-([\w-]+)/
      );
      const chartId = containerIdMatch ? containerIdMatch[1] : "chart";

      window.ChartAccessibilityExport.downloadAsText(
        descContainer,
        `chart-description-${chartId}.txt`
      );

      showFeedbackTooltip(exportControls, "Text downloaded");
    } catch (error) {
      console.error("[Chart Accessibility] Error downloading text:", error);
      showFeedbackTooltip(exportControls, "Failed to download text", true);
    }
  }

  /**
   * Handle download as Markdown button click
   * @param {HTMLElement} descContainer - The description container
   */
  function handleDownloadMarkdown(descContainer) {
    const exportControls = descContainer.querySelector(
      ".chart-export-controls"
    );
    if (!exportControls) return;

    try {
      // Extract chart ID from container ID
      const containerIdMatch = descContainer.id.match(
        /chart-description-([\w-]+)/
      );
      const chartId = containerIdMatch ? containerIdMatch[1] : "chart";

      window.ChartAccessibilityExport.downloadAsMarkdown(
        descContainer,
        `chart-description-${chartId}.md`
      );

      showFeedbackTooltip(exportControls, "Markdown downloaded");
    } catch (error) {
      console.error("[Chart Accessibility] Error downloading Markdown:", error);
      showFeedbackTooltip(exportControls, "Failed to download Markdown", true);
    }
  }

  /**
   * Get copy HTML icon SVG
   * @returns {string} SVG HTML
   */
  function getCopyHtmlIcon() {
    return `<svg xmlns="http://www.w3.org/2000/svg" width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true" focusable="false">
    <path d="M10 13a5 5 0 0 0 7.54.54l3-3a5 5 0 0 0-7.07-7.07l-1.72 1.71"></path>
    <path d="M14 11a5 5 0 0 0-7.54-.54l-3 3a5 5 0 0 0 7.07 7.07l1.71-1.71"></path>
  </svg>`;
  }

  /**
   * Get copy text icon SVG
   * @returns {string} SVG HTML
   */
  function getCopyTextIcon() {
    return `<svg xmlns="http://www.w3.org/2000/svg" width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true" focusable="false">
    <rect x="9" y="9" width="13" height="13" rx="2" ry="2"></rect>
    <path d="M5 15H4a2 2 0 0 1-2-2V4a2 2 0 0 1 2-2h9a2 2 0 0 1 2 2v1"></path>
  </svg>`;
  }

  /**
   * Get copy formatted text icon SVG
   * @returns {string} SVG HTML
   */
  function getCopyFormattedIcon() {
    return `<svg xmlns="http://www.w3.org/2000/svg" width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true" focusable="false">
  <path d="M12 3h7a2 2 0 0 1 2 2v14a2 2 0 0 1-2 2h-7m0-18H5a2 2 0 0 0-2 2v14a2 2 0 0 0 2 2h7m0-18v18"></path>
  <rect x="7" y="7" width="6" height="2"></rect>
  <rect x="7" y="13" width="10" height="2"></rect>
  <rect x="7" y="17" width="8" height="2"></rect>
</svg>`;
  }

  /**
   * Get download HTML icon SVG
   * @returns {string} SVG HTML
   */
  function getDownloadHtmlIcon() {
    return `<svg xmlns="http://www.w3.org/2000/svg" width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true" focusable="false">
    <path d="M4 20h16"></path>
    <path d="M12 4v12"></path>
    <path d="m8 12 4 4 4-4"></path>
  </svg>`;
  }

  /**
   * Get download text icon SVG
   * @returns {string} SVG HTML
   */
  function getDownloadTextIcon() {
    return `<svg xmlns="http://www.w3.org/2000/svg" width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true" focusable="false">
    <line x1="8" y1="6" x2="21" y2="6"></line>
    <line x1="8" y1="12" x2="21" y2="12"></line>
    <line x1="8" y1="18" x2="21" y2="18"></line>
    <line x1="3" y1="6" x2="3.01" y2="6"></line>
    <line x1="3" y1="12" x2="3.01" y2="12"></line>
    <line x1="3" y1="18" x2="3.01" y2="18"></line>
  </svg>`;
  }

  /**
   * Get download Markdown icon SVG
   * @returns {string} SVG HTML
   */
  function getDownloadMarkdownIcon() {
    return `<svg xmlns="http://www.w3.org/2000/svg" width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true" focusable="false">
    <path d="M21 15V6a2 2 0 0 0-2-2H5a2 2 0 0 0-2 2v9"></path>
    <polyline points="7 10 12 15 17 10"></polyline>
    <line x1="12" y1="15" x2="12" y2="3"></line>
    <path d="M3 21h18"></path>
  </svg>`;
  }

  /**
   * Format numbers according to style guide
   * @param {number} num - The number to format
   * @param {boolean} isRanking - Whether this is a ranking (1st, 2nd, etc.)
   * @returns {string} Formatted number as word or numeral
   */
  function formatNumberToWord(num, isRanking = false) {
    // Arrays for number words and ranking words
    const numberWords = [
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
    ];
    const rankingWords = [
      "first",
      "second",
      "third",
      "fourth",
      "fifth",
      "sixth",
      "seventh",
      "eighth",
      "ninth",
    ];

    // Handle rankings
    if (isRanking) {
      if (num >= 1 && num <= 9) {
        return rankingWords[num - 1];
      } else {
        // 10th and above
        return `${num}th`;
      }
    }

    // Handle regular numbers
    if (num >= 0 && num <= 9) {
      return numberWords[num];
    } else {
      // Use numerals for 10 and above
      return num.toString();
    }
  }

  /**
   * Detect what type of time periods the labels represent (months, days, years, etc.)
   * @param {Array} labels - The chart labels
   * @returns {string|null} The detected time period type or null if not detected
   */
  function detectTimePeriodsType(labels) {
    // If no labels or not enough labels, return null
    if (!labels || !Array.isArray(labels) || labels.length < 2) {
      return null;
    }

    // Convert labels to lowercase for matching
    const lowerLabels = labels.map((label) => String(label).toLowerCase());

    // Check for month names
    const monthNames = [
      "january",
      "february",
      "march",
      "april",
      "may",
      "june",
      "july",
      "august",
      "september",
      "october",
      "november",
      "december",
      "jan",
      "feb",
      "mar",
      "apr",
      "may",
      "jun",
      "jul",
      "aug",
      "sep",
      "oct",
      "nov",
      "dec",
    ];

    const hasMonths = lowerLabels.some((label) => monthNames.includes(label));
    if (hasMonths) return "months";

    // Check for days of the week
    const dayNames = [
      "monday",
      "tuesday",
      "wednesday",
      "thursday",
      "friday",
      "saturday",
      "sunday",
      "mon",
      "tue",
      "wed",
      "thu",
      "fri",
      "sat",
      "sun",
    ];

    const hasDays = lowerLabels.some((label) => dayNames.includes(label));
    if (hasDays) return "days";

    // Check for years (e.g., 2020, 2021, 2022)
    const yearPattern = /^(19|20)\d{2}$/;
    const hasYears = lowerLabels.some((label) => yearPattern.test(label));
    if (hasYears) return "years";

    // Check for date patterns
    const datePattern = /\d{1,2}[-/]\d{1,2}([-/]\d{2,4})?/;
    const hasDatePattern = lowerLabels.some((label) => datePattern.test(label));
    if (hasDatePattern) return "dates";

    // Check for time patterns (HH:MM:SS or HH:MM)
    const timePattern = /\d{1,2}:\d{2}(:\d{2})?/;
    const hasTimePattern = lowerLabels.some((label) => timePattern.test(label));
    if (hasTimePattern) return "times";

    // Check for quarters (Q1, Q2, Q3, Q4)
    const quarterPattern = /^q[1-4]$/;
    const hasQuarters = lowerLabels.some((label) => quarterPattern.test(label));
    if (hasQuarters) return "quarters";

    // Unable to detect a specific time period
    return null;
  }

  /**
   * Format a list of items as a comma-separated string with "and" before the last item
   * @param {Array} items - Array of items to format
   * @param {boolean} lowercase - Whether to convert items to lowercase
   * @returns {string} Formatted string (e.g., "item1, item2 and item3")
   */
  function formatListWithAnd(items, lowercase = true) {
    if (!items || items.length === 0) return "";

    // Convert items to lowercase if needed
    const formattedItems = lowercase
      ? items.map((item) =>
          typeof item === "string" ? item.toLowerCase() : item
        )
      : [...items];

    if (formattedItems.length === 1) {
      return formattedItems[0];
    } else if (formattedItems.length === 2) {
      return `${formattedItems[0]} and ${formattedItems[1]}`;
    } else {
      const lastItem = formattedItems.pop();
      return `${formattedItems.join(", ")} and ${lastItem}`;
    }
  }

  /**
   * Pluralise a word based on count (British spelling in comments, but function name uses 's')
   * @param {number} count - The count to determine plural form
   * @param {string} word - The word to potentially pluralise
   * @returns {string} The word in singular or plural form as appropriate
   */
  function pluralize(count, word) {
    // If count is 1, return singular form
    if (count === 1) {
      return word;
    }

    // Common irregular plurals in axis labels
    const irregulars = {
      person: "people",
      child: "children",
      datum: "data",
      criterion: "criteria",
      analysis: "analyses",
      basis: "bases",
      crisis: "crises",
    };

    const lowerWord = word.toLowerCase();
    if (irregulars[lowerWord]) {
      // Preserve original capitalisation
      return word.charAt(0) === word.charAt(0).toUpperCase()
        ? irregulars[lowerWord].charAt(0).toUpperCase() +
            irregulars[lowerWord].slice(1)
        : irregulars[lowerWord];
    }

    // Regular plural rules
    if (lowerWord.endsWith("y") && !lowerWord.match(/[aeiou]y$/)) {
      // category → categories, but day → days
      return word.slice(0, -1) + "ies";
    } else if (lowerWord.match(/[sxz]$|[cs]h$/)) {
      // class → classes, box → boxes, match → matches
      return word + "es";
    } else if (lowerWord.endsWith("f")) {
      // leaf → leaves
      return word.slice(0, -1) + "ves";
    } else if (lowerWord.endsWith("fe")) {
      // life → lives
      return word.slice(0, -2) + "ves";
    } else {
      // Default: just add 's'
      return word + "s";
    }
  }

  /**
   * Generate a short description for a chart
   * @param {Object} chartInstance - The Chart.js instance
   * @param {Object} chartData - The original chart data object
   * @param {string} chartType - The type of chart
   * @returns {string} A short description
   */
  function generateShortDescription(chartInstance, chartData, chartType) {
    // Get chart title
    const title = getChartTitle(chartInstance, chartData);

    // Get axis information
    const xAxisLabel = getAxisLabel(chartInstance, "x");
    const yAxisLabel = getAxisLabel(chartInstance, "y");
    const xAxisLabelLowercase = getAxisLabel(chartInstance, "x", true);
    const yAxisLabelLowercase = getAxisLabel(chartInstance, "y", true);

    // Count datasets and data points
    const datasetCount = chartInstance.data.datasets.length;
    const dataPointCount = chartInstance.data.labels
      ? chartInstance.data.labels.length
      : 0;

    // Get the time period type if applicable
    const timePeriodType = detectTimePeriodsType(chartInstance.data.labels);

    // Determine the value descriptor (use dataset label if only one dataset)
    let valueDescriptor = yAxisLabelLowercase || "values"; // Use lowercase by default for short description
    if (datasetCount === 1 && chartInstance.data.datasets[0].label) {
      // Use the dataset label but convert to lowercase for sentence context
      valueDescriptor = chartInstance.data.datasets[0].label.toLowerCase();
    }

    // Get dataset labels for multi-dataset charts
    let datasetLabels = [];
    if (datasetCount > 1) {
      datasetLabels = chartInstance.data.datasets.map(
        (dataset) => dataset.label || "Unlabelled dataset"
      );
    }

    // Format dataset labels string if needed
    const datasetLabelsString =
      datasetCount > 1 ? `: ${formatListWithAnd(datasetLabels)}` : "";

    // Create basic description based on chart type
    let basicDescription = "";

    switch (chartType) {
      case "bar":
        // Prefer explicit axis labels over detected time period types for better precision
        let xAxisDescriptor;
        if (xAxisLabel) {
          // Use the explicit axis label and pluralise it appropriately
          xAxisDescriptor = pluralize(dataPointCount, xAxisLabel.toLowerCase());
        } else {
          // Fall back to detected time period (already plural) or "categories"
          xAxisDescriptor = timePeriodType || "categories";
        }

        basicDescription = `A bar chart titled "${title}" showing ${valueDescriptor} for ${formatNumberToWord(
          dataPointCount
        )} ${xAxisDescriptor}${
          datasetCount > 1
            ? ` for ${formatNumberToWord(
                datasetCount
              )} data series${datasetLabelsString}`
            : ""
        }.`;
        break;

      case "line":
        // Prefer explicit axis labels over detected time period types for better precision
        let lineXAxisDescriptor;
        if (xAxisLabel) {
          // Use the explicit axis label and pluralise it appropriately
          lineXAxisDescriptor = pluralize(
            dataPointCount,
            xAxisLabel.toLowerCase()
          );
        } else {
          // Fall back to detected time period (already plural) or "time periods"
          lineXAxisDescriptor = timePeriodType || "time periods";
        }

        basicDescription = `A line chart titled "${title}" showing ${valueDescriptor} over ${formatNumberToWord(
          dataPointCount
        )} ${lineXAxisDescriptor}${
          datasetCount > 1
            ? ` for ${formatNumberToWord(
                datasetCount
              )} data series${datasetLabelsString}`
            : ""
        }.`;
        break;

      case "pie":
      case "doughnut":
        basicDescription = `A ${chartType} chart titled "${title}" showing the distribution of ${formatNumberToWord(
          dataPointCount
        )} categories.`;
        break;

      case "scatter":
        basicDescription = `A scatter plot titled "${title}" showing the relationship between ${
          xAxisLabelLowercase || "x-values"
        } and ${yAxisLabelLowercase || "y-values"}${
          datasetCount > 1
            ? ` for ${formatNumberToWord(
                datasetCount
              )} data series${datasetLabelsString}`
            : ""
        }.`;
        break;

      case "bubble":
        basicDescription = `A bubble chart titled "${title}" showing the relationship between ${
          xAxisLabelLowercase || "x-values"
        }, ${yAxisLabelLowercase || "y-values"}, and bubble size${
          datasetCount > 1
            ? ` for ${formatNumberToWord(
                datasetCount
              )} data series${datasetLabelsString}`
            : ""
        }.`;
        break;

      case "radar":
        basicDescription = `A radar chart titled "${title}" comparing ${formatNumberToWord(
          dataPointCount
        )} metrics${
          datasetCount > 1
            ? ` across ${formatNumberToWord(
                datasetCount
              )} data series${datasetLabelsString}`
            : ""
        }.`;
        break;

      case "polarArea":
        basicDescription = `A polar area chart titled "${title}" showing the distribution of ${formatNumberToWord(
          dataPointCount
        )} categories.`;
        break;

      default:
        basicDescription = `A ${chartType} chart titled "${title}"${
          dataPointCount > 0
            ? ` with ${formatNumberToWord(dataPointCount)} data points`
            : ""
        }${
          datasetCount > 1
            ? ` across ${formatNumberToWord(
                datasetCount
              )} data series${datasetLabelsString}`
            : ""
        }.`;
    }

    // Get data insights and primary takeaway
    const analysis = analyzeChartForInsights(
      chartInstance,
      chartData,
      chartType
    );

    // Combine basic description with primary takeaway if available
    if (analysis.primaryTakeaway) {
      return `${basicDescription} ${analysis.primaryTakeaway}`;
    }

    return basicDescription;
  }

  // Characters that must not reach innerHTML from author data (chart labels, titles, insights).
  const HTML_ESCAPE_MAP = Object.freeze({
    "&": "&amp;",
    "<": "&lt;",
    ">": "&gt;",
    '"': "&quot;",
    "'": "&#39;",
  });

  /**
   * Escape author text for insertion into the detailed description HTML.
   * Applied at HTML assembly only: the plain-text short description must stay unescaped.
   * @param {*} value - Author-supplied text (or a value that stringifies to it)
   * @returns {string} HTML-safe text
   */
  function escapeDetailedHtml(value) {
    return String(value).replace(/[&<>"']/g, (ch) => HTML_ESCAPE_MAP[ch]);
  }

  /**
   * Generate a detailed description for a chart
   * @param {Object} chartInstance - The Chart.js instance
   * @param {Object} chartData - The original chart data object
   * @param {string} chartType - The type of chart
   * @returns {string} A detailed description with HTML formatting
   */
  function generateDetailedDescription(chartInstance, chartData, chartType) {
    // Values may be non-numeric author strings (formatValue returns those as-is), so escape the result.
    const fmtEsc = (value) => escapeDetailedHtml(formatValue(value));

    // Initialize the detailed description container
    let description = `<div class="chart-detailed-description">`;
    // Get basic chart information
    const title = getChartTitle(chartInstance, chartData);
    const xAxisLabel = getAxisLabel(chartInstance, "x");
    const yAxisLabel = getAxisLabel(chartInstance, "y");
    const xAxisLabelLowercase = getAxisLabel(chartInstance, "x", true);
    const yAxisLabelLowercase = getAxisLabel(chartInstance, "y", true);

    // Extract data points and perform analysis
    const datasets = chartInstance.data.datasets;
    const labels = chartInstance.data.labels || [];

    // Get time period type if applicable
    const timePeriodType = detectTimePeriodsType(labels);

    // Determine value descriptor (use dataset label if only one dataset)
    let valueDescriptor = yAxisLabel || "values";
    let valueDescriptorLowercase = yAxisLabelLowercase || "values";
    if (datasets.length === 1 && datasets[0].label) {
      valueDescriptor = datasets[0].label;
      valueDescriptorLowercase = datasets[0].label.toLowerCase();
    }

    // Determine x-axis descriptor - prefer explicit axis label over detected time period
    let xAxisDescriptor;
    if (xAxisLabel) {
      // Use the explicit axis label and pluralise it appropriately
      xAxisDescriptor = pluralize(labels.length, xAxisLabel.toLowerCase());
    } else {
      // Fall back to detected time period (already plural) or "categories"
      xAxisDescriptor = timePeriodType || "categories";
    }
    const xAxisDescriptorCapitalized =
      xAxisDescriptor.charAt(0).toUpperCase() + xAxisDescriptor.slice(1);

    // Start with chart construction section
    description += `<section class="chart-section chart-construction-section">
      <h4 class="chart-details-heading">Chart Construction</h4>`;

    // Add structure description based on chart type
    switch (chartType) {
      case "bar":
        // For bar charts - use the already-determined xAxisDescriptor which prefers explicit labels
        description += `<p>This ${chartType} chart titled "${escapeDetailedHtml(title)}" shows ${escapeDetailedHtml(valueDescriptorLowercase)} for ${escapeDetailedHtml(xAxisDescriptor)}.</p>`;

        if (datasets.length > 1) {
          description += `<p>The chart has ${formatNumberToWord(
            datasets.length
          )} data series:</p>`;
          description += `<ul>`;
          datasets.forEach((dataset) => {
            // Convert dataset label to lowercase for better accessibility
            const labelText = dataset.label
              ? dataset.label.toLowerCase()
              : "unlabelled dataset";
            description += `<li>${escapeDetailedHtml(labelText)}</li>`;
          });
          description += `</ul>`;
        } else {
          // For single dataset, also convert to lowercase
          const singleLabelText = datasets[0].label
            ? datasets[0].label.toLowerCase()
            : "";
          description += `<p>The chart has one data series${
            singleLabelText ? `: ${escapeDetailedHtml(singleLabelText)}` : ""
          }.</p>`;
        }

        // Add data points as bullet list
        if (labels.length > 0) {
          description += `<p>and ${formatNumberToWord(
            labels.length
          )} data points${datasets.length > 1 ? " per series" : ""}:</p>`;
          description += `<ul>`;
          labels.forEach((label) => {
            description += `<li>${escapeDetailedHtml(label.toString().toLowerCase())}</li>`;
          });
          description += `</ul>`;
        }

        description += `<p>${escapeDetailedHtml(xAxisDescriptorCapitalized)} are plotted on the x-axis and ${escapeDetailedHtml(valueDescriptorLowercase)} are plotted on the y-axis.</p>`;

        // Add key insights/data analysis with heading
        description += `</section>
        <section class="chart-section chart-insights-section">
          <h4 class="chart-details-heading">Key Insights</h4>`;
        const analysis = analyzeChartForInsights(
          chartInstance,
          chartData,
          chartType
        );
        // Check if advanced analysis was used
        if (analysis.advancedAnalysis) {
          console.log(
            "[Chart Accessibility] Advanced statistical analysis applied."
          );
        }
        description += `<ul>`;
        if (analysis.primaryTakeaway) {
          description += `<li><strong>${escapeDetailedHtml(analysis.primaryTakeaway)}</strong></li>`;
        }
        analysis.insights.forEach((insight) => {
          description += `<li>${escapeDetailedHtml(insight)}</li>`;
        });
        description += `</ul>`;

        // Add statistical summary if available
        if (analysis.statistics) {
          description += `</section>
          <section class="chart-section chart-statistics-section">
            <h4 class="chart-details-heading">Statistical Summary</h4>`;
          description += `<ul>`;
          description += `<li>Mean: ${fmtEsc(
            analysis.statistics.mean
          )}</li>`;
          description += `<li>Median: ${fmtEsc(
            analysis.statistics.median
          )}</li>`;
          description += `<li>Standard Deviation: ${fmtEsc(
            analysis.statistics.standardDeviation
          )}</li>`;
          description += `<li>95% Confidence Interval: ${fmtEsc(
            analysis.statistics.confidenceInterval.lower
          )} to ${fmtEsc(
            analysis.statistics.confidenceInterval.upper
          )}</li>`;
          description += `</ul>`;
        }

        // List all data points with heading
        description += `</section>
        <section class="chart-section chart-data-points-section">
          <h4 class="chart-details-heading">Complete Data Points</h4>`;
        description += `<ul>`;
        labels.forEach((label, index) => {
          let dataValues = [];
          datasets.forEach((dataset) => {
            if (dataset.data[index] !== undefined) {
              dataValues.push({
                label: dataset.label || "Dataset",
                value: dataset.data[index],
              });
            }
          });

          // Format data points consistently
          const dataPointDesc = dataValues
            .map((dv) => `${escapeDetailedHtml(dv.label)}: ${fmtEsc(dv.value)}`)
            .join(", ");
          description += `<li>${escapeDetailedHtml(label)}: ${dataPointDesc}</li>`;
        });
        description += `</ul>`;
        break;

      case "line":
        // Use the already-determined xAxisDescriptor which prefers explicit labels
        description += `<p>This ${chartType} chart titled "${escapeDetailedHtml(title)}" shows trends over ${escapeDetailedHtml(xAxisDescriptor)}.</p>`;

        // Add dataset information as bullet list if multiple datasets
        if (datasets.length > 1) {
          description += `<p>The chart has ${formatNumberToWord(
            datasets.length
          )} data series:</p>`;
          description += `<ul>`;
          datasets.forEach((dataset) => {
            // Convert dataset label to lowercase for better accessibility
            const labelText = dataset.label
              ? dataset.label.toLowerCase()
              : "unlabelled dataset";
            description += `<li>${escapeDetailedHtml(labelText)}</li>`;
          });
          description += `</ul>`;
        } else {
          // For single dataset, also convert to lowercase
          const singleLabelText = datasets[0].label
            ? datasets[0].label.toLowerCase()
            : "";
          description += `<p>The chart has one data series${
            singleLabelText ? `: ${escapeDetailedHtml(singleLabelText)}` : ""
          }.</p>`;
        }

        // Add data points as bullet list
        if (labels.length > 0) {
          description += `<p>and ${formatNumberToWord(
            labels.length
          )} data points${datasets.length > 1 ? " per series" : ""}:</p>`;
          description += `<ul>`;
          labels.forEach((label) => {
            description += `<li>${escapeDetailedHtml(label.toString().toLowerCase())}</li>`;
          });
          description += `</ul>`;
        }

        description += `<p>${escapeDetailedHtml(xAxisDescriptorCapitalized)} are shown on the x-axis and ${escapeDetailedHtml(valueDescriptorLowercase)} on the y-axis.</p>`;

        // Add key insights with heading
        description += `</section>
        <section class="chart-section chart-insights-section">
          <h4 class="chart-details-heading">Key Insights</h4>`;
        const lineAnalysis = analyzeChartForInsights(
          chartInstance,
          chartData,
          chartType
        );
        // Check if advanced analysis was used
        if (lineAnalysis.advancedAnalysis) {
          console.log(
            "[Chart Accessibility] Advanced statistical analysis applied."
          );
        }
        description += `<ul>`;
        if (lineAnalysis.primaryTakeaway) {
          description += `<li><strong>${escapeDetailedHtml(lineAnalysis.primaryTakeaway)}</strong></li>`;
        }
        lineAnalysis.insights.forEach((insight) => {
          description += `<li>${escapeDetailedHtml(insight)}</li>`;
        });
        description += `</ul>`;

        // Add statistical summary if available
        if (lineAnalysis.statistics) {
          description += `</section>
          <section class="chart-section chart-statistics-section">
            <h4 class="chart-details-heading">Statistical Summary</h4>`;
          description += `<ul>`;
          description += `<li>Mean: ${fmtEsc(
            lineAnalysis.statistics.mean
          )}</li>`;
          description += `<li>Median: ${fmtEsc(
            lineAnalysis.statistics.median
          )}</li>`;
          description += `<li>Standard Deviation: ${fmtEsc(
            lineAnalysis.statistics.standardDeviation
          )}</li>`;
          description += `<li>95% Confidence Interval: ${fmtEsc(
            lineAnalysis.statistics.confidenceInterval.lower
          )} to ${fmtEsc(
            lineAnalysis.statistics.confidenceInterval.upper
          )}</li>`;
          description += `</ul>`;
        }

        // Complete data points listing for each time period with heading
        description += `</section>
        <section class="chart-section chart-data-points-section">
          <h4 class="chart-details-heading">Complete Data Points</h4>`;
        description += `<ul>`;
        labels.forEach((label, index) => {
          description += `<li>${escapeDetailedHtml(label)}: `;
          const points = datasets
            .map(
              (d) => `${escapeDetailedHtml(d.label || "Dataset")}: ${fmtEsc(d.data[index])}`
            )
            .join(", ");
          description += `${points}</li>`;
        });
        description += `</ul>`;
        break;

      case "pie":
      case "doughnut":
        description += `<p>This ${chartType} chart titled "${escapeDetailedHtml(title)}" shows the distribution of categories.</p>`;

        // Add data points as bullet list
        if (labels.length > 0) {
          description += `<p>The chart shows ${formatNumberToWord(
            labels.length
          )} categories:</p>`;
          description += `<ul>`;
          labels.forEach((label) => {
            description += `<li>${escapeDetailedHtml(label.toString().toLowerCase())}</li>`;
          });
          description += `</ul>`;
        }

        // Add key insights with heading
        description += `</section>
        <section class="chart-section chart-insights-section">
          <h4 class="chart-details-heading">Key Insights</h4>`;
        const pieAnalysis = analyzeChartForInsights(
          chartInstance,
          chartData,
          chartType
        );
        // Check if advanced analysis was used
        if (pieAnalysis.advancedAnalysis) {
          console.log(
            "[Chart Accessibility] Advanced statistical analysis applied."
          );
        }
        description += `<ul>`;
        if (pieAnalysis.primaryTakeaway) {
          description += `<li><strong>${escapeDetailedHtml(pieAnalysis.primaryTakeaway)}</strong></li>`;
        }
        pieAnalysis.insights.forEach((insight) => {
          description += `<li>${escapeDetailedHtml(insight)}</li>`;
        });
        description += `</ul>`;

        // Add statistical summary if available
        if (pieAnalysis.statistics) {
          description += `</section>
          <section class="chart-section chart-statistics-section">
            <h4 class="chart-details-heading">Statistical Summary</h4>`;
          description += `<ul>`;
          description += `<li>Mean: ${fmtEsc(
            pieAnalysis.statistics.mean
          )}</li>`;
          description += `<li>Median: ${fmtEsc(
            pieAnalysis.statistics.median
          )}</li>`;
          description += `<li>Standard Deviation: ${fmtEsc(
            pieAnalysis.statistics.standardDeviation
          )}</li>`;
          description += `<li>95% Confidence Interval: ${fmtEsc(
            pieAnalysis.statistics.confidenceInterval.lower
          )} to ${fmtEsc(
            pieAnalysis.statistics.confidenceInterval.upper
          )}</li>`;
          description += `</ul>`;
        }

        // Complete data listing with heading
        description += `</section>
        <section class="chart-section chart-data-points-section">
          <h4 class="chart-details-heading">Complete Data Points</h4>`;
        description += `<ul>`;
        const pieData = datasets[0].data;
        const total = pieData.reduce((sum, value) => sum + value, 0);

        labels.forEach((label, index) => {
          const value = pieData[index];
          const percentage = ((value / total) * 100).toFixed(1);
          description += `<li>${escapeDetailedHtml(label)}: ${fmtEsc(
            value
          )} (${percentage}%)</li>`;
        });
        description += `</ul>`;
        break;

      case "scatter":
        description += `<p>This ${chartType} chart titled "${escapeDetailedHtml(title)}" shows the relationship between ${escapeDetailedHtml(xAxisLabel || "x-values")} and ${escapeDetailedHtml(yAxisLabel || "y-values")}.</p>`;

        // Add dataset information as bullet list if multiple datasets
        if (datasets.length > 1) {
          description += `<p>The chart has ${formatNumberToWord(
            datasets.length
          )} data series:</p>`;
          description += `<ul>`;
          datasets.forEach((dataset) => {
            // Convert dataset label to lowercase for better accessibility
            const labelText = dataset.label
              ? dataset.label.toLowerCase()
              : "unlabelled dataset";
            description += `<li>${escapeDetailedHtml(labelText)}</li>`;
          });
          description += `</ul>`;
        } else {
          // For single dataset, also convert to lowercase
          const singleLabelText = datasets[0].label
            ? datasets[0].label.toLowerCase()
            : "";
          description += `<p>The chart has one data series${
            singleLabelText ? `: ${escapeDetailedHtml(singleLabelText)}` : ""
          }.</p>`;
        }

        description += `<p>The chart contains a total of ${formatNumberToWord(
          getTotalPointCount(datasets)
        )} data points.</p>`;

        // Add correlation analysis as key insight with heading
        description += `</section>
        <section class="chart-section chart-insights-section">
          <h4 class="chart-details-heading">Key Insights</h4>`;
        const scatterAnalysis = analyzeChartForInsights(
          chartInstance,
          chartData,
          chartType
        );
        // Check if advanced analysis was used
        if (scatterAnalysis.advancedAnalysis) {
          console.log(
            "[Chart Accessibility] Advanced statistical analysis applied."
          );
        }
        description += `<ul>`;
        if (scatterAnalysis.primaryTakeaway) {
          description += `<li><strong>${escapeDetailedHtml(scatterAnalysis.primaryTakeaway)}</strong></li>`;
        }
        scatterAnalysis.insights.forEach((insight) => {
          description += `<li>${escapeDetailedHtml(insight)}</li>`;
        });
        description += `</ul>`;

        // Add statistical summary if available
        if (scatterAnalysis.statistics) {
          description += `</section>
          <section class="chart-section chart-statistics-section">
            <h4 class="chart-details-heading">Statistical Summary</h4>`;
          description += `<ul>`;
          description += `<li>Mean: ${fmtEsc(
            scatterAnalysis.statistics.mean
          )}</li>`;
          description += `<li>Median: ${fmtEsc(
            scatterAnalysis.statistics.median
          )}</li>`;
          description += `<li>Standard Deviation: ${fmtEsc(
            scatterAnalysis.statistics.standardDeviation
          )}</li>`;
          description += `<li>95% Confidence Interval: ${fmtEsc(
            scatterAnalysis.statistics.confidenceInterval.lower
          )} to ${fmtEsc(
            scatterAnalysis.statistics.confidenceInterval.upper
          )}</li>`;
          description += `</ul>`;
        }

        // Only add sample data points for scatter plots (could be too many) with heading
        description += `</section>
        <section class="chart-section chart-data-points-section">
          <h4 class="chart-details-heading">Sample Data Points</h4>`;
        description += `<ul>`;
        datasets.forEach((dataset) => {
          const samplePoints = dataset.data.slice(0, 10);
          description += `<li>${escapeDetailedHtml(dataset.label || "Dataset")}: `;
          description += samplePoints
            .map(
              (point) => `(${fmtEsc(point.x)}, ${fmtEsc(point.y)})`
            )
            .join(", ");
          description += `</li>`;
        });
        description += `</ul>`;

        // Add note about full data availability
        if (getTotalPointCount(datasets) > 20) {
          description += `<p>Note: This chart contains ${formatNumberToWord(
            getTotalPointCount(datasets)
          )} total data points. Only a sample is shown above.</p>`;
        }
        break;

      case "bubble":
        description += `<p>This ${chartType} chart titled "${escapeDetailedHtml(title)}" shows the relationship between ${escapeDetailedHtml(xAxisLabel || "x-values")}, ${escapeDetailedHtml(yAxisLabel || "y-values")}, and bubble size.</p>`;

        // Add dataset information as bullet list if multiple datasets
        if (datasets.length > 1) {
          description += `<p>The chart has ${formatNumberToWord(
            datasets.length
          )} data series:</p>`;
          description += `<ul>`;
          datasets.forEach((dataset) => {
            // Convert dataset label to lowercase for better accessibility
            const labelText = dataset.label
              ? dataset.label.toLowerCase()
              : "unlabelled dataset";
            description += `<li>${escapeDetailedHtml(labelText)}</li>`;
          });
          description += `</ul>`;
        } else {
          // For single dataset, also convert to lowercase
          const singleLabelText = datasets[0].label
            ? datasets[0].label.toLowerCase()
            : "";
          description += `<p>The chart has one data series${
            singleLabelText ? `: ${escapeDetailedHtml(singleLabelText)}` : ""
          }.</p>`;
        }

        description += `<p>The chart contains a total of ${formatNumberToWord(
          getTotalPointCount(datasets)
        )} data points.</p>`;

        // Add key insights with heading
        description += `</section>
        <section class="chart-section chart-insights-section">
          <h4 class="chart-details-heading">Key Insights</h4>`;
        const bubbleAnalysis = analyzeChartForInsights(
          chartInstance,
          chartData,
          chartType
        );
        // Check if advanced analysis was used
        if (bubbleAnalysis.advancedAnalysis) {
          console.log(
            "[Chart Accessibility] Advanced statistical analysis applied."
          );
        }
        description += `<ul>`;
        if (bubbleAnalysis.primaryTakeaway) {
          description += `<li><strong>${escapeDetailedHtml(bubbleAnalysis.primaryTakeaway)}</strong></li>`;
        }
        bubbleAnalysis.insights.forEach((insight) => {
          description += `<li>${escapeDetailedHtml(insight)}</li>`;
        });
        description += `</ul>`;

        // Add statistical summary if available
        if (bubbleAnalysis.statistics) {
          description += `</section>
          <section class="chart-section chart-statistics-section">
            <h4 class="chart-details-heading">Statistical Summary</h4>`;
          description += `<ul>`;
          description += `<li>Mean: ${fmtEsc(
            bubbleAnalysis.statistics.mean
          )}</li>`;
          description += `<li>Median: ${fmtEsc(
            bubbleAnalysis.statistics.median
          )}</li>`;
          description += `<li>Standard Deviation: ${fmtEsc(
            bubbleAnalysis.statistics.standardDeviation
          )}</li>`;
          description += `<li>95% Confidence Interval: ${fmtEsc(
            bubbleAnalysis.statistics.confidenceInterval.lower
          )} to ${fmtEsc(
            bubbleAnalysis.statistics.confidenceInterval.upper
          )}</li>`;
          description += `</ul>`;
        }

        // Sample data points with heading
        description += `</section>
        <section class="chart-section chart-data-points-section">
          <h4 class="chart-details-heading">Sample Data Points</h4>`;
        description += `<ul>`;
        datasets.forEach((dataset) => {
          const samplePoints = dataset.data.slice(0, 10);
          description += `<li>${escapeDetailedHtml(dataset.label || "Dataset")}: `;
          description += samplePoints
            .map(
              (point) =>
                `(${fmtEsc(point.x)}, ${fmtEsc(
                  point.y
                )}, size: ${fmtEsc(point.r)})`
            )
            .join(", ");
          description += `</li>`;
        });
        description += `</ul>`;
        break;

      case "radar":
      case "polarArea":
        description += `<p>This ${chartType} chart titled "${escapeDetailedHtml(title)}" compares multiple metrics across categories.</p>`;

        // Add categories information as bullet list
        if (labels.length > 0) {
          description += `<p>The chart displays ${formatNumberToWord(
            labels.length
          )} categories:</p>`;
          description += `<ul>`;
          labels.forEach((label) => {
            description += `<li>${escapeDetailedHtml(label.toString().toLowerCase())}</li>`;
          });
          description += `</ul>`;
        }

        // Add dataset information as bullet list if multiple datasets
        if (datasets.length > 1) {
          description += `<p>The chart has ${formatNumberToWord(
            datasets.length
          )} data series:</p>`;
          description += `<ul>`;
          datasets.forEach((dataset) => {
            // Convert dataset label to lowercase for better accessibility
            const labelText = dataset.label
              ? dataset.label.toLowerCase()
              : "unlabelled dataset";
            description += `<li>${escapeDetailedHtml(labelText)}</li>`;
          });
          description += `</ul>`;
        } else {
          // For single dataset, also convert to lowercase
          const singleLabelText = datasets[0].label
            ? datasets[0].label.toLowerCase()
            : "";
          description += `<p>The chart has one data series${
            singleLabelText ? `: ${escapeDetailedHtml(singleLabelText)}` : ""
          }.</p>`;
        }

        // Add key insights with heading
        description += `</section>
        <section class="chart-section chart-insights-section">
          <h4 class="chart-details-heading">Key Insights</h4>`;
        const radarAnalysis = analyzeChartForInsights(
          chartInstance,
          chartData,
          chartType
        );
        // Check if advanced analysis was used
        if (radarAnalysis.advancedAnalysis) {
          console.log(
            "[Chart Accessibility] Advanced statistical analysis applied."
          );
        }
        description += `<ul>`;
        if (radarAnalysis.primaryTakeaway) {
          description += `<li><strong>${escapeDetailedHtml(radarAnalysis.primaryTakeaway)}</strong></li>`;
        }
        radarAnalysis.insights.forEach((insight) => {
          description += `<li>${escapeDetailedHtml(insight)}</li>`;
        });
        description += `</ul>`;

        // Add statistical summary if available
        if (radarAnalysis.statistics) {
          description += `</section>
          <section class="chart-section chart-statistics-section">
            <h4 class="chart-details-heading">Statistical Summary</h4>`;
          description += `<ul>`;
          description += `<li>Mean: ${fmtEsc(
            radarAnalysis.statistics.mean
          )}</li>`;
          description += `<li>Median: ${fmtEsc(
            radarAnalysis.statistics.median
          )}</li>`;
          description += `<li>Standard Deviation: ${fmtEsc(
            radarAnalysis.statistics.standardDeviation
          )}</li>`;
          description += `<li>95% Confidence Interval: ${fmtEsc(
            radarAnalysis.statistics.confidenceInterval.lower
          )} to ${fmtEsc(
            radarAnalysis.statistics.confidenceInterval.upper
          )}</li>`;
          description += `</ul>`;
        }

        // Complete data listing with heading
        description += `</section>
        <section class="chart-section chart-data-points-section">
          <h4 class="chart-details-heading">Complete Data Points</h4>`;
        description += `<ul>`;
        labels.forEach((label, index) => {
          description += `<li>${escapeDetailedHtml(label)}: `;
          description += datasets
            .map(
              (dataset) =>
                `${escapeDetailedHtml(dataset.label || "Dataset")}: ${fmtEsc(
                  dataset.data[index]
                )}`
            )
            .join(", ");
          description += `</li>`;
        });
        description += `</ul>`;
        break;

      default:
        description += `<p>This ${chartType} chart titled "${escapeDetailedHtml(title)}" presents data in a ${chartType} format.</p>`;

        // Add categories information as bullet list
        if (labels.length > 0) {
          description += `<p>The chart contains ${formatNumberToWord(
            labels.length
          )} categories:</p>`;
          description += `<ul>`;
          labels.forEach((label) => {
            description += `<li>${escapeDetailedHtml(label.toString().toLowerCase())}</li>`;
          });
          description += `</ul>`;
        }

        // Add dataset information as bullet list if multiple datasets
        if (datasets.length > 1) {
          description += `<p>The chart has ${formatNumberToWord(
            datasets.length
          )} data series:</p>`;
          description += `<ul>`;
          datasets.forEach((dataset) => {
            // Convert dataset label to lowercase for better accessibility
            const labelText = dataset.label
              ? dataset.label.toLowerCase()
              : "unlabelled dataset";
            description += `<li>${escapeDetailedHtml(labelText)}</li>`;
          });
          description += `</ul>`;
        } else {
          // For single dataset, also convert to lowercase
          const singleLabelText = datasets[0].label
            ? datasets[0].label.toLowerCase()
            : "";
          description += `<p>The chart has one data series${
            singleLabelText ? `: ${escapeDetailedHtml(singleLabelText)}` : ""
          }.</p>`;
        }

        // Add key insights with heading
        description += `</section>
        <section class="chart-section chart-insights-section">
          <h4 class="chart-details-heading">Key Insights</h4>`;
        const defaultAnalysis = analyzeChartForInsights(
          chartInstance,
          chartData,
          chartType
        );
        // Check if advanced analysis was used
        if (defaultAnalysis.advancedAnalysis) {
          console.log(
            "[Chart Accessibility] Advanced statistical analysis applied."
          );
        }
        description += `<ul>`;
        if (defaultAnalysis.primaryTakeaway) {
          description += `<li><strong>${escapeDetailedHtml(defaultAnalysis.primaryTakeaway)}</strong></li>`;
        }
        defaultAnalysis.insights.forEach((insight) => {
          description += `<li>${escapeDetailedHtml(insight)}</li>`;
        });
        description += `</ul>`;

        // Add statistical summary if available
        if (defaultAnalysis.statistics) {
          description += `</section>
          <section class="chart-section chart-statistics-section">
            <h4 class="chart-details-heading">Statistical Summary</h4>`;
          description += `<ul>`;
          description += `<li>Mean: ${fmtEsc(
            defaultAnalysis.statistics.mean
          )}</li>`;
          description += `<li>Median: ${fmtEsc(
            defaultAnalysis.statistics.median
          )}</li>`;
          description += `<li>Standard Deviation: ${fmtEsc(
            defaultAnalysis.statistics.standardDeviation
          )}</li>`;
          description += `<li>95% Confidence Interval: ${fmtEsc(
            defaultAnalysis.statistics.confidenceInterval.lower
          )} to ${fmtEsc(
            defaultAnalysis.statistics.confidenceInterval.upper
          )}</li>`;
          description += `</ul>`;
        }

        // Add generic data listing for unknown chart types with heading
        description += `</section>
        <section class="chart-section chart-data-points-section">
          <h4 class="chart-details-heading">Data Points</h4>`;
        description += `<ul>`;
        labels.forEach((label, index) => {
          description += `<li>${escapeDetailedHtml(label)}: `;
          description += datasets
            .map(
              (dataset) =>
                `${escapeDetailedHtml(dataset.label || "Dataset")}: ${fmtEsc(
                  dataset.data[index]
                )}`
            )
            .join(", ");
          description += `</li>`;
        });
        description += `</ul>`;
    }

    // Add the disclaimer text at the end
    description += `</section>
    <p class="chart-disclaimer">Description generated automatically, check data table to verify accuracy.</p>
    </div>`;

    return description;
  }

  /**
   * Get axis label from chart instance
   * @param {Object} chartInstance - The Chart.js instance
   * @param {string} axis - The axis to get the label for ('x' or 'y')
   * @param {boolean} lowercase - Whether to return the label in lowercase
   * @returns {string|null} The axis label or null if not found
   */
  function getAxisLabel(chartInstance, axis, lowercase = false) {
    if (
      chartInstance.options &&
      chartInstance.options.scales &&
      chartInstance.options.scales[axis] &&
      chartInstance.options.scales[axis].title &&
      chartInstance.options.scales[axis].title.text
    ) {
      const label = chartInstance.options.scales[axis].title.text;
      return lowercase ? label.charAt(0).toLowerCase() + label.slice(1) : label;
    }
    return null;
  }

  /**
   * Analyze dataset to get min, max, and average values
   * @param {Array} datasets - Array of Chart.js datasets
   * @returns {Object} Object with min, max, and average values, plus index information
   */
  function analyzeData(datasets) {
    let allValues = [];
    let valueIndices = {}; // To track where values came from

    // Extract all values from datasets
    datasets.forEach((dataset, datasetIndex) => {
      if (Array.isArray(dataset.data)) {
        // Handle different data formats
        dataset.data.forEach((value, valueIndex) => {
          // Skip null or undefined values
          if (value === null || value === undefined) return;

          let actualValue;
          if (typeof value === "object") {
            // Handle {x, y} format for scatter plots
            actualValue = value.y !== undefined ? value.y : value.x;
          } else {
            actualValue = value;
          }

          allValues.push(actualValue);
          // Store index information for reference
          valueIndices[actualValue] = {
            datasetIndex: datasetIndex,
            valueIndex: valueIndex,
          };
        });
      }
    });

    if (allValues.length === 0) {
      return { min: 0, max: 0, average: 0, maxIndex: 0, minIndex: 0 };
    }

    // Calculate statistics
    const min = Math.min(...allValues);
    const max = Math.max(...allValues);
    const sum = allValues.reduce((total, val) => total + val, 0);
    const average = (sum / allValues.length).toFixed(2);

    // Get indices for min and max values
    const minIndex = valueIndices[min]?.valueIndex || 0;
    const maxIndex = valueIndices[max]?.valueIndex || 0;

    return { min, max, average, minIndex, maxIndex };
  }

  /**
   * Analyze trend in data series
   * @param {Array} data - Array of data points
   * @returns {string} Description of trend (increasing, decreasing, stable, or fluctuating)
   */
  function analyzeTrend(data) {
    // Extract numeric values for analysis, filtering out nulls
    const values = data
      .map((value) => {
        if (value === null || value === undefined) return null;

        if (typeof value === "object") {
          return value.y !== undefined ? value.y : value.x;
        }
        return value;
      })
      .filter((value) => value !== null); // Filter out null values

    if (values.length < 2) return "unknown";

    // Calculate differences between consecutive points
    const differences = [];
    for (let i = 1; i < values.length; i++) {
      differences.push(values[i] - values[i - 1]);
    }

    // Count positive and negative changes
    const positiveChanges = differences.filter((diff) => diff > 0).length;
    const negativeChanges = differences.filter((diff) => diff < 0).length;
    const noChanges = differences.filter((diff) => diff === 0).length;

    // Calculate overall change
    const overallChange = values[values.length - 1] - values[0];

    // Determine trend type
    if (positiveChanges > 0.7 * differences.length) {
      return "consistently increasing";
    } else if (negativeChanges > 0.7 * differences.length) {
      return "consistently decreasing";
    } else if (noChanges > 0.7 * differences.length) {
      return "stable";
    } else if (overallChange > 0) {
      return "generally increasing with fluctuations";
    } else if (overallChange < 0) {
      return "generally decreasing with fluctuations";
    } else {
      return "fluctuating with no clear trend";
    }
  }

  /**
   * Get total number of data points across all datasets
   * @param {Array} datasets - Array of Chart.js datasets
   * @returns {number} Total number of data points
   */
  function getTotalPointCount(datasets) {
    return datasets.reduce((count, dataset) => count + dataset.data.length, 0);
  }

  /**
   * Calculate correlation coefficient between two arrays
   * @param {Array} xValues - Array of x values
   * @param {Array} yValues - Array of y values
   * @returns {number} Correlation coefficient (-1 to 1)
   */
  function calculateCorrelation(xValues, yValues) {
    if (xValues.length !== yValues.length || xValues.length === 0) {
      return 0;
    }

    const n = xValues.length;

    // Calculate means
    const xMean = xValues.reduce((sum, x) => sum + x, 0) / n;
    const yMean = yValues.reduce((sum, y) => sum + y, 0) / n;

    // Calculate variances and covariance
    let xxVar = 0;
    let yyVar = 0;
    let xyVar = 0;

    for (let i = 0; i < n; i++) {
      const xDiff = xValues[i] - xMean;
      const yDiff = yValues[i] - yMean;
      xxVar += xDiff * xDiff;
      yyVar += yDiff * yDiff;
      xyVar += xDiff * yDiff;
    }

    // Calculate correlation coefficient
    const correlation = xyVar / (Math.sqrt(xxVar) * Math.sqrt(yyVar));

    return isNaN(correlation) ? 0 : correlation;
  }

  /**
   * Describe correlation in words
   * @param {number} correlation - Correlation coefficient (-1 to 1)
   * @returns {string} Description of correlation
   */
  function describeCorrelation(correlation) {
    const absCorrelation = Math.abs(correlation);

    if (absCorrelation > 0.9) {
      return correlation > 0 ? "very strong positive" : "very strong negative";
    } else if (absCorrelation > 0.7) {
      return correlation > 0 ? "strong positive" : "strong negative";
    } else if (absCorrelation > 0.5) {
      return correlation > 0 ? "moderate positive" : "moderate negative";
    } else if (absCorrelation > 0.3) {
      return correlation > 0 ? "weak positive" : "weak negative";
    } else {
      return "very weak or no";
    }
  }

  /**
   * Format numeric value with appropriate precision
   * @param {number} value - The numeric value to format
   * @returns {string} Formatted value
   */
  function formatValue(value) {
    if (typeof value !== "number") return value;

    // Check if value is an integer
    if (Number.isInteger(value)) {
      return value.toString();
    }

    // For decimals, format with 1-2 decimal places depending on magnitude
    const absValue = Math.abs(value);
    if (absValue >= 100) {
      return value.toFixed(0);
    } else if (absValue >= 10) {
      return value.toFixed(1);
    } else {
      return value.toFixed(2);
    }
  }

  /**
   * Add necessary CSS styles for chart descriptions
   * Call this function once during initialization
   */
  function addDescriptionStyles() {
    // Check if styles are already added
    if (document.getElementById("chart-description-styles")) {
      return;
    }

    // Create style element
    const style = document.createElement("style");
    style.id = "chart-description-styles";

    // Updated CSS rules with figure and figcaption styles
    style.textContent = `

  `;

    // Add styles to document head
    document.head.appendChild(style);

    console.log("[Chart Accessibility] Added description styles");
  }

  /**
   * Announce message to screen readers.
   * Goes through the shared announcer (a live region present since page load),
   * resolved at call time, so the first message is spoken.
   * @param {string} message - Message to announce
   */
  function announceToScreenReader(message) {
    const sharedAnnouncer = window.accessibilityHelpers;
    if (sharedAnnouncer && typeof sharedAnnouncer.announce === "function") {
      sharedAnnouncer.announce(message);
      return;
    }

    // Fallback only where the shared announcer is missing
    ensureFallbackAnnouncer().textContent = message;
  }

  /**
   * Find or create the fallback live region (used only without the shared announcer).
   * @returns {HTMLElement} the fallback announcer element
   */
  function ensureFallbackAnnouncer() {
    let announcer = document.getElementById(config.ariaLiveRegionId);

    if (!announcer) {
      // Create screen reader announcer element
      announcer = document.createElement("div");
      announcer.id = config.ariaLiveRegionId;
      announcer.className = "sr-only";
      announcer.setAttribute("aria-live", "polite");
      announcer.setAttribute("aria-atomic", "true");
      document.body.appendChild(announcer);

      // Add necessary CSS if not already present
      if (!document.getElementById("sr-styles")) {
        const style = document.createElement("style");
        style.id = "sr-styles";
        style.textContent = `
          .sr-only {
            position: absolute;
            width: 1px;
            height: 1px;
            padding: 0;
            margin: -1px;
            overflow: hidden;
            clip: rect(0, 0, 0, 0);
            white-space: nowrap;
            border: 0;
          }
        `;
        document.head.appendChild(style);
      }
    }

    return announcer;
  }

  /**
   * Make the fallback region exist from load, and only where the shared
   * announcer is missing, so it is never created at the moment of a message.
   */
  function prepareFallbackAnnouncer() {
    if (!window.accessibilityHelpers) ensureFallbackAnnouncer();
  }

  if (document.readyState === "loading") {
    document.addEventListener("DOMContentLoaded", prepareFallbackAnnouncer);
  } else {
    prepareFallbackAnnouncer();
  }

  /**
   * Get SVG icon for CSV button
   * @returns {string} SVG icon HTML
   */
  function getCsvButtonIcon() {
    return `<svg xmlns="http://www.w3.org/2000/svg" width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true" focusable="false">
            <path d="M14 2H6a2 2 0 0 0-2 2v16a2 2 0 0 0 2 2h12a2 2 0 0 0 2-2V8z"></path>
            <polyline points="14 2 14 8 20 8"></polyline>
            <polyline points="8 16 12 12 16 16"></polyline>
            <line x1="12" y1="12" x2="12" y2="21"></line>
        </svg>`;
  }

  /**
   * Get SVG icon for table button
   * @returns {string} SVG icon HTML
   */
  function getTableButtonIcon() {
    return `<svg xmlns="http://www.w3.org/2000/svg" width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true" focusable="false">
            <rect x="3" y="3" width="18" height="18" rx="2" ry="2"></rect>
            <line x1="3" y1="9" x2="21" y2="9"></line>
            <line x1="3" y1="15" x2="21" y2="15"></line>
            <line x1="9" y1="3" x2="9" y2="21"></line>
            <line x1="15" y1="3" x2="15" y2="21"></line>
        </svg>`;
  }

  /**
   * Get SVG icon for description button
   * @returns {string} SVG icon HTML
   */
  function getDescriptionButtonIcon() {
    return `<svg xmlns="http://www.w3.org/2000/svg" width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true" focusable="false">
      <circle cx="12" cy="12" r="10"></circle>
      <line x1="12" y1="16" x2="12" y2="12"></line>
      <line x1="12" y1="8" x2="12.01" y2="8"></line>
    </svg>`;
  }

  /**
   * Initialize accessibility features for all charts
   * @param {HTMLElement} container - Container element (defaults to document)
   */
  function init(container = document) {
    if (!container) {
      console.warn("[Chart Accessibility] No container provided");
      return;
    }

    // Add description styles
    addDescriptionStyles();

    // Find all Chart.js containers
    const chartContainers = container.querySelectorAll(".chart-container");
    if (chartContainers.length === 0) {
      console.log("[Chart Accessibility] No chart containers found");
      return;
    }

    console.log(
      `[Chart Accessibility] Adding features to ${chartContainers.length} charts`
    );

    // Add features to each chart
    chartContainers.forEach((container, index) => {
      // Get chart ID from container or generate one
      const chartId = container.id || `chart-${index}`;

      // Initialize accessibility features for this container
      initAccessibilityFeatures(container, chartId);
    });
  }

  /**
   * Initialize accessibility features using Intersection Observer for performance
   * @param {HTMLElement} container - Container to observe (defaults to document)
   */
  function initWithLazyLoading(container = document) {
    if (!container) {
      console.warn("[Chart Accessibility] No container provided");
      return;
    }

    console.log("[Chart Accessibility] Initializing with lazy loading");

    // Find all Chart containers
    const chartContainers = container.querySelectorAll(".chart-container");
    if (chartContainers.length === 0) {
      console.log(
        "[Chart Accessibility] No chart containers found for lazy loading"
      );
      return;
    }

    console.log(
      `[Chart Accessibility] Found ${chartContainers.length} charts to observe`
    );

    // Create Intersection Observer
    const observer = new IntersectionObserver(
      (entries) => {
        entries.forEach((entry) => {
          if (entry.isIntersecting) {
            const container = entry.target;
            const chartId =
              container.id ||
              `chart-${Math.random().toString(36).substring(2, 10)}`;

            // Add accessibility features if not already initialized
            if (
              container.getAttribute("data-accessibility-initialized") !==
              "true"
            ) {
              console.log(
                `[Chart Accessibility] Initializing features for visible chart ${chartId}`
              );
              initAccessibilityFeatures(container, chartId);
            }

            // Stop observing this container once initialized
            observer.unobserve(container);
          }
        });
      },
      {
        threshold: 0.1, // Trigger when at least 10% of the element is visible
        rootMargin: "100px", // Add 100px margin to load slightly before visible
      }
    );

    // Start observing each container
    chartContainers.forEach((container) => {
      observer.observe(container);
    });
  }
  async function analyzeChartOptimized(chartInstance, chartData, chartType) {
    if (!config.enableAdvancedAnalysis) {
      // Fallback to synchronous basic analysis
      return analyzeChartForInsights(chartInstance, chartData, chartType);
    }

    const datasets = chartInstance.data.datasets;
    const labels = chartInstance.data.labels || [];

    // Check data size
    const dataSize = datasets.reduce(
      (sum, dataset) => sum + dataset.data.length,
      0
    );
    const complexity = window.ChartPerformance.estimateComplexity(
      datasets.length * labels.length,
      "statistics"
    );

    if (complexity.recommendedApproach === "synchronous") {
      // Small dataset, use synchronous analysis
      return analyzeChartForInsights(chartInstance, chartData, chartType);
    }

    // Use progressive analysis for large datasets
    try {
      const result = await window.ChartPerformance.progressiveAnalysis(
        datasets[0].data, // Analyze first dataset for now
        (data) => {
          // Full analysis function
          return {
            stats: window.ChartStatistics.calculateAdvancedStats(data),
            trend: window.ChartTrends.detectTrend(data),
          };
        },
        (data) => {
          // Quick analysis function
          return {
            basicStats: {
              min: Math.min(...data),
              max: Math.max(...data),
              average: data.reduce((sum, val) => sum + val, 0) / data.length,
            },
          };
        }
      );

      // Format results based on analysis type
      if (result.analysisType === "full" || result.analysisType === "sampled") {
        return {
          insights: [
            ...window.ChartStatistics.generateStatisticalInsights(result.stats),
            ...window.ChartTrends.generateTrendInsights(result.trend),
          ],
          primaryTakeaway: `Advanced analysis (${result.analysisType}) performed on the dataset.`,
          advancedAnalysis: true,
          statistics: result.stats,
        };
      } else {
        // Fallback to quick analysis
        return {
          insights: [
            `Data ranges from ${formatValue(
              result.basicStats.min
            )} to ${formatValue(result.basicStats.max)}.`,
            `Average value: ${formatValue(result.basicStats.average)}.`,
          ],
          primaryTakeaway: `Basic analysis performed due to dataset size.`,
          advancedAnalysis: false,
        };
      }
    } catch (error) {
      console.error(
        "[Chart Accessibility] Error in optimized analysis:",
        error
      );
      // Fallback to basic analysis
      return analyzeChartForInsights(chartInstance, chartData, chartType);
    }
  }
  // Public API
  return {
    init: init,
    initWithLazyLoading: initWithLazyLoading,
    initAccessibilityFeatures: initAccessibilityFeatures,
    announceToScreenReader: announceToScreenReader,
    generateShortDescription: generateShortDescription,
    generateDetailedDescription: generateDetailedDescription,
    createDescriptionContainer: createDescriptionContainer,
    createExportControls: createExportControls,
    handleCopyHtml: handleCopyHtml,
    handleCopyText: handleCopyText,
    handleCopyFormatted: handleCopyFormatted,
    handleDownloadHtml: handleDownloadHtml,
    handleDownloadText: handleDownloadText,
    handleDownloadMarkdown: handleDownloadMarkdown,
    analyzeChartOptimized,
    config, // Expose config for external modification
  };
})();

// Explicitly assign to window object for global access
window.ChartAccessibility = ChartAccessibility;

// Initialize when DOM is fully loaded
document.addEventListener("DOMContentLoaded", function () {
  console.log(
    "[Chart Accessibility] DOM content loaded, initializing accessibility features"
  );

  // Initialize for existing charts
  if (typeof window.ChartAccessibility !== "undefined") {
    console.log(
      "[Chart Accessibility] Found ChartAccessibility module, initializing"
    );

    // Use lazy loading initialization for better performance
    window.ChartAccessibility.initWithLazyLoading();

    // Also observe changes to handle dynamically added charts
    console.log(
      "[Chart Accessibility] Setting up mutation observer for dynamic charts"
    );
    const observer = new MutationObserver(function (mutations) {
      let newChartsFound = false;

      // Process mutations to find new charts
      mutations.forEach(function (mutation) {
        if (mutation.type === "childList") {
          mutation.addedNodes.forEach(function (node) {
            if (node.nodeType === 1) {
              // Element node
              // Check if this is a chart container or contains one
              if (
                node.classList &&
                node.classList.contains("chart-container") &&
                node.getAttribute("data-accessibility-initialized") !== "true"
              ) {
                console.log(
                  "[Chart Accessibility] Found new chart container node"
                );
                newChartsFound = true;
              } else {
                // Check for chart containers inside this node
                const containersWithoutFeatures = Array.from(
                  node.querySelectorAll
                    ? node.querySelectorAll(
                        ".chart-container:not([data-accessibility-initialized='true'])"
                      )
                    : []
                );
                if (containersWithoutFeatures.length > 0) {
                  console.log(
                    `[Chart Accessibility] Found ${containersWithoutFeatures.length} new chart containers inside node`
                  );
                  newChartsFound = true;
                }
              }
            }
          });
        }
      });

      // Only initialize if new charts without features were found
      if (newChartsFound) {
        console.log(
          "[Chart Accessibility] New charts detected, initializing accessibility features"
        );
        window.ChartAccessibility.initWithLazyLoading(document);
      }
    });

    observer.observe(document.body, {
      childList: true,
      subtree: true,
    });
  } else {
    console.warn(
      "[Chart Accessibility] ChartAccessibility not found. Make sure chart-accessibility.js is loaded."
    );
  }
});
