/**
 * @fileoverview What the upload screen says when a PDF cannot be read (MS-5).
 *
 * describePdfFailure() is pure: it chooses the words from what the page knows.
 * "Nothing was charged" is written only where the page knows the file was not
 * accepted: MathPix answered without a reading number, or nothing was sent.
 * Once MathPix has given a reading number, or where the page cannot tell (no
 * answer at all, a server error), the words say what is known instead.
 *
 * The missing-account notice lives here too, so the three places that stop for
 * it say the same words. The words themselves are in tools.html.
 */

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

function logWarn(message, ...args) {
  if (shouldLog(LOG_LEVELS.WARN))
    console.warn(`[PDFFailure] ${message}`, ...args);
}

const NOT_CHARGED = "Nothing was charged. Your file and your choices are still here.";
const KEPT = "Your file and your choices are still here.";
const SENDS_AGAIN = "Trying again sends it again and may be charged again. " + KEPT;
const ACCOUNT_NOTICE_ID = "mathpix-account-notice";

const UPLOAD_PREFIX = "PDF processing failed: ";

/**
 * @param {Object} facts
 * @param {string} facts.message - The error's message
 * @param {string|null} facts.pdfId - MathPix's reading number, once the file was accepted
 * @returns {{kind: string, title: string, detail: string}}
 */
export function describePdfFailure({ message = "", pdfId = null } = {}) {
  return pdfId ? afterUpload(message) : duringUpload(message);
}

/** The file reached MathPix: never say that nothing was charged. */
function afterUpload(message) {
  if (/timed out after \d+ status checks/i.test(message)) {
    return {
      kind: "timeout",
      title: "MathPix had not finished reading your PDF, so this page stopped waiting.",
      detail: `Your PDF reached MathPix and may be charged. ${SENDS_AGAIN}`,
    };
  }

  const refused = /Processing failed: (.*)$/.exec(message);
  if (refused) {
    return {
      kind: "unreadable",
      title: "MathPix received your PDF but could not read it.",
      detail: `MathPix said: ${refused[1]}. It may have charged for it. ${SENDS_AGAIN}`,
    };
  }

  if (/Failed to retrieve any results/i.test(message)) {
    return {
      kind: "no-result",
      title: "MathPix read your PDF, but this page could not fetch the result.",
      detail: `Expect to be charged for it. ${SENDS_AGAIN}`,
    };
  }

  return {
    kind: "lost-contact",
    title: "Your PDF reached MathPix, but this page lost contact while it was being read.",
    detail: `MathPix may have read it and charged for it. ${SENDS_AGAIN}`,
  };
}

/** No reading number: the file was refused, never sent, or the page cannot tell. */
function duringUpload(message) {
  if (/credentials not configured/i.test(message)) {
    return { kind: "account", title: accountWords(), detail: NOT_CHARGED };
  }

  // The API client wraps everything that happens once it starts sending.
  if (!message.startsWith(UPLOAD_PREFIX)) {
    return {
      kind: "not-sent",
      title: "Your PDF was not sent to MathPix.",
      detail: `${message.replace(/\.?$/, ".")} ${NOT_CHARGED}`,
    };
  }

  const status = Number(/PDF upload failed: (\d{3})/.exec(message)?.[1]);
  if (status === 401 || status === 403) {
    return {
      kind: "account",
      title: "MathPix did not accept your account details, so your PDF was not read.",
      detail: NOT_CHARGED,
    };
  }
  if (status === 429) {
    return {
      kind: "busy",
      title: "MathPix turned the request away, so your PDF was not read.",
      detail: `Too many requests were sent, or your account has reached its limit. ${NOT_CHARGED}`,
    };
  }
  if (status >= 400 && status < 500) {
    return {
      kind: "refused",
      title: `MathPix refused the file (error ${status}), so your PDF was not read.`,
      detail: NOT_CHARGED,
    };
  }
  if (status >= 500) {
    return {
      kind: "server",
      title: `MathPix had a problem when your PDF was sent (error ${status}).`,
      detail: `We cannot tell whether it received the file. Check your MathPix account before you try again. ${KEPT}`,
    };
  }

  // fetch() rejects with no answer at all: Chrome, Firefox and Safari words.
  // The same happens if the file never left and if the connection dropped
  // after it arrived, so this does not say that nothing was charged.
  if (/failed to fetch|networkerror|load failed/i.test(message)) {
    return {
      kind: "unreachable",
      title: "MathPix could not be reached, so there is no result for your PDF.",
      detail: `Your file probably did not arrive, so a charge is unlikely. To be sure, check your MathPix account before you try again. ${KEPT}`,
    };
  }

  // MathPix answered without a reading number. An "error" field means it refused.
  if (/no processing ID received\. Available fields:.*\berror\b/i.test(message)) {
    return {
      kind: "refused",
      title: "MathPix did not accept the file, so your PDF was not read.",
      detail: NOT_CHARGED,
    };
  }

  return {
    kind: "unknown",
    title: "Something went wrong while your PDF was being sent to MathPix.",
    detail: `We cannot tell whether it arrived. Check your MathPix account before you try again. ${KEPT}`,
  };
}

/** MathPix's own ids for "I looked and found nothing". */
const NOTHING_FOUND_IDS = ["image_no_content", "strokes_no_content"];

/**
 * MS-14: MathPix can answer 200 with an error and nothing to show. A reply with
 * an error AND words, maths, chemistry or a table is still a result.
 *
 * @param {Object} reply - MathPix's reply as received
 * @returns {string|null} The error's id, or null when there is something to show
 */
export function emptyReplyError(reply) {
  if (!reply?.error && !reply?.error_info) return null;
  const words = [reply.text, reply.latex_styled, reply.html];
  if (Array.isArray(reply.data)) words.push(...reply.data.map((item) => item?.value));
  const hasContent = words.some((w) => typeof w === "string" && w.trim());
  return hasContent ? null : String(reply.error_info?.id || "unknown");
}

/**
 * MS-11: why a picture or a drawing could not be read. Same rules as the PDF
 * words above. The error's own message is shown only for the two file checks,
 * which are written for people.
 *
 * @param {Object} facts
 * @param {string} facts.message - The error's message, or its id when stage is "empty"
 * @param {"picture"|"drawing"} facts.noun
 * @param {"before"|"sending"|"empty"|"after"} facts.stage - "empty" for an answer
 *   with an error and nothing to show, "after" once there is a result
 * @returns {{kind: string, title: string, detail: string}}
 */
export function describeReadFailure({ message = "", noun = "picture", stage = "sending" } = {}) {
  const kept = `Your ${noun} is still here.`;
  const notCharged = `Nothing was charged. ${kept}`;
  const sendsAgain = `Trying again sends it again and may be charged again. ${kept}`;
  const check = `We cannot tell whether it arrived. Check your MathPix account before you try again. ${kept}`;

  // MathPix publishes nothing on charges for these, so no promise either way.
  if (stage === "empty") {
    if (NOTHING_FOUND_IDS.includes(message)) {
      const advice = noun === "drawing" ? "Try writing larger and more clearly." : "Try a clearer or closer picture.";
      return {
        kind: "nothing-found",
        title: `MathPix found no maths or words in your ${noun}.`,
        detail: `${advice} It may have been charged. ${kept}`,
      };
    }
    return {
      kind: "no-content",
      title: `MathPix could not read your ${noun}.`,
      detail: `It may have been charged. ${sendsAgain}`,
    };
  }

  if (stage === "after") {
    return {
      kind: "no-result",
      title: `MathPix read your ${noun}, but this page could not show the result.`,
      detail: `Expect to be charged for it. ${sendsAgain}`,
    };
  }

  // The API clients wrap everything that happens once they start sending.
  const sent = /^(?:Strokes p|P)rocessing failed: /.test(message);
  if (stage === "before" || !sent) {
    const reason = /^(Unsupported file type|File too large):/.test(message)
      ? `${message}.`
      : "Something went wrong on this page before it could be sent.";
    return {
      kind: "not-sent",
      title: `Your ${noun} was not sent to MathPix.`,
      detail: `${reason} ${notCharged}`,
    };
  }

  const status = Number(/API request failed: (\d{3})/.exec(message)?.[1]);
  if (status === 401 || status === 403) {
    return {
      kind: "account",
      title: `MathPix did not accept your account details, so your ${noun} was not read.`,
      detail: notCharged,
    };
  }
  if (status === 413) {
    return {
      kind: "too-large",
      title: `Your ${noun} is too large for MathPix, so it was not read.`,
      detail: `Try a smaller one. ${notCharged}`,
    };
  }
  if (status === 429) {
    return {
      kind: "busy",
      title: `MathPix turned the request away, so your ${noun} was not read.`,
      detail: `Too many requests were sent, or your account has reached its limit. ${notCharged}`,
    };
  }
  if (status >= 400 && status < 500) {
    return {
      kind: "refused",
      title: `MathPix refused your ${noun} (error ${status}), so it was not read.`,
      detail: notCharged,
    };
  }
  if (status >= 500) {
    return {
      kind: "server",
      title: `MathPix had a problem when your ${noun} was sent (error ${status}).`,
      detail: check,
    };
  }
  if (/failed to fetch|networkerror|load failed/i.test(message)) {
    return {
      kind: "unreachable",
      title: `MathPix could not be reached, so there is no result for your ${noun}.`,
      detail: `It probably did not arrive, so a charge is unlikely. To be sure, check your MathPix account before you try again. ${kept}`,
    };
  }
  if (/reply could not be read/.test(message)) {
    return {
      kind: "bad-reply",
      title: "MathPix sent back a reply this page could not read.",
      detail: `It may have charged for your ${noun}. ${sendsAgain}`,
    };
  }
  return {
    kind: "unknown",
    title: `Something went wrong while your ${noun} was being sent to MathPix.`,
    detail: check,
  };
}

const setWords = (id, words) => {
  const element = document.getElementById(id);
  if (element && element.textContent !== words) element.textContent = words;
};

/**
 * Fill one failure panel: "mathpix-pdf", "mathpix-image" or "mathpix-draw".
 * The panels are not live regions.
 * @returns {string} What to say aloud, once
 */
export function showFailurePanel(prefix, failure) {
  setWords(`${prefix}-failure-title`, failure.title);
  setWords(`${prefix}-failure-detail`, failure.detail);
  const setUp = document.getElementById(`${prefix}-failure-setup`);
  if (setUp) setUp.hidden = failure.kind !== "account";
  const panel = document.getElementById(`${prefix}-failure`);
  if (panel) {
    panel.hidden = false;
    panel.dataset.kind = failure.kind;
  }
  const setUpWords = failure.kind === "account" ? " Add them in Set Up." : "";
  return `${failure.title} ${failure.detail}${setUpWords}`;
}

const readTries = new Map();
const readRuns = new Map();
const SAY_DELAY_MS = 350;
const DIALOG_POLL_MS = 100;
const DIALOG_WAIT_LIMIT_MS = 2000;

/** A new run, a new file or a cleared drawing: the last message goes. */
export function clearReadFailure(prefix) {
  readRuns.set(prefix, (readRuns.get(prefix) || 0) + 1);
  const panel = document.getElementById(`${prefix}-failure`);
  if (!panel || panel.hidden) return;
  panel.hidden = true;
  delete panel.dataset.kind;
}

/** A read that worked ends the count of failed tries. */
export function resetReadTries(prefix) {
  readTries.delete(prefix);
}

/** The consent box is still closing after a quick failure, and would hide the words. */
function afterDialogsClose(then) {
  const started = Date.now();
  const wait = () => {
    if (document.querySelector("dialog[open]") && Date.now() - started < DIALOG_WAIT_LIMIT_MS) {
      setTimeout(wait, DIALOG_POLL_MS);
      return;
    }
    setTimeout(then, SAY_DELAY_MS);
  };
  wait();
}

/**
 * One message on the screen, one announcement, focus on the button to try again.
 * From the second failure in a row the words begin with the number of the try.
 *
 * @param {Object} facts
 * @param {string} facts.prefix - "mathpix-image" or "mathpix-draw"
 * @param {string} facts.message
 * @param {"picture"|"drawing"} facts.noun
 * @param {"before"|"sending"|"after"} facts.stage
 * @param {string} facts.key - What is being read; a new key starts the count again
 * @param {HTMLElement|null} facts.button - The button that tries again
 */
export function reportReadFailure({ prefix, message, noun, stage, key, button }) {
  const described = describeReadFailure({ message, noun, stage });
  const last = readTries.get(prefix);
  const count = last?.key === key ? last.count + 1 : 1;
  readTries.set(prefix, { key, count });
  const title = count > 1 ? `Try ${count} failed. ${described.title}` : described.title;
  const words = showFailurePanel(prefix, { ...described, title });

  const run = readRuns.get(prefix) || 0;
  afterDialogsClose(() => {
    if ((readRuns.get(prefix) || 0) !== run) return;
    // Only take focus if it was lost when the button or the box went.
    const focus = document.activeElement;
    if (button?.getClientRects().length && (!focus || focus === document.body || focus === button)) {
      button.focus();
    }
    const announcer = window.accessibilityHelpers;
    if (typeof announcer?.announce !== "function") {
      logWarn("Announcer not available for a failed read");
      return;
    }
    announcer.announce(words, "assertive");
  });
}

/** The notice's own words, so there is one copy of them. */
export function accountWords() {
  const words = document.getElementById(`${ACCOUNT_NOTICE_ID}-words`);
  return (words?.textContent || "").replace(/\s+/g, " ").trim();
}

/** Show the notice when there are no account details to read a file with. */
export function updateAccountNotice(apiClient) {
  const notice = document.getElementById(ACCOUNT_NOTICE_ID);
  if (!notice) return;
  const hidden = Boolean(apiClient?.appId && apiClient?.apiKey);
  if (notice.hidden !== hidden) notice.hidden = hidden;
}

/** A person tried to read a file without details: say it once, aloud. */
export function reportMissingAccount(apiClient) {
  updateAccountNotice(apiClient);
  const announcer = window.accessibilityHelpers;
  if (typeof announcer?.announce !== "function") {
    logWarn("Announcer not available for the account notice");
    return;
  }
  announcer.announce(`${accountWords()} Add them in Set Up.`, "assertive");
}
