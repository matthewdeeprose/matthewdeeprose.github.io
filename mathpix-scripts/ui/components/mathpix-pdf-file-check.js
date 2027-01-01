/**
 * @fileoverview The "Check your file" screen (MS-5): the file facts, the More
 * options count, the failure message and the page-range error.
 *
 * Markup is in tools.html. Nothing here changes what is sent to MathPix, and
 * nothing here is a live region.
 */

const HEADING_ID = "mathpix-document-processing-results";
const HEADING_CHECK = "Check your file";
const HEADING_WORKING = "Document Processing";
const BUTTON_ID = "mathpix-pdf-process-btn";
const DETAILS_ID = "mathpix-more-options";
const RANGE_FIELD_ID = "pdf-page-numbers";
const RANGE_ERROR_ID = "pdf-page-numbers-error";
const TRY_AGAIN = "Try again";

const NOUNS = Object.freeze({
  "application/pdf": "PDF",
  "application/vnd.openxmlformats-officedocument.wordprocessingml.document": "Word document",
  "application/vnd.openxmlformats-officedocument.presentationml.presentation": "PowerPoint file",
});

/** The short word for a file, as a person would say it. */
export function fileNoun(file) {
  return NOUNS[file?.type] || "file";
}

const byId = (id) => document.getElementById(id);

function setText(element, text) {
  if (element && element.textContent !== text) element.textContent = text;
}

export function setCheckHeading(checking) {
  setText(byId(HEADING_ID), checking ? HEADING_CHECK : HEADING_WORKING);
}

export function showFileName(name) {
  setText(byId("upload-preview-filename"), name);
}

/** Replace the button's words and keep its icon. */
export function setReadButton(words) {
  const button = byId(BUTTON_ID);
  if (!button) return;
  Array.from(button.childNodes)
    .filter((node) => node.nodeType === Node.TEXT_NODE)
    .forEach((node) => node.remove());
  button.append(document.createTextNode(words));
}

/**
 * The Pages line. Never guesses: with no page count, or a range that cannot be
 * worked out, it says so.
 *
 * @param {Object} facts
 * @param {number|null} facts.total - Pages in the file, or null
 * @param {string} facts.range - "all", "first-10" or "custom"
 * @param {number|null} facts.chosen - Pages the range picks, or null
 * @param {string} facts.typed - The custom range as typed
 */
export function showPages({ total, range, chosen, typed }) {
  let words;
  if (total === null) words = "not known";
  else if (range === "all") words = `${total}, all of them`;
  else if (chosen === null) words = `not known. Check the page numbers in More options (the file has ${total})`;
  else if (chosen === total) words = `${total}, all of them`;
  else if (range === "first-10") words = `${chosen} of ${total}, the first 10`;
  else words = `${chosen} of ${total} (${typed})`;
  setText(byId("mathpix-check-pages"), words);
}

/** Has anything in this list moved from the value written in the page? */
const moved = (selector) =>
  [...document.querySelectorAll(selector)].some((input) =>
    input.type === "radio" || input.type === "checkbox"
      ? input.checked !== input.defaultChecked
      : input.value !== input.defaultValue,
  );

/**
 * How many option groups differ from the page's own answers.
 * @param {boolean} pageBreaksChanged - The handler knows the page-break default.
 */
export function countChangedGroups(pageBreaksChanged = false) {
  const custom = byId("pdf-delim-custom")?.checked;
  const groups = [
    moved('input[name="pdf-page-range"]'),
    moved('input[id^="pdf-format-"]:not(:disabled)'),
    moved('input[name="pdf-math-delimiters"]') ||
      (custom && moved('#pdf-custom-delimiters input[type="text"]')),
    moved('#pdf-equation-tags, #pdf-idiomatic-arrays, input[name="pdf-section-numbering"]'),
    pageBreaksChanged,
  ];
  return groups.filter(Boolean).length;
}

export function showChangedCount(count) {
  const tail = "(pages, extra formats, numbering)";
  setText(
    byId("mathpix-more-options-label"),
    count ? `More options, ${count} changed ${tail}` : `More options ${tail}`,
  );
}

/**
 * @param {{kind: string, title: string, detail: string}} failure
 * @returns {string} What to say aloud, once
 */
export function showFailure(failure) {
  setText(byId("mathpix-pdf-failure-title"), failure.title);
  setText(byId("mathpix-pdf-failure-detail"), failure.detail);
  const setUp = byId("mathpix-pdf-failure-setup");
  if (setUp) setUp.hidden = failure.kind !== "account";
  const panel = byId("mathpix-pdf-failure");
  if (panel) {
    panel.hidden = false;
    panel.dataset.kind = failure.kind;
  }
  setReadButton(TRY_AGAIN);
  const setUpWords = failure.kind === "account" ? " Add them in Set Up." : "";
  return `${failure.title} ${failure.detail}${setUpWords}`;
}

export function clearFailure(file) {
  const panel = byId("mathpix-pdf-failure");
  if (!panel || panel.hidden) return;
  panel.hidden = true;
  delete panel.dataset.kind;
  setReadButton(`Read this ${fileNoun(file)}`);
}

/** Open More options, say what is wrong beside the field, and go to it. */
export function showRangeError(message) {
  const details = byId(DETAILS_ID);
  const field = byId(RANGE_FIELD_ID);
  const error = byId(RANGE_ERROR_ID);
  if (!details || !field || !error) return false;
  details.open = true;
  const custom = byId("pdf-custom-range");
  if (custom) custom.style.display = "block";
  setText(error, message);
  error.hidden = false;
  field.setAttribute("aria-invalid", "true");
  field.setAttribute("aria-describedby", `${RANGE_ERROR_ID} pdf-page-numbers-hint pdf-range-help`);
  // Leave first, so a field already focused is read again with the message.
  field.blur();
  field.focus();
  return true;
}

export function clearRangeError() {
  const field = byId(RANGE_FIELD_ID);
  const error = byId(RANGE_ERROR_ID);
  if (!field || !error || error.hidden) return;
  error.hidden = true;
  setText(error, "");
  field.removeAttribute("aria-invalid");
  field.setAttribute("aria-describedby", "pdf-page-numbers-hint pdf-range-help");
}
