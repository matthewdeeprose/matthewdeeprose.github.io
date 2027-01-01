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
