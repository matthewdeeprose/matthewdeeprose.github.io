/**
 * Word forms - the fill-in path (WF-14e)
 *
 * A person picks a Word form, presses "Fill in this form", answers the form's own questions on the page, reviews them, and
 * saves a filled Word file. No model is called and nothing is sent anywhere: the form is read, mapped and written in this
 * browser, by code alone.
 *
 * This file turns the prototype page's own script (.claude/measurements/wf-12t-example-3-shapes/make-page.mjs, `buildPage` and
 * its SCRIPT) into product code. The fixed words live in tools.html (#word-forms-fill); the words that depend on the form
 * come from WordForms.FILL_WORDS (word-forms-fill-items.js). Only the questions and the review rows are made here, with DOM
 * calls and textContent, so no text from the form is ever read as markup.
 *
 *   WordFormsFillUI.open(hooks, file)   reads the file, renders its questions, focuses the section heading
 *   WordFormsFillUI.reset()             hides the section and forgets the answers (a new file, a check, a different form)
 *   WordFormsFillUI.plainWordsFor(err)  the plain sentence shown for any error: a coded refusal, or one with no code
 *
 * `hooks` comes from word-forms-ui.js, so this file speaks and reports through the page's own speak() and reportError(),
 * never through copies of them: { speak, reportError, clearError, focusSoon, setBusyControl, isBusyControl, baseName }.
 *
 * SPEECH: one line when the questions are ready (or when there is nothing to fill) and one when the file is saved, through
 * hooks.speak. A failure goes through hooks.reportError. Nothing else speaks: a heading that takes focus is read by itself.
 *
 * FOCUS: after the questions render, the section heading; Review your answers, the Check your answers heading (or, coming
 * back from a Change, that row's Change button); Change, that question's field or first radio; after a save, focus stays on
 * Save answers, which is never disabled (aria-disabled and a re-entry guard).
 *
 * MEMORY ONLY: the answers live in the page's own fields. Nothing is put in localStorage or sessionStorage, and nothing is
 * fetched.
 *
 * @version 1.0.0 (WF-14e)
 * @date 23 November 2026
 */

(function () {
  "use strict";

  // ============================================================================
  // LOGGING CONFIGURATION
  // ============================================================================

  const LOG_LEVELS = {
    ERROR: 0,
    WARN: 1,
    INFO: 2,
    DEBUG: 3,
  };

  const DEFAULT_LOG_LEVEL = LOG_LEVELS.WARN;
  const ENABLE_ALL_LOGGING = false;
  const DISABLE_ALL_LOGGING = false;

  function shouldLog(level) {
    if (DISABLE_ALL_LOGGING) return false;
    if (ENABLE_ALL_LOGGING) return true;
    return level <= DEFAULT_LOG_LEVEL;
  }

  function logError(message, ...args) {
    if (shouldLog(LOG_LEVELS.ERROR)) console.error(`[WordFormsFillUI] ${message}`, ...args);
  }

  function logWarn(message, ...args) {
    if (shouldLog(LOG_LEVELS.WARN)) console.warn(`[WordFormsFillUI] ${message}`, ...args);
  }

  function logInfo(message, ...args) {
    if (shouldLog(LOG_LEVELS.INFO)) console.log(`[WordFormsFillUI] ${message}`, ...args);
  }

  function logDebug(message, ...args) {
    if (shouldLog(LOG_LEVELS.DEBUG)) console.log(`[WordFormsFillUI] ${message}`, ...args);
  }

  // ============================================================================
  // CONSTANTS
  // ============================================================================

  /** Ruling 72: drawn tick boxes in mode B. The page and the writer must use the same mode. */
  const DRAWN_BOX_MODE = "B";
  const MAIN_PART = "word/document.xml";
  const FILLED_SUFFIX = "-filled";
  const DOCX_EXTENSION = ".docx";
  const DOCX_MIME = "application/vnd.openxmlformats-officedocument.wordprocessingml.document";
  const LONG_TEXT_ROWS = 5;
  const NOT_WELL_FORMED = "NOT_WELL_FORMED";

  const ELEMENT_IDS = Object.freeze({
    section: "word-forms-fill",
    heading: "word-forms-fill-heading",
    questionsView: "word-forms-fill-questions-view",
    instruction: "word-forms-fill-instruction",
    tickNote: "word-forms-fill-tick-note",
    left: "word-forms-fill-left",
    none: "word-forms-fill-none",
    questions: "word-forms-fill-questions",
    reviewActions: "word-forms-fill-review-actions",
    review: "word-forms-fill-review",
    reviewView: "word-forms-fill-review-view",
    reviewHeading: "word-forms-fill-review-heading",
    reviewNote: "word-forms-fill-review-note",
    reviewCount: "word-forms-fill-review-count",
    reviewList: "word-forms-fill-review-list",
    save: "word-forms-fill-save",
  });

  /** Ids made here are numbered by the question's place on the page, never taken from the form. */
  const ID_PREFIX = "word-forms-fill-q";

  /** The lines spoken (one per event). They carry counts and the saved file's name, never text from the form. */
  const SPOKEN = Object.freeze({
    ready: (n) => `${n} ${n === 1 ? "question" : "questions"} to answer.`,
    saved: (name) => `Your answers are saved in ${name}.`,
  });

  /** The not-answered count line, said only on a page with tick boxes (as on the prototype page). */
  const countWords = (n) => (n === 0 ? "" : n === 1 ? "1 question is not answered." : `${n} questions are not answered.`);

  /** The words of a review row's Change button: the visible word, then the hidden words that say which question. */
  const CHANGE_WORD = "Change";
  const changeHidden = (n) => ` answer to question ${n}`;

  /**
   * Plain words for every refusal code the fill path can meet: the writer's WRITE_REFUSAL (24), the fill items' FILL_REFUSAL
   * (BAD_INPUT, which the writer shares, and UNSUPPORTED_TYPE) and the place resolver's BAD_DRAWN_BOX_MODE. The reader and the
   * map builder throw plain-message errors with no code; they, and any code not named here, get GENERIC_WORDS. No sentence names
   * a code, carries a stack or quotes the form.
   */
  const WORDS = Object.freeze({
    tool: "Something went wrong inside this tool, so it could not do that. Your form was not changed.",
    notLoaded: "Part of this tool did not load, so it could not do that. Reload the page and try again. Your form was not changed.",
    legacy: "That file is an older Word file (.doc), or it is protected with a password, so this tool cannot fill it in. Open it in Word, remove any password, save it as a Word Document (.docx), and choose that file.",
    notDocx: "That file is not a Word document (.docx), so this tool cannot fill it in. Open it in Word, save it as a Word Document (.docx), and choose that file.",
    tooLarge: "That Word file is too large for this tool to open safely, so it cannot be filled in here. Fill it in in Word.",
    damaged: "That Word file is damaged, so this tool cannot fill it in. Open it in Word, save it again, and choose the saved file.",
    layout: "Part of this form is laid out in a way this tool cannot fill in safely, so nothing was saved. Your form was not changed. Fill it in in Word.",
    answers: "This tool could not match one of your answers to its place in the form, so nothing was saved. Your form was not changed, and your answers are still on this page.",
    spaces: "One of your answers is only spaces. Change it, or leave it empty, and save again.",
    character: "One of your answers holds a character a Word file cannot store. Change that answer and save again.",
    oneLine: "One of your answers has more than one line, and its place in the form holds only one. Put that answer on one line and save again.",
    date: "One of your dates is not a real date. Change it and save again.",
    unsupported: "This form has a kind of question this tool cannot show yet, so it cannot be filled in here. Fill it in in Word.",
  });

  const REFUSAL_WORDS = Object.freeze({
    BAD_INPUT: WORDS.tool,
    BAD_OPTION: WORDS.tool,
    BAD_DRAWN_BOX_MODE: WORDS.tool,
    DEPENDENCY_MISSING: WORDS.notLoaded,
    LEGACY_FILE: WORDS.legacy,
    NOT_A_ZIP: WORDS.notDocx,
    TOO_LARGE: WORDS.tooLarge,
    DAMAGED_ZIP: WORDS.damaged,
    NO_MAIN_PART: WORDS.damaged,
    NOT_WELL_FORMED: WORDS.damaged,
    COUNT_MISMATCH: WORDS.layout,
    XML_STRUCTURE: WORDS.layout,
    PLACE_IN_FALLBACK: WORDS.layout,
    NOT_COPYABLE: WORDS.layout,
    UNEXPECTED_SHAPE: WORDS.layout,
    OVERLAP: WORDS.layout,
    UNKNOWN_QUESTION: WORDS.answers,
    NOT_WRITABLE: WORDS.answers,
    ANSWERED_TWICE: WORDS.answers,
    VALUE_NOT_YES_NO: WORDS.answers,
    VALUE_NOT_A_CHOICE: WORDS.answers,
    VALUE_NOT_TEXT: WORDS.spaces,
    VALUE_BAD_CHARACTER: WORDS.character,
    VALUE_ONE_LINE: WORDS.oneLine,
    DATE_INVALID: WORDS.date,
    UNSUPPORTED_TYPE: WORDS.unsupported,
  });

  const GENERIC_WORDS = "Something went wrong, so this tool could not do that. Your form was not changed.";

  // ============================================================================
  // STATE
  // ============================================================================

  const state = {
    elements: null,
    hooks: null,
    /** Raised by every reset, so an open or a save that finishes after one does nothing. */
    token: 0,
    bytes: null,
    fileName: "",
    map: null,
    /** One record per question shown: { item, n, holder, kind } in page order. */
    records: [],
    tick: false,
    lastChanged: -1,
    saving: false,
    downloadUrl: null,
    bound: false,
  };

  // ============================================================================
  // HELPERS
  // ============================================================================

  function collectElements() {
    const found = {};
    for (const [key, id] of Object.entries(ELEMENT_IDS)) {
      const el = document.getElementById(id);
      if (!el) {
        logError(`element #${id} is missing`);
        return null;
      }
      found[key] = el;
    }
    return found;
  }

  /** The plain sentence for an error: its code's words, or the generic sentence for an error with no code (or an unknown one). */
  function plainWordsFor(error) {
    const code = error && typeof error.code === "string" ? error.code : "";
    if (code && Object.prototype.hasOwnProperty.call(REFUSAL_WORDS, code)) return REFUSAL_WORDS[code];
    return GENERIC_WORDS;
  }

  /** Logs the code only (never the message, which may name a part of the file), then shows the plain words. */
  function fail(error) {
    logWarn(`refused: ${error && error.code ? error.code : "no code"}`);
    logDebug("refusal detail", error);
    state.hooks.reportError(plainWordsFor(error));
  }

  function revokeDownload() {
    if (state.downloadUrl) {
      URL.revokeObjectURL(state.downloadUrl);
      state.downloadUrl = null;
    }
  }

  const make = (tag, props) => Object.assign(document.createElement(tag), props || {});

  /** A form control takes focus as it is: no tabindex is added, so it stays in the Tab order. */
  const focusControl = (control) => {
    if (control) control.focus();
  };

  // ============================================================================
  // READING THE FORM
  // ============================================================================

  /** The main part, parsed with the browser's own DOMParser. A part that is not well-formed is refused with the writer's code. */
  async function parseMain(bytes) {
    const zip = await window.JSZip.loadAsync(bytes);
    const part = zip.file(MAIN_PART);
    if (!part) throw Object.assign(new Error("no main part"), { code: "NO_MAIN_PART" });
    const dom = new DOMParser().parseFromString(await part.async("string"), "text/xml");
    if (!dom || !dom.documentElement || dom.getElementsByTagName("parsererror").length) throw Object.assign(new Error("not well-formed"), { code: NOT_WELL_FORMED });
    return dom;
  }

  /** Everything the page needs from the file: the map, the items, the left counts and the instruction. */
  async function readForm(bytes) {
    const W = window.WordForms;
    const ready = W && typeof W.buildFillMap === "function" && typeof W.resolvePlaces === "function" && typeof W.fillItems === "function" && typeof W.leftToFill === "function" && W.FILL_WORDS && window.JSZip;
    if (!ready) throw Object.assign(new Error("fill code missing"), { code: "DEPENDENCY_MISSING" });
    const built = await W.buildFillMap(bytes, { JSZip: window.JSZip });
    const map = built.questions;
    const dom = await parseMain(bytes);
    const places = W.resolvePlaces(dom, map, { drawnBoxMode: DRAWN_BOX_MODE });
    const items = W.fillItems(map, places, dom);
    const left = W.leftToFill(dom, map, places);
    // instructionFor checks every question's type, so an unsupported one refuses here, before anything is drawn.
    const instruction = items.length ? W.FILL_WORDS.instructionFor(items) : "";
    return { map, items, left, instruction };
  }

  // ============================================================================
  // DRAWING THE QUESTIONS (the prototype's markup shapes, made with DOM calls)
  // ============================================================================

  /** A choice question: a fieldset, its legend, one radio per choice and "Not answered" (checked to begin with). */
  function choiceBlock(item, n) {
    const words = window.WordForms.FILL_WORDS;
    const fieldset = make("fieldset");
    fieldset.append(make("legend", { textContent: words.labelWords(item, n) }));
    const choices = [...words.choicesFor(item), { value: "", label: words.NOT_ANSWERED }];
    choices.forEach((choice, k) => {
      const row = make("div", { className: "word-forms-fill-choice" });
      const id = `${ID_PREFIX}${n}-${k}`;
      const radio = make("input", { type: "radio", id, name: `${ID_PREFIX}${n}`, value: choice.value, checked: choice.value === "" });
      row.append(radio, make("label", { htmlFor: id, textContent: choice.label }));
      fieldset.append(row);
    });
    return fieldset;
  }

  /** A field holder: the label, then the control (and a hint tied by aria-describedby when the type has one). */
  function fieldBlock(item, n, control, hint) {
    const words = window.WordForms.FILL_WORDS;
    const holder = make("div", { className: "word-forms-fill-field" });
    control.id = `${ID_PREFIX}${n}-input`;
    control.name = `${ID_PREFIX}${n}`;
    holder.append(make("label", { htmlFor: control.id, textContent: words.labelWords(item, n) }));
    if (hint) {
      const hintEl = make("p", { className: "word-forms-fill-hint", id: `${ID_PREFIX}${n}-hint`, textContent: hint });
      control.setAttribute("aria-describedby", hintEl.id);
      holder.append(hintEl);
    }
    holder.append(control);
    return holder;
  }

  /** A drop-down list: "Not answered" first (empty value), then the map's own choices. */
  function selectControl(item) {
    const words = window.WordForms.FILL_WORDS;
    const select = make("select");
    [{ value: "", label: words.NOT_ANSWERED }, ...item.choices.map((c) => ({ value: c, label: c }))].forEach((c) => select.append(make("option", { value: c.value, textContent: c.label })));
    return select;
  }

  /** A typed question: a text field (with the type's keyboard) or, for long text, a textarea. */
  function typedControl(spec) {
    if (spec.field === "textarea") return make("textarea", { rows: LONG_TEXT_ROWS });
    const input = make("input", { type: "text" });
    if (spec.inputmode) input.setAttribute("inputmode", spec.inputmode);
    return input;
  }

  /** One question's block, and the kind its answer is read by. */
  function blockFor(item, n) {
    const field = window.WordForms.FILL_WORDS.fieldOf(item);
    if (field === "choice") return { holder: choiceBlock(item, n), kind: "choice" };
    if (field === "select") return { holder: fieldBlock(item, n, selectControl(item)), kind: "field" };
    if (field === "date") return { holder: fieldBlock(item, n, make("input", { type: "date" })), kind: "field" };
    return { holder: fieldBlock(item, n, typedControl(field), field.hint), kind: "field" };
  }

  /** Consecutive items of one group share one fieldset whose legend is the group's label (a split row, a repeat row, a nested grid). */
  function drawQuestions(items) {
    const box = state.elements.questions;
    box.replaceChildren();
    state.records = [];
    let group = null;
    items.forEach((item, i) => {
      const n = i + 1;
      const key = item.group ? item.group.key : null;
      if (!key) group = null;
      else if (!group || group.key !== key) {
        const fieldset = make("fieldset", { className: "word-forms-fill-group" });
        fieldset.append(make("legend", { textContent: item.group.legend }));
        box.append(fieldset);
        group = { key, fieldset };
      }
      const { holder, kind } = blockFor(item, n);
      (group ? group.fieldset : box).append(holder);
      state.records.push({ item, n, holder, kind });
    });
  }

  // ============================================================================
  // ANSWERS AND THE REVIEW
  // ============================================================================

  const fieldOf = (record) => record.holder.querySelector("input:not([type=radio]), select, textarea");
  const firstControl = (record) => (record.kind === "choice" ? record.holder.querySelector("input[type=radio]") : fieldOf(record));

  /** The value the writer is given: a typed answer less the spaces at its ends, a list or date value, a radio's value; "" is none. */
  function valueOf(record) {
    if (record.kind === "field") return fieldOf(record).value.trim();
    const radio = record.holder.querySelector("input[type=radio]:checked");
    return radio ? radio.value : "";
  }

  const answersNow = () => state.records.map((r) => ({ id: r.item.id, value: valueOf(r) })).filter((a) => a.value !== "");

  function buildReview() {
    const el = state.elements;
    const words = window.WordForms.FILL_WORDS;
    // Static text, rewritten when the review opens: focus moves to the review heading and this sits just after it.
    if (state.tick) {
      const unanswered = state.records.filter((r) => valueOf(r) === "").length;
      el.reviewCount.textContent = countWords(unanswered);
      el.reviewNote.hidden = unanswered === 0;
    } else {
      el.reviewCount.textContent = "";
      el.reviewNote.hidden = true;
    }
    el.reviewList.replaceChildren();
    state.records.forEach((record, index) => {
      const li = make("li");
      const line = make("span", { className: "word-forms-fill-review-words" });
      line.append(`${words.reviewWords(record.item, record.n)} `);
      line.append(make("strong", { textContent: words.answerLabel(record.item, valueOf(record)) }));
      const change = make("button", { type: "button" });
      change.dataset.change = String(index);
      change.append(CHANGE_WORD, make("span", { className: "visually-hidden", textContent: changeHidden(record.n) }));
      li.append(line, change);
      el.reviewList.append(li);
    });
  }

  function onReview() {
    const el = state.elements;
    buildReview();
    el.questionsView.hidden = true;
    el.reviewView.hidden = false;
    const back = state.lastChanged >= 0 ? el.reviewList.querySelector(`button[data-change="${state.lastChanged}"]`) : null;
    if (back) back.focus();
    else state.hooks.focusSoon(el.reviewHeading);
  }

  function onChangeClick(event) {
    const button = event.target.closest("button[data-change]");
    if (!button) return;
    const index = Number(button.dataset.change);
    const record = state.records[index];
    if (!record) return;
    const el = state.elements;
    state.lastChanged = index;
    el.reviewView.hidden = true;
    el.questionsView.hidden = false;
    focusControl(firstControl(record));
  }

  // ============================================================================
  // SAVING
  // ============================================================================

  /**
   * The filled file is offered as a download named from the original. The temporary link is never put in the page (WF-6b's
   * pattern), and the object URL is revoked when it is replaced or the section is reset.
   */
  async function onSave() {
    const el = state.elements;
    const hooks = state.hooks;
    if (state.saving || hooks.isBusyControl(el.save)) return;
    state.saving = true;
    hooks.setBusyControl(el.save, true);
    hooks.clearError();
    const token = state.token;
    let filled = null;
    let failure = null;
    try {
      filled = await window.WordForms.writeAnswers(state.bytes, state.map, answersNow(), { drawnBoxMode: DRAWN_BOX_MODE });
    } catch (error) {
      failure = error || {};
    }
    if (token !== state.token) return; // reset while it ran
    state.saving = false;
    hooks.setBusyControl(el.save, false);
    if (failure) {
      fail(failure);
      return;
    }
    revokeDownload();
    state.downloadUrl = URL.createObjectURL(new Blob([filled], { type: DOCX_MIME }));
    const name = `${hooks.baseName(state.fileName)}${FILLED_SUFFIX}${DOCX_EXTENSION}`;
    const link = document.createElement("a");
    link.href = state.downloadUrl;
    link.download = name;
    link.click();
    logInfo(`saved ${answersNow().length} answers`);
    hooks.speak(SPOKEN.saved(name));
  }

  // ============================================================================
  // OPEN AND RESET
  // ============================================================================

  function bindOnce() {
    if (state.bound) return;
    const el = state.elements;
    el.review.addEventListener("click", onReview);
    el.reviewList.addEventListener("click", onChangeClick);
    el.save.addEventListener("click", onSave);
    state.bound = true;
  }

  function ensureElements() {
    if (!state.elements) state.elements = collectElements();
    return !!state.elements;
  }

  /** Hides the section and forgets everything about the last form. Safe to call at any time, and before any open. */
  function reset() {
    state.token += 1;
    state.saving = false;
    state.bytes = null;
    state.fileName = "";
    state.map = null;
    state.records = [];
    state.tick = false;
    state.lastChanged = -1;
    revokeDownload();
    if (!ensureElements()) return;
    const el = state.elements;
    el.section.hidden = true;
    el.questionsView.hidden = false;
    el.reviewView.hidden = true;
    el.instruction.textContent = "";
    el.instruction.hidden = false;
    el.tickNote.hidden = true;
    el.left.textContent = "";
    el.left.hidden = true;
    el.none.hidden = true;
    el.questions.replaceChildren();
    el.questions.hidden = false;
    el.reviewActions.hidden = false;
    el.reviewList.replaceChildren();
    el.reviewCount.textContent = "";
    el.reviewNote.hidden = true;
    if (state.hooks) state.hooks.setBusyControl(el.save, false);
  }

  /**
   * Reads the file and shows its questions. Returns true when the section is shown, false when it refused (the plain words
   * are already on screen). `file` is { bytes, name }.
   */
  async function open(hooks, file) {
    state.hooks = hooks;
    reset();
    if (!state.elements) {
      hooks.reportError(WORDS.notLoaded);
      return false;
    }
    bindOnce();
    const token = state.token;
    let form;
    try {
      form = await readForm(file.bytes);
    } catch (error) {
      if (token !== state.token) return false;
      fail(error);
      return false;
    }
    if (token !== state.token) return false;

    const el = state.elements;
    const words = window.WordForms.FILL_WORDS;
    state.bytes = file.bytes;
    state.fileName = file.name;
    state.map = form.map;
    state.tick = form.items.some((item) => item.tick);
    const leftText = words.leftSentence(form.left);
    el.left.textContent = leftText;
    el.left.hidden = leftText === "";

    if (form.items.length === 0) {
      // Nothing to fill: one plain sentence (and what is left for Word), no empty form and no Review button.
      el.instruction.hidden = true;
      el.questions.hidden = true;
      el.reviewActions.hidden = true;
      el.none.hidden = false;
      el.section.hidden = false;
      hooks.focusSoon(el.heading);
      hooks.speak(el.none.textContent.trim());
      return true;
    }

    el.instruction.textContent = form.instruction;
    el.tickNote.hidden = !state.tick;
    drawQuestions(form.items);
    el.section.hidden = false;
    hooks.focusSoon(el.heading);
    hooks.speak(SPOKEN.ready(form.items.length));
    logInfo(`showing ${form.items.length} questions`);
    return true;
  }

  // ============================================================================
  // PUBLISH
  // ============================================================================

  window.WordFormsFillUI = Object.freeze({ open, reset, plainWordsFor, REFUSAL_WORDS, GENERIC_WORDS });
})();
