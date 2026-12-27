/**
 * Universal Modal System - Complete Edition with Backward Compatibility
 * Drop-in replacement for broken modal system
 *
 * Maintains full API compatibility with existing code while using
 * the new robust implementation under the hood.
 *
 * @version 2.1.0 - Added backward compatibility layer
 */

const UniversalModal = (function () {
  "use strict";

  // Logging configuration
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
    if (shouldLog(LOG_LEVELS.ERROR))
      console.error(`[UniversalModal ERROR]: ${message}`, ...args);
  }

  function logWarn(message, ...args) {
    if (shouldLog(LOG_LEVELS.WARN))
      console.warn(`[UniversalModal WARN]: ${message}`, ...args);
  }

  function logInfo(message, ...args) {
    if (shouldLog(LOG_LEVELS.INFO))
      console.log(`[UniversalModal INFO]: ${message}`, ...args);
  }

  function logDebug(message, ...args) {
    if (shouldLog(LOG_LEVELS.DEBUG))
      console.log(`[UniversalModal DEBUG]: ${message}`, ...args);
  }

  /**
   * Why can this element NOT take focus? Returns null when it can.
   *
   * THE ONE PLACE THAT ANSWERS THIS QUESTION, and it exists because there were
   * two places and they had come apart. Added 10 September 2026.
   *
   * `resolveReturnFocusTarget` — the path a modal reaches when it DECLARES
   * returnFocusTo — has refused a disconnected, disabled or layout-box-less
   * target since 20 August 2026, each clause with its own measured provenance.
   * `finishClose`'s `openerUsable` — the path every modal that never opted in
   * is on — checked only the first of the three. So the guarded path was the
   * one a caller had to ask for, and the unguarded one was the default.
   *
   * WHAT THAT COST, measured 10 September 2026 on the Chat clear journey
   * (.claude/a11y/sr/modal-focus-landing-drive.mjs, row 30, no-preference arm):
   * #chat-clear is disabled at +567ms and finishClose runs at +782ms, so the
   * opener passed every clause openerUsable had, tier 1 fired, .focus() was a
   * SILENT NO-OP, and — because tiers 2 and 3 sit in the else — nothing else
   * ran. Focus stayed where removeChild left it, on <body>. The recorded case
   * "opener disabled at close time → main#main" in
   * docs/universal-modal-focus-return-plan.md was measured on a DECLARED
   * target, so it was never evidence about this path.
   *
   * A PURE FUNCTION OF ITS ARGUMENT, at module scope and reading no `this` —
   * both callers are methods, and a prototype method would break any drive that
   * calls them against a plain-object receiver.
   *
   * The reason string is returned rather than logged here so each caller can
   * say what it was doing when it refused; a shared predicate that also owned
   * the wording would make the two log lines indistinguishable.
   *
   * @param {Element|null} el
   * @returns {string|null} null when the element can take focus, else why not.
   */
  function whyCannotTakeFocus(el) {
    if (!el || typeof el.focus !== "function") {
      return "not a focusable object";
    }
    if (!el.isConnected) {
      return "not connected to the document";
    }
    if (el.disabled) {
      return "disabled";
    }
    // INVISIBLE TO EVERY OTHER CHECK. `hidden`, `display: none`, or ANY hidden
    // ancestor leaves the element connected and not disabled, so it passes the
    // clauses above and then .focus() is a silent no-op that drops focus to
    // <body>. Same reachability test .claude/a11y/sr/modal-focus-baseline.mjs
    // uses on its triggers, for the same reason.
    if (el.getClientRects().length === 0) {
      return "no layout box (hidden, display:none, or a hidden ancestor)";
    }
    return null;
  }

  // ==========================================================================
  // THE DIALOGUE BODY'S ACCESSIBLE DESCRIPTION (parcel UM-1, 18 September 2026)
  // ==========================================================================
  //
  // THE DEFECT, heard at a real NVDA sitting on 18 September 2026 and measured
  // two-sided. A person reaching the spend-approval dialogue by keyboard hears,
  // in full:
  //   "Confirm dialog" / "heading level 1 Confirm" / "Close modal dialog button"
  //   / "Cancel button" / "OK button"
  // The sentence carrying the sum — "This request will cost approximately
  // $3.00. This is a high cost. Continue?" — is NEVER SPOKEN. It is present in
  // the accessibility tree as StaticText; it is simply not associated with the
  // dialogue, so nothing signals that it is there, and the natural Tab walk
  // goes straight to the three buttons.
  //
  // MEASURED TWO WAYS, so this is a fact about the dialogue and not about the
  // instrument (.claude/a11y/sr/cl-1-currency-listen/dialog-description-result.json):
  //   the shipped dialogue                 aria-describedby none, description NONE
  //   the same dialogue pointed at its body  attribute present, description the
  //                                          full sentence
  //
  // THE CAUSE. createBody built `div.universal-modal-body` with NO id, so
  // nothing could point at it. The heading has had a derived id since this file
  // was written; the body did not. The body's id therefore follows the heading's
  // existing convention exactly — `${modalId}-heading` alongside
  // `${modalId}-status` and `${modalId}-input` — rather than inventing a second.
  //
  // WHY AN ALLOW-LIST AND NOT A DENY-LIST, and it is the whole of the judgement
  // in this parcel. An accessible description is FLATTENED to a single string.
  // That is right for a one-sentence confirm and wrong for a rich body: a body
  // carrying headings, lists or controls would produce one long flat utterance,
  // and the controls inside it would be announced as text. So the association
  // is made only where every descendant element is a plain-text element, and
  // ANY tag not on the list refuses — a body is described by being provably
  // simple, never by failing to look complicated. A deny-list would silently
  // describe the next element nobody thought of.
  //
  // WHAT THAT BOUNDARY REACHES AND REFUSES, read off the tree rather than
  // predicted. REACHED: `confirm()` and `alert()` with a plain string (the
  // spend-approval dialogue is one of these — `body.textContent = content`,
  // zero element children), and `showAlert`, whose content is a `<div><p>`
  // wrapper. REFUSED: `prompt()`, because createBody appends an `<input>` to
  // its body; `showConfirm` — and therefore `window.safeConfirm` — because its
  // content carries two `<button>` elements; and any `custom()` or `new Modal()`
  // body carrying markup beyond plain text. Those want a separate host for
  // their message and that is a decision, not a judgement to make here.
  //
  // TWO MECHANISMS AGREE ON THE PROMPT CASE, deliberately: `templateConfig
  // .hasInput` would identify it, and the allow-list catches the `<input>` it
  // appends. The allow-list alone is relied on, because it is the one that also
  // catches a control a caller put in its own content.
  //
  // A CALLER-SUPPLIED VALUE IS NEVER OVERWRITTEN. Only an attribute this code
  // could itself have written — one whose value IS the derived id — is ever
  // re-decided. No caller in the tree sets one today (swept 18 September 2026,
  // zero hits on a UniversalModal dialogue), so the guard is defensive rather
  // than load-bearing, and it is here so that solving this per-caller stays
  // possible.

  /**
   * Tags a described body may contain. Plain text and inline emphasis only.
   *
   * FAIL-CLOSED BY CONSTRUCTION: an element whose tag is absent refuses the
   * whole body. `DIV` is present because `showAlert` wraps its paragraph in one;
   * that is safe precisely because the test runs over EVERY descendant, so a DIV
   * containing a button is still refused on the button.
   */
  const DESCRIBABLE_BODY_TAGS = new Set([
    "P",
    "SPAN",
    "DIV",
    "BR",
    "STRONG",
    "B",
    "EM",
    "I",
    "U",
    "S",
    "SMALL",
    "CODE",
    "ABBR",
    "SUP",
    "SUB",
    "WBR",
  ]);

  /**
   * Why must this body NOT become the dialogue's accessible description?
   * Returns null when it may.
   *
   * The reason string is returned rather than logged so the caller can say what
   * it was doing when it refused, matching `whyCannotTakeFocus` above.
   *
   * @param {Element|null} body
   * @returns {string|null} null when the body is describable, else why not.
   */
  function whyBodyIsNotDescribable(body) {
    if (!body) return "there is no body element";

    // AN EMPTY DESCRIPTION IS NOISE, not a neutral default: it makes the
    // dialogue claim a description it does not have.
    if ((body.textContent || "").trim().length === 0) {
      return "the body carries no text";
    }

    const descendants = body.querySelectorAll("*");
    for (const element of descendants) {
      if (!DESCRIBABLE_BODY_TAGS.has(element.tagName)) {
        return `the body contains <${String(
          element.tagName,
        ).toLowerCase()}>, which a flattened description would read as text`;
      }
    }

    return null;
  }

  /**
   * Point a dialogue at its own body, where the body is simple enough to be
   * read as one flat sentence.
   *
   * Idempotent, and safe to call again after the body's children have been
   * replaced — which is why `setContent` calls it. The element is never
   * replaced by any path in this file, so the derived id survives; what can
   * change is whether the NEW children are still describable, and that is
   * re-decided here rather than assumed.
   *
   * At module scope and reading no `this`, for the reason `whyCannotTakeFocus`
   * is: one caller is a class method and the other a prototype method.
   *
   * @param {Element|null} modal the dialog element
   * @param {Element|null} body its `.universal-modal-body`
   * @returns {void}
   */
  function applyBodyDescription(modal, body) {
    if (!modal || !body || !modal.id) return;

    const derivedId = `${modal.id}-body`;
    const existing = modal.getAttribute("aria-describedby");

    // A value THIS CODE WROTE is re-decided; anything else belongs to a caller.
    // Both derived ids count as ours (parcel SC-2): once `applyMessageDescription`
    // below can leave `${modal.id}-message` here, a test against the body id
    // alone would read the message pointer as a caller's and refuse to
    // re-decide — so a rebuild that removed the message would leave the
    // dialogue pointing at an element that no longer exists.
    if (existing && !isOwnDerivedDescription(modal, existing)) {
      logDebug(
        `aria-describedby is already "${existing}" on ${modal.id}; a caller owns it, leaving it alone`,
      );
      return;
    }

    // Set unconditionally, so the body is addressable whether or not it is
    // described. The ATTRIBUTE is what carries the meaning, and only it is
    // gated below.
    body.id = derivedId;

    const refusal = whyBodyIsNotDescribable(body);
    if (refusal) {
      if (existing) modal.removeAttribute("aria-describedby");
      logDebug(`${modal.id} has no accessible description: ${refusal}`);
      return;
    }

    modal.setAttribute("aria-describedby", derivedId);
    logDebug(`${modal.id} described by its own body, ${derivedId}`);
  }

  // ==========================================================================
  // THE CONFIRMATION MESSAGE'S ACCESSIBLE DESCRIPTION (parcel SC-2,
  // 18 September 2026)
  // ==========================================================================
  //
  // THE DEFECT, counted at SC-1 and unreached by UM-1. 23 call sites across 17
  // files open a `window.safeConfirm` dialogue whose sentence is on screen and
  // never announced — "Delete this saved session? This cannot be undone." is
  // read by nobody, because the dialogue announces its name, its role and its
  // two buttons and nothing else. It is the defect UM-1 closed, on the
  // dialogues UM-1's boundary correctly refused.
  //
  // WHY UM-1 REFUSED THEM, and why that judgement stands. An accessible
  // description is FLATTENED to one string, and `showConfirm` builds a body
  // carrying two BUTTON elements — so describing the BODY would announce
  // "Delete this saved session? This cannot be undone. Yes No" as prose and
  // read the controls as text. The allow-list refuses on the BUTTON, correctly.
  //
  // THE TARGET ALREADY EXISTED. `showConfirm` has always built exactly one
  // `<p>` carrying the whole message and nothing else — measured on the live
  // dialogue at SC-1, with the control count inside it as the canary. So the
  // description points at THE PARAGRAPH, one level below the body, and nothing
  // is flattened. Same shape as UM-1, one level down.
  //
  // THE PARAGRAPH IS MARKED, NOT FOUND BY CLASS. `showConfirm` stamps
  // `data-modal-message` on it. A class such as `.universal-confirm-content > p`
  // would be a styling hook doing structural duty, and it would silently
  // acquire meaning the day someone restyles the dialogue; the attribute is a
  // declared contract that says what it is for. It is also fail-closed: a body
  // with no marked message is simply not reached by this function.
  //
  // THE MARKED MESSAGE IS STILL TESTED, never trusted for being marked. It goes
  // through the SAME `whyBodyIsNotDescribable` allow-list, so a message that
  // ever carried a control would refuse exactly as a rich body does. Today it
  // cannot: `showConfirm` passes the message through `escapeHtml`, so the
  // paragraph holds text and never an element — which is what makes the
  // paragraph safe to describe where its parent is not.
  //
  // WHAT THIS DELIBERATELY DOES NOT DO. It does not name the exits. Matthew's
  // decision of 18 September 2026: the description carries the MESSAGE ALONE,
  // because a person tabbing the dialogue meets `Yes` and `No` as buttons a
  // moment later and an utterance that recites them first is longer for no
  // gain. Nothing about the wording, the heading, the buttons, the focus
  // behaviour or any dismissal value is touched here.

  /** The attribute marking the one element that carries a dialogue's message. */
  const MESSAGE_MARKER_ATTRIBUTE = "data-modal-message";

  /**
   * Is this `aria-describedby` value one THIS code wrote?
   *
   * Only such a value is ever re-decided; anything else is a caller's and is
   * left alone. Two ids qualify — the body's and the message's — and the test
   * must know about both, or a rebuild leaves whichever one it does not
   * recognise standing over an element that has gone.
   *
   * @param {Element} modal the dialog element
   * @param {string|null} value the current attribute value
   * @returns {boolean}
   */
  function isOwnDerivedDescription(modal, value) {
    if (!modal || !modal.id || !value) return false;
    return value === `${modal.id}-body` || value === `${modal.id}-message`;
  }

  /**
   * Point a dialogue at the ONE element carrying its message, where the body
   * itself is too rich to be described.
   *
   * Called immediately after `applyBodyDescription` on both of that function's
   * paths, so the message pointer wins where a message is marked and the body
   * decision stands where one is not. Idempotent, and re-decided rather than
   * re-asserted after a rebuild: `setContent` replaces the body's CHILDREN, so
   * unlike the body element the marked paragraph does NOT survive one, and a
   * pointer left standing would address an element that no longer exists.
   *
   * At module scope and reading no `this`, for the same reason its two
   * neighbours are.
   *
   * @param {Element|null} modal the dialog element
   * @param {Element|null} body its `.universal-modal-body`
   * @returns {void}
   */
  function applyMessageDescription(modal, body) {
    if (!modal || !body || !modal.id) return;

    const derivedId = `${modal.id}-message`;
    const existing = modal.getAttribute("aria-describedby");
    const message = body.querySelector(`[${MESSAGE_MARKER_ATTRIBUTE}]`);

    if (existing && !isOwnDerivedDescription(modal, existing)) {
      logDebug(
        `aria-describedby is already "${existing}" on ${modal.id}; a caller owns it, leaving the message alone`,
      );
      return;
    }

    if (!message) {
      // No marked message in these children. Anything this code wrote pointing
      // at one is now stale and must go; the body decision made a moment ago
      // stands.
      if (existing === derivedId) {
        modal.removeAttribute("aria-describedby");
        logDebug(
          `${modal.id} no longer carries a marked message, so its message description was withdrawn`,
        );
      }
      return;
    }

    // Set unconditionally, so the paragraph is addressable whether or not it is
    // described — the same arrangement as the body, and what lets an absence row
    // prove the code RAN and declined rather than never ran.
    message.id = derivedId;

    const refusal = whyBodyIsNotDescribable(message);
    if (refusal) {
      if (existing === derivedId) modal.removeAttribute("aria-describedby");
      logDebug(
        `${modal.id} is not described by its message: ${refusal}`,
      );
      return;
    }

    modal.setAttribute("aria-describedby", derivedId);
    logDebug(`${modal.id} described by its own message, ${derivedId}`);
  }

  // ====== NEW ROBUST MODAL MANAGER (from working system) ======
  class ModalManager {
    constructor() {
      this.activeModals = new Map();
      this.modalCounter = 0;
      this.originalFocus = null;
      this.isInitialised = false;
      this.hasActiveModal = false;
      this.activeModalElement = null;

      // Background scroll prevention properties
      this.originalHtmlOverflowY = null;
      this.originalScrollPosition = null;
      this.isScrollPrevented = false;

      // Status positioning properties
      this.statusPositionHandlers = new Map();

      // Background-close handlers, keyed by modalId. Separate from
      // activeModals so that entry's shape is untouched, and modelled on
      // statusPositionHandlers above: populated at registration, drained at
      // close. Only modals with background close enabled ever appear here.
      this.backgroundCloseHandlers = new Map();

      // The elements each modal's own sweep made inert, keyed by modalId.
      // Live element references, never ids — several swept elements (the
      // toggletip live region among them) have no id. Modelled on the two Maps
      // above: populated at open, drained at close. An entry is always written,
      // even when the sweep added nothing, because its presence is what records
      // that this modal is still open.
      this.modalInertElements = new Map();
      this.resizeObserver = null;
      this.intersectionObserver = null;
    }

    initialise() {
      if (this.isInitialised) return;
      this.setupGlobalEventListeners();
      this.setupObservers();
      this.isInitialised = true;
      logInfo("Modal system initialised with enhanced status positioning");
    }

    setupObservers() {
      if (window.ResizeObserver) {
        this.resizeObserver = new ResizeObserver((entries) => {
          if (this.hasActiveModal) {
            this.updateAllStatusPositions();
          }
        });
      }
    }

    setupGlobalEventListeners() {
      document.addEventListener("keydown", (e) => {
        if (e.key === "Escape" && this.hasActiveModal) {
          e.preventDefault();
          const latestModal = Array.from(this.activeModals.values()).pop();
          if (
            latestModal &&
            latestModal.options.allowBackgroundClose !== false
          ) {
            this.close(latestModal.id, "escape");
          }
        }
      });
    }

    preventBackgroundScroll() {
      if (this.isScrollPrevented) return;

      logDebug("Preventing background scroll");

      // Lock the page at the root, not the body. The old "fixed body" lock
      // (body position: fixed, top: -scrollY, overflow: hidden) left the
      // bottom of the viewport blank whenever the page had been scrolled:
      // main.css gives body height: 100vh, and because <html> has its own
      // overflow-y the body's overflow: hidden clipped the body box instead of
      // reaching the viewport, so everything below that shifted box vanished
      // behind the backdrop (measured 29 October 2026, headless: a 600px band
      // at scrollY 600). Hiding overflow on <html> stops wheel, keyboard and
      // scrollbar scrolling without moving the page, and scrollbar-gutter:
      // stable in main.css keeps the gutter so nothing shifts sideways.
      // Old iOS Safari (before 16) ignored this for touch; the background is
      // inert while a modal is open in any case.
      const root = document.documentElement;
      this.originalScrollPosition = window.scrollY;
      this.originalHtmlOverflowY = root.style.overflowY;
      root.style.overflowY = "hidden";

      this.isScrollPrevented = true;
      logDebug(
        `Scroll prevented at position: ${this.originalScrollPosition}px`,
      );
    }

    restoreBackgroundScroll() {
      if (!this.isScrollPrevented) return;

      logDebug("Restoring background scroll");

      document.documentElement.style.overflowY = this.originalHtmlOverflowY || "";

      // The root lock stops the person scrolling but not code: a scrollIntoView
      // or scrollTo can still move the page while a modal is open. Put the page
      // back only if that happened, instantly so the global
      // html { scroll-behavior: smooth } rule does not animate the jump.
      const scrollPosition = this.originalScrollPosition;
      if (scrollPosition !== null && window.scrollY !== scrollPosition) {
        logWarn(
          `Page scrolled from ${scrollPosition}px to ${window.scrollY}px while a modal was open; restoring`,
        );
        window.scrollTo({ top: scrollPosition, left: 0, behavior: "instant" });
      }

      this.originalHtmlOverflowY = null;
      this.originalScrollPosition = null;
      this.isScrollPrevented = false;

      logDebug("Background scroll restored");
    }

    isScrollableViewport(modal) {
      if (!modal) return false;

      const container = modal.querySelector(".universal-modal-container");
      if (!container) return false;

      const hasVerticalScroll = container.scrollHeight > container.clientHeight;
      const containerStyle = window.getComputedStyle(container);
      const isScrollable =
        containerStyle.overflowY === "auto" ||
        containerStyle.overflowY === "scroll";

      return hasVerticalScroll && isScrollable;
    }

    calculateStatusPosition(modal, statusElement) {
      if (!modal || !statusElement) return null;

      const container = modal.querySelector(".universal-modal-container");
      if (!container) return null;

      const containerRect = container.getBoundingClientRect();
      const statusHeight = statusElement.offsetHeight || 48;

      return {
        left: containerRect.left,
        right: window.innerWidth - containerRect.right,
        bottom: window.innerHeight - containerRect.bottom,
        width: containerRect.width,
      };
    }

    updateStatusPosition(modalId) {
      const statusElement = document.getElementById(`${modalId}-status`);
      if (!statusElement) return;

      const modal = statusElement.closest(".universal-modal");
      if (!modal) return;

      const isScrollable = this.isScrollableViewport(modal);

      if (isScrollable) {
        statusElement.classList.remove("normal-viewport");
        statusElement.classList.add("scrollable-viewport");

        const position = this.calculateStatusPosition(modal, statusElement);
        if (position) {
          statusElement.style.position = "fixed";
          statusElement.style.left = `${position.left}px`;
          statusElement.style.right = `${position.right}px`;
          statusElement.style.bottom = `${position.bottom}px`;
          statusElement.style.width = `${position.width}px`;
          statusElement.style.maxWidth = "none";
          statusElement.style.margin = "0";

          logDebug(
            `Status position updated for scrollable viewport: ${modalId}`,
            position,
          );
        }
      } else {
        statusElement.classList.remove("scrollable-viewport");
        statusElement.classList.add("normal-viewport");
        statusElement.style.position = "";
        statusElement.style.left = "";
        statusElement.style.right = "";
        statusElement.style.bottom = "";
        statusElement.style.width = "";
        statusElement.style.maxWidth = "";
        statusElement.style.margin = "";

        logDebug(`Status position reset for normal viewport: ${modalId}`);
      }
    }

    updateAllStatusPositions() {
      this.activeModals.forEach((modalData, modalId) => {
        this.updateStatusPosition(modalId);
      });
    }

    setupStatusPositionHandlers(modal, modalId) {
      if (!modal) return;

      const container = modal.querySelector(".universal-modal-container");
      if (!container) return;

      let scrollTimeout = null;
      const scrollHandler = () => {
        if (scrollTimeout) clearTimeout(scrollTimeout);
        scrollTimeout = setTimeout(() => {
          this.updateStatusPosition(modalId);
        }, 16);
      };

      const resizeHandler = () => {
        this.updateStatusPosition(modalId);
      };

      this.statusPositionHandlers.set(modalId, {
        scrollHandler,
        resizeHandler,
        container,
      });

      container.addEventListener("scroll", scrollHandler, { passive: true });
      window.addEventListener("resize", resizeHandler, { passive: true });

      if (this.resizeObserver) {
        this.resizeObserver.observe(container);
      }

      logDebug(`Status position handlers setup for modal: ${modalId}`);
    }

    cleanupStatusPositionHandlers(modalId) {
      const handlers = this.statusPositionHandlers.get(modalId);
      if (!handlers) return;

      const { scrollHandler, resizeHandler, container } = handlers;

      if (container) {
        container.removeEventListener("scroll", scrollHandler);
      }
      window.removeEventListener("resize", resizeHandler);

      if (this.resizeObserver && container) {
        this.resizeObserver.unobserve(container);
      }

      this.statusPositionHandlers.delete(modalId);
      logDebug(`Status position handlers cleaned up for modal: ${modalId}`);
    }

    /**
     * Remove this modal's background-close listener from `document`.
     *
     * The flag is deliberately NOT re-evaluated here: a modal that never
     * registered one has no map entry, so this is a no-op for it. That keeps
     * teardown correct even if the options object a caller passed is mutated
     * between open and close.
     *
     * @param {string} modalId
     */
    cleanupBackgroundCloseHandler(modalId) {
      const handler = this.backgroundCloseHandlers.get(modalId);
      if (!handler) return;

      document.removeEventListener("click", handler);
      this.backgroundCloseHandlers.delete(modalId);
      logDebug(`Background-close handler cleaned up for modal: ${modalId}`);
    }

    show(config) {
      if (!this.isInitialised) {
        this.initialise();
      }

      return new Promise((resolve) => {
        const modalId = `universal-modal-${++this.modalCounter}`;
        const modal = this.createModal(modalId, config, resolve);

        this.activeModals.set(modalId, {
          id: modalId,
          element: modal,
          resolve,
          options: config.options || {},
          // OPT-IN focus return (20 August 2026). Per modal, unlike
          // this.originalFocus below, which is ONE field for the whole stack and
          // is therefore overwritten by any modal opened on top of this one. A
          // modal that declares returnFocusTo is immune to that; one that does
          // not is unaffected by this field's existence and keeps the legacy
          // path exactly. See docs/universal-modal-focus-return-plan.md.
          returnFocusTo: config.returnFocusTo || null,

          // OPT-IN LAST CHANCE TO PUT THE DOM BACK (21 August 2026), for the
          // modals that were handed an ELEMENT as content and therefore had it
          // appendChild()ed into the dialog. Their opener travels into the
          // modal, so by the time the tiers below run it is detached,
          // returnFocusTo resolves to nothing, and focus lands on #main.
          //
          // onClose is too late: it runs from the show() promise reaction,
          // AFTER the tiers. The native <dialog> "close" event is too late as
          // well — the spec queues it as a task rather than firing it
          // synchronously. This hook runs inside finishClose, after the dialog
          // is detached and immediately before the opener is resolved, which is
          // the only moment where the DOM can be restored in time.
          //
          // Null for every modal that does not declare it, so nothing existing
          // changes. See docs/universal-modal-focus-return-plan.md.
          onBeforeFocusRestore: config.onBeforeFocusRestore || null,
        });

        this.hasActiveModal = true;
        this.activeModalElement = modal;
        // DELIBERATELY UNCHANGED. Undeclared modals must behave byte-identically,
        // so this assignment stays even though it is the defect's mechanism.
        this.originalFocus = document.activeElement;
        this.displayModal(modal, modalId);
      });
    }

    createModal(modalId, config, resolve) {
      const {
        title,
        content,
        type = "info",
        size = "medium",
        buttons = [],
        template,
        options = {},
      } = config;

      const templateConfig = template ? this.getTemplate(template) : {};
      const finalButtons =
        buttons.length > 0 ? buttons : templateConfig.buttons || [];
      const finalOptions = { ...templateConfig, ...options };

      const modal = document.createElement("dialog");
      modal.id = modalId;
      modal.className = `universal-modal universal-modal-${size}`;

      // Caller-supplied hook class, applied ADDITIVELY so it can never clobber
      // the structural classes above or the ones added below. Accepted by the
      // legacy Modal since it was written and silently discarded until
      // 20 August 2026; note that showAlert/showConfirm default it to
      // "universal-alert"/"universal-confirm", so wiring it means every alert
      // and confirm now carries that class. No stylesheet matches either name,
      // so the change is inert — recorded because it is app-wide.
      if (config.className) {
        String(config.className)
          .split(/\s+/)
          .filter(Boolean)
          .forEach((cls) => modal.classList.add(cls));
      }

      // Add legacy classes for backward compatibility
      modal.classList.add("accessible-modal", `modal-size-${size}`);

      modal.setAttribute("aria-modal", "true");
      modal.setAttribute("aria-labelledby", `${modalId}-heading`);
      modal.setAttribute("role", "dialog");

      const container = document.createElement("div");
      container.className = "universal-modal-container";

      // Add legacy classes for backward compatibility
      container.classList.add("universal-modal-content", "modal-content");

      const header = this.createHeader(
        modalId,
        title,
        type,
        finalOptions.allowBackgroundClose !== false,
      );
      container.appendChild(header);

      const body = this.createBody(content, templateConfig, modalId);
      // AFTER createBody, never inside it: the prompt template's <input> is
      // appended in there, and a body read before that would be judged simple
      // and described with the control in it.
      applyBodyDescription(modal, body);
      // AFTER the body decision, never instead of it (parcel SC-2): a marked
      // message wins where one exists, and where none does the body's own
      // decision is what stands.
      applyMessageDescription(modal, body);
      container.appendChild(body);

      if (finalButtons.length > 0) {
        const footer = this.createFooter(finalButtons, modalId, resolve);
        container.appendChild(footer);
      }

      const statusArea = this.createStatusArea(modalId);
      container.appendChild(statusArea);

      modal.appendChild(container);
      this.addModalEventListeners(modal, modalId, finalOptions, resolve);

      return modal;
    }

    createHeader(modalId, title, type, showClose) {
      const header = document.createElement("div");
      header.className = "universal-modal-header";

      // Add legacy classes for backward compatibility
      header.classList.add("modal-header");

      const typeIcons = {
        info: `<svg height="40" viewBox="0 0 21 21" width="40" xmlns="http://www.w3.org/2000/svg" role="img" class="infoModalIcon" aria-hidden="true">
          <g fill="none" fill-rule="evenodd" transform="translate(2 2)">
            <g stroke="currentColor" stroke-linecap="round" stroke-linejoin="round">
              <circle cx="8.5" cy="8.5" r="8"/>
              <path d="m8.5 12.5v-4h-1"/>
              <path d="m7.5 12.5h2"/>
            </g>
            <circle cx="8.5" cy="5.5" fill="currentColor" r="1"/>
          </g>
        </svg>`,
        warning: `<svg height="40" viewBox="0 0 21 21" width="40" xmlns="http://www.w3.org/2000/svg" role="img" class="warningModalIcon" aria-hidden="true">
          <g fill="none" fill-rule="evenodd" transform="translate(1 1)">
            <path d="m9.5.5 9 16h-18z" stroke="currentColor" stroke-linecap="round" stroke-linejoin="round"/>
            <path d="m9.5 10.5v-5" stroke="currentColor" stroke-linecap="round" stroke-linejoin="round"/>
            <circle cx="9.5" cy="13.5" fill="currentColor" r="1"/>
          </g>
        </svg>`,
        error: `<svg height="40" viewBox="0 0 21 21" width="40" xmlns="http://www.w3.org/2000/svg" role="img" class="errorModalIcon"aria-hidden="true">
          <g fill="none" fill-rule="evenodd" stroke="currentColor" stroke-linecap="round" stroke-linejoin="round" transform="translate(2 2)">
            <circle cx="8.5" cy="8.5" r="8"/>
            <path d="m3 3 11 11" transform="matrix(-1 0 0 1 17 0)"/>
          </g>
        </svg>`,
        success: `<svg height="40" viewBox="0 0 21 21" width="40" xmlns="http://www.w3.org/2000/svg" role="img" class="successModalIcon" aria-hidden="true">
          <g fill="none" fill-rule="evenodd" stroke="currentColor" stroke-linecap="round" stroke-linejoin="round" transform="translate(3 3)">
            <path d="m4.5.5h6c.5522847 0 1 .44771525 1 1v5c0 2.209139-1.790861 4-4 4s-4-1.790861-4-4v-5c0-.55228475.44771525-1 1-1z"/>
            <path d="m7.5 10.5v3"/>
            <path d="m4.5 13.5h6c.5522847 0 1 .4477153 1 1s-.4477153 1-1 1h-6c-.55228475 0-1-.4477153-1-1s.44771525-1 1-1zm7-11h2c.5522847 0 1 .44771525 1 1v1c0 1.1045695-.8954305 2-2 2h-1zm-8 0h-2c-.55228475 0-1 .44771525-1 1v1c0 1.1045695.8954305 2 2 2h1"/>
          </g>
        </svg>`,
        confirmation: `<svg height="40" viewBox="0 0 21 21" width="40" xmlns="http://www.w3.org/2000/svg" role="img" class="confirmModalIcon" aria-hidden="true">
          <g fill="none" fill-rule="evenodd" transform="translate(2 2)">
            <circle cx="8.5" cy="8.5" r="8" stroke="currentColor" stroke-linecap="round" stroke-linejoin="round"/>
            <path d="m8.5 9.5v-1l1.41421356-1.41421356c.37507274-.37507276.58578644-.88378059.58578644-1.41421356v-.17157288c0-.61286606-.3462631-1.17313156-.89442719-1.4472136l-.21114562-.1055728c-.56305498-.2815275-1.2257994-.2815275-1.78885438 0l-.10557281.0527864c-.61286606.30643303-1 .9328289-1 1.61803399v.88196601" stroke="currentColor" stroke-linecap="round" stroke-linejoin="round"/>
            <circle cx="8.5" cy="12.5" fill="currentColor" r="1"/>
          </g>
        </svg>`,
      };

      if (typeIcons[type]) {
        const icon = document.createElement("span");
        icon.className = "universal-modal-icon";
        icon.innerHTML = typeIcons[type];
        icon.setAttribute("aria-hidden", "true");
        header.appendChild(icon);
      }

      const heading = document.createElement("h1");
      heading.id = `${modalId}-heading`;
      heading.className = "universal-modal-heading";

      // Add legacy classes for backward compatibility
      heading.classList.add("universal-modal-title", "modal-title");

      heading.textContent = title || "Modal Dialog";
      heading.tabIndex = -1;
      header.appendChild(heading);

      if (showClose) {
        const closeBtn = document.createElement("button");
        closeBtn.type = "button";
        closeBtn.className = "universal-modal-close";

        // Add legacy classes for backward compatibility
        closeBtn.classList.add("modal-close-button");

        closeBtn.setAttribute("aria-label", "Close modal dialog");
        closeBtn.innerHTML = '<span aria-hidden="true">&times;</span>';
        closeBtn.addEventListener("click", () => this.close(modalId, "close"));
        header.appendChild(closeBtn);
      }

      return header;
    }

    createBody(content, templateConfig, modalId) {
      const body = document.createElement("div");
      body.className = "universal-modal-body";

      // Add legacy classes for backward compatibility
      body.classList.add("modal-body");

      if (typeof content === "string") {
        if (content.includes("<")) {
          body.innerHTML = content;
        } else {
          body.textContent = content;
        }
      } else if (content instanceof HTMLElement) {
        body.appendChild(content);
      } else if (content) {
        body.textContent = String(content);
      }

      if (templateConfig.hasInput) {
        const input = document.createElement("input");
        input.type = "text";
        input.id = `${modalId}-input`;
        input.className = "universal-modal-input";
        input.setAttribute("aria-label", "Enter your response");
        body.appendChild(input);
      }

      return body;
    }

    createFooter(buttons, modalId, resolve) {
      const footer = document.createElement("div");
      footer.className = "universal-modal-footer";

      buttons.forEach((buttonConfig) => {
        const button = document.createElement("button");
        button.type = "button";
        button.className = `universal-modal-button universal-modal-button-${
          buttonConfig.type || "secondary"
        }`;
        button.textContent = buttonConfig.text;

        button.addEventListener("click", () => {
          let result = buttonConfig.action;
          if (buttonConfig.action === "confirm") {
            const input = document.getElementById(`${modalId}-input`);
            result = input ? input.value : true;
          } else if (buttonConfig.action === "cancel") {
            result = false;
          }
          this.close(modalId, result);
        });

        footer.appendChild(button);
      });

      return footer;
    }

    createStatusArea(modalId) {
      const statusArea = document.createElement("div");
      statusArea.id = `${modalId}-status`;
      statusArea.className = "universal-modal-status normal-viewport";
      // Phase 7.3J: aria-live and role="status" moved to the text element only.
      // Previously these were on the outer container with aria-atomic="true",
      // which caused two problems:
      // 1. The dismiss button's aria-label ("Dismiss notification") was included
      //    in every announcement because aria-atomic reads the full region
      // 2. Two sequential DOM changes (text update + button visibility) each
      //    triggered a full atomic re-read, causing double announcements

      statusArea.innerHTML = `
        <span class="universal-modal-status-icon" aria-hidden="true"></span>
        <div class="universal-modal-status-text" role="status" aria-live="polite"></div>
        <div class="universal-modal-status-actions"></div>
        <button type="button" class="universal-modal-status-dismiss" aria-label="Dismiss notification" style="display: none;">
          <span aria-hidden="true">×</span>
        </button>
      `;

      const dismissBtn = statusArea.querySelector(
        ".universal-modal-status-dismiss",
      );
      dismissBtn.addEventListener("click", () => this.hideModalStatus(modalId));

      return statusArea;
    }

    showModalStatus(modalId, message, type = "info", options = {}) {
      const statusArea = document.getElementById(`${modalId}-status`);
      if (!statusArea) return;

      const modal = statusArea.closest(".universal-modal");
      const modalBody = modal
        ? modal.querySelector(".universal-modal-body")
        : null;

      // One timer per message: a message shown again must not be hidden by the
      // older message's auto-hide, nor wiped by an earlier hide's delayed clear.
      const timers = this.statusTimersFor(modalId);
      this.cancelStatusTimers(timers);

      this.beginStatusFocusReturn(modalId, statusArea, modal);

      const iconElement = statusArea.querySelector(
        ".universal-modal-status-icon",
      );
      const textElement = statusArea.querySelector(
        ".universal-modal-status-text",
      );
      const actionsSlot = statusArea.querySelector(
        ".universal-modal-status-actions",
      );
      const dismissBtn = statusArea.querySelector(
        ".universal-modal-status-dismiss",
      );

      const icons = {
        success: "✓",
        error: "⚠",
        warning: "⚠",
        info: "ℹ",
        loading: "",
      };

      statusArea.className = "universal-modal-status show";
      statusArea.classList.add(`status-${type}`);

      if (modalBody) {
        modalBody.classList.add("has-status");
      }

      if (message.length > 100 || message.includes("\n")) {
        statusArea.classList.add("status-long");
      }

      if (type === "loading") {
        iconElement.innerHTML =
          '<div class="universal-modal-spinner" aria-label="Loading"></div>';
      } else {
        iconElement.textContent = icons[type] || icons.info;
        iconElement.setAttribute("aria-label", `${type} icon`);
      }

      textElement.textContent = message;

      // Populate optional action buttons (cleared on every show — handler
      // closures GC'd via parent clearance).
      if (actionsSlot) {
        actionsSlot.innerHTML = "";
        if (Array.isArray(options.actions) && options.actions.length > 0) {
          options.actions.forEach((action) => {
            if (!action || typeof action.onClick !== "function") return;
            const btn = document.createElement("button");
            btn.type = "button";
            btn.className = "universal-modal-status-action";
            btn.textContent = action.label || "";
            if (action.ariaLabel) {
              btn.setAttribute("aria-label", action.ariaLabel);
            }
            btn.addEventListener("click", () => {
              try {
                action.onClick();
              } catch (err) {
                logError("Status action onClick threw:", err);
              }
              if (action.dismissOnClick !== false) {
                this.hideModalStatus(modalId);
              }
            });
            actionsSlot.appendChild(btn);
          });
        }
      }

      if (options.dismissible !== false && type !== "loading") {
        dismissBtn.style.display = "block";
      } else {
        dismissBtn.style.display = "none";
      }

      // The rebuild above removes a focused action button (Undo) from under the
      // person; place focus now rather than leaving it on <body> until the close.
      this.placeFocusIfStatusDroppedIt(modalId, statusArea, modal);

      requestAnimationFrame(() => {
        this.updateStatusPosition(modalId);

        // A message that opens while a control inside the dialog has focus can cover
        // that control or push it out of view. Focus stays where it is; the control is
        // scrolled clear, as it is when a message closes.
        const active = document.activeElement;
        if (
          modal &&
          active &&
          active !== document.body &&
          active !== modal &&
          modal.contains(active) &&
          !statusArea.contains(active)
        ) {
          this.keepControlVisible(modal, statusArea, active);
        }
      });

      if (options.duration && options.duration > 0) {
        timers.hide = setTimeout(
          () => this.hideModalStatus(modalId),
          options.duration,
        );
      }

      logDebug(`Modal status shown: ${type} - ${message}`);
    }

    hideModalStatus(modalId) {
      const statusArea = document.getElementById(`${modalId}-status`);
      if (!statusArea) return;

      const modal = statusArea.closest(".universal-modal");
      const modalBody = modal
        ? modal.querySelector(".universal-modal-body")
        : null;

      // Hiding the message removes the control that had focus (Undo, Dismiss),
      // which drops focus on <body>. Place it deliberately, but only when the
      // person's focus was in the status area: an auto-hide while they are
      // working elsewhere must not move them.
      const focusState = this.statusFocusStates
        ? this.statusFocusStates.get(modalId)
        : null;
      if (focusState) {
        this.statusFocusStates.delete(modalId);
        if (focusState.stopTracking) focusState.stopTracking();
        const active = document.activeElement;
        const focusWasInStatus =
          statusArea.contains(active) ||
          (focusState.droppedByRender &&
            (!active || active === document.body));
        if (focusWasInStatus) {
          this.returnFocusAfterStatus(modal, statusArea, focusState.target);
        }
      }

      statusArea.classList.remove("show");

      if (modalBody) {
        modalBody.classList.remove("has-status");
      }

      const timers = this.statusTimersFor(modalId);
      this.cancelStatusTimers(timers);
      timers.clear = setTimeout(() => {
        if (statusArea) {
          statusArea.querySelector(".universal-modal-status-text").textContent =
            "";
          statusArea.querySelector(".universal-modal-status-icon").textContent =
            "";
          const actionsSlot = statusArea.querySelector(
            ".universal-modal-status-actions",
          );
          if (actionsSlot) actionsSlot.innerHTML = "";
          statusArea.className = "universal-modal-status normal-viewport";
        }
      }, 300);

      logDebug("Modal status hidden");
    }

    /**
     * While a status message is up, a focus move made by a real pointer press,
     * or by a key press that is not Tab or a lone modifier, replaces where the
     * message's close returns focus: a person who clicks on to another control
     * is sent there. Focus that arrives with no press behind it and a Tab walk
     * to the message leave the target alone. A pointer press counts from its
     * pointerdown until just after its click; a key press counts until the end
     * of its own task. Space counts on release as well, because a button runs
     * its Space action on release. Returns a function that removes the listeners.
     */
    trackStatusFocusMoves(statusArea, modal, state) {
      const PRESS_FALLBACK_MS = 400;
      const MODIFIER_KEYS = new Set(["Shift", "Control", "Alt", "Meta"]);
      const stops = [];
      let tabHeld = false;
      let pointerEvidence = false;
      let keyEvidence = false;
      let fallbackTimer = 0;
      const inStatus = (node) =>
        node instanceof Element && statusArea.contains(node);
      const endEvidence = () => {
        pointerEvidence = false;
        keyEvidence = false;
        clearTimeout(fallbackTimer);
      };
      const listen = (type, handler) => {
        document.addEventListener(type, handler, true);
        stops.push(() => document.removeEventListener(type, handler, true));
      };
      listen("keydown", (e) => {
        if (e.key === "Tab") {
          tabHeld = true;
          return;
        }
        if (!e.isTrusted || MODIFIER_KEYS.has(e.key) || inStatus(e.target)) return;
        keyEvidence = true;
        setTimeout(endEvidence, 0);
      });
      listen("keyup", (e) => {
        tabHeld = false;
        if (e.key !== " " || !e.isTrusted || inStatus(e.target)) return;
        keyEvidence = true;
        setTimeout(endEvidence, 0);
      });
      listen("pointerdown", (e) => {
        if (!e.isTrusted || inStatus(e.target)) return;
        pointerEvidence = true;
      });
      listen("pointerup", () => {
        clearTimeout(fallbackTimer);
        fallbackTimer = setTimeout(endEvidence, PRESS_FALLBACK_MS);
      });
      listen("click", () => {
        setTimeout(endEvidence, 0);
      });
      listen("pointercancel", endEvidence);
      listen("focusin", (e) => {
        if (tabHeld || !(pointerEvidence || keyEvidence)) return;
        const target = e.target;
        if (!(target instanceof Element)) return;
        if (target === document.body || target === document.documentElement) return;
        if (!modal.contains(target) || statusArea.contains(target)) return;
        state.target = target;
      });
      return () => {
        stops.forEach((stop) => stop());
        endEvidence();
      };
    }

    /**
     * Records where focus should go when this modal's status message closes:
     * the control that had focus, inside the modal and outside the status area,
     * when the message appeared. A message shown again while one is up keeps
     * the original target.
     */
    beginStatusFocusReturn(modalId, statusArea, modal) {
      if (!this.statusFocusStates) this.statusFocusStates = new Map();
      const active = document.activeElement;
      let state = this.statusFocusStates.get(modalId);
      if (!state) {
        const target =
          modal && active && modal.contains(active) && !statusArea.contains(active)
            ? active
            : null;
        state = { target, droppedByRender: false, stopTracking: null };
        this.statusFocusStates.set(modalId, state);
        state.stopTracking = this.trackStatusFocusMoves(statusArea, modal, state);
      }
      // Showing a message re-renders the status area, which removes a focused
      // action button from under the person; note it so the message can place
      // focus at once, and so the close can tell.
      state.droppedByRender = statusArea.contains(active);
    }

    /**
     * Closing the message would drop focus on <body>, so place it deliberately.
     * Order: the recorded target if it can still take focus inside the modal
     * (or its rebuilt copy, when a re-render replaced it),
     * then the first focusable control in the modal body, then the modal's
     * close button. The control is then kept wholly visible (see
     * keepControlVisible): inside the viewport, above the status message when
     * that is fixed over the dialog, and inside every scrolling ancestor.
     */
    returnFocusAfterStatus(modal, statusArea, target) {
      const FOCUSABLE =
        "a[href], button, input, select, textarea, summary, [tabindex]:not([tabindex='-1'])";
      const canTakeFocus = (el) =>
        !!el &&
        el.isConnected &&
        modal.contains(el) &&
        !statusArea.contains(el) &&
        !el.disabled &&
        !el.closest("[inert], [hidden]") &&
        el.getClientRects().length > 0 &&
        getComputedStyle(el).visibility !== "hidden";

      // A re-render can replace the recorded control with a rebuilt copy. Accept
      // exactly one element of the same tag carrying the same data-* values.
      const refindRebuilt = (gone) => {
        if (!gone || gone.isConnected) return null;
        const wanted = Array.from(gone.attributes).filter((a) =>
          a.name.startsWith("data-"),
        );
        if (wanted.length === 0) return null;
        const matches = Array.from(modal.querySelectorAll(gone.tagName)).filter(
          (el) => wanted.every((a) => el.getAttribute(a.name) === a.value),
        );
        return matches.length === 1 && canTakeFocus(matches[0]) ? matches[0] : null;
      };

      let next = canTakeFocus(target) ? target : refindRebuilt(target);
      if (!next) {
        const body = modal.querySelector(".universal-modal-body");
        const candidates = body ? Array.from(body.querySelectorAll(FOCUSABLE)) : [];
        next = candidates.find(canTakeFocus) || null;
      }
      if (!next) {
        const close = modal.querySelector(".universal-modal-close");
        if (canTakeFocus(close)) next = close;
      }
      if (!next) return;

      // A smooth scroll still running (the Tab walk to the message starts one)
      // would carry the control out of view after it lands, so stop each
      // scrolling ancestor where it is before focusing.
      for (let node = next.parentElement; node; node = node.parentElement) {
        const { overflowX, overflowY } = getComputedStyle(node);
        if (/(auto|scroll)/.test(overflowX + overflowY)) {
          node.scrollTo({ left: node.scrollLeft, top: node.scrollTop, behavior: "instant" });
        }
        if (node === modal) break;
      }

      next.focus({ preventScroll: true });
      this.keepControlVisible(modal, statusArea, next);
    }

    /**
     * If showing the message just removed the control that had focus, put focus
     * back at once, in the same order the close uses. The recorded target is
     * kept, so the message's own later close moves nothing.
     */
    placeFocusIfStatusDroppedIt(modalId, statusArea, modal) {
      const state = this.statusFocusStates
        ? this.statusFocusStates.get(modalId)
        : null;
      if (!state || !state.droppedByRender) return;
      state.droppedByRender = false;
      const active = document.activeElement;
      if (active && active !== document.body) return;
      this.returnFocusAfterStatus(modal, statusArea, state.target);
    }

    /**
     * The pending timers of a modal's status message: the auto-hide set when the
     * message was shown, and the delayed clear set when it was hidden.
     */
    statusTimersFor(modalId) {
      if (!this.statusTimers) this.statusTimers = new Map();
      let timers = this.statusTimers.get(modalId);
      if (!timers) {
        timers = { hide: 0, clear: 0 };
        this.statusTimers.set(modalId, timers);
      }
      return timers;
    }

    cancelStatusTimers(timers) {
      clearTimeout(timers.hide);
      clearTimeout(timers.clear);
    }

    /**
     * The box in which a control counts as visible: the viewport, cut at the top
     * edge of the status message while that is shown and fixed over the dialog
     * (it covers the bottom of a small screen), and cut by every scrolling
     * ancestor up to the body.
     */
    visibleBoxFor(statusArea, el) {
      const box = {
        top: 0,
        left: 0,
        bottom: window.innerHeight,
        right: document.documentElement.clientWidth,
      };
      if (statusArea.classList.contains("show")) {
        box.bottom = Math.min(box.bottom, statusArea.getBoundingClientRect().top);
      }
      for (let node = el.parentElement; node && node !== document.body; node = node.parentElement) {
        const { overflowX, overflowY } = getComputedStyle(node);
        if (!/(auto|scroll)/.test(overflowX + overflowY)) continue;
        const rect = node.getBoundingClientRect();
        box.top = Math.max(box.top, rect.top);
        box.left = Math.max(box.left, rect.left);
        box.bottom = Math.min(box.bottom, rect.bottom);
        box.right = Math.min(box.right, rect.right);
      }
      return box;
    }

    /**
     * A control that is not wholly inside its visible box is scrolled, by its
     * nearest scrolling ancestor, until it is (centred when it was out of
     * vertical range). A control already wholly visible does not move.
     */
    ensureControlVisible(statusArea, el) {
      this.reserveRoomForStatus(statusArea, el);
      const box = this.visibleBoxFor(statusArea, el);
      if (box.bottom <= box.top || box.right <= box.left) return;
      const rect = el.getBoundingClientRect();
      const insideVertically = rect.top >= box.top && rect.bottom <= box.bottom;
      const insideHorizontally = rect.left >= box.left && rect.right <= box.right;
      if (insideVertically && insideHorizontally) return;

      // Each direction is moved by the nearest ancestor that can scroll that way: a
      // box that only overflows sideways cannot take a vertical scroll.
      const nearestScroller = (vertical) => {
        for (let node = el.parentElement; node; node = node.parentElement) {
          const { overflowX, overflowY } = getComputedStyle(node);
          const scrolls = vertical
            ? /(auto|scroll)/.test(overflowY) && node.scrollHeight > node.clientHeight
            : /(auto|scroll)/.test(overflowX) && node.scrollWidth > node.clientWidth;
          if (scrolls) return node;
        }
        return null;
      };
      const verticalScroller = insideVertically ? null : nearestScroller(true);
      const horizontalScroller = insideHorizontally ? null : nearestScroller(false);
      if (!insideVertically && !verticalScroller) {
        el.scrollIntoView({ block: "center", inline: "nearest", behavior: "instant" });
        return;
      }
      let left = 0;
      if (rect.left < box.left) left = rect.left - box.left;
      else if (rect.right > box.right) left = rect.right - box.right;
      const top = insideVertically
        ? 0
        : (rect.top + rect.bottom) / 2 - (box.top + box.bottom) / 2;
      if (verticalScroller && verticalScroller === horizontalScroller) {
        verticalScroller.scrollBy({ left, top, behavior: "instant" });
        return;
      }
      if (verticalScroller) verticalScroller.scrollBy({ top, behavior: "instant" });
      if (horizontalScroller) horizontalScroller.scrollBy({ left, behavior: "instant" });
    }

    /**
     * While a message covers the bottom of the dialog, the scrolling content
     * needs at least its height as bottom padding, or the last control cannot be
     * scrolled clear of it. The stylesheet's own padding is kept when it is
     * already enough. The room is never reduced while the dialog is open, so the
     * content does not jump when the message leaves; finishClose removes it.
     */
    reserveRoomForStatus(statusArea, el) {
      const ROOM_PX = 16;
      const body = el.closest(".universal-modal-body");
      if (!body) return;
      if (!statusArea.classList.contains("show")) return;
      const own = parseFloat(getComputedStyle(body).paddingBottom) || 0;
      const needed = Math.ceil(statusArea.getBoundingClientRect().height) + ROOM_PX;
      if (needed > own) body.style.paddingBottom = needed + "px";
    }

    /**
     * Makes the control visible now, then keeps checking for a second while the
     * content settles (images loading and the status message taking its place
     * both move things after focus has landed).
     */
    keepControlVisible(modal, statusArea, el) {
      this.ensureControlVisible(statusArea, el);
      this.watchControlWhileSettling(statusArea, el);
    }

    /**
     * Re-applies ensureControlVisible on each animation frame for up to a
     * second while focus is still on the control. Any real key press, pointer
     * press, wheel or touch ends it at once, so it never fights a person who has
     * started to move.
     */
    watchControlWhileSettling(statusArea, el) {
      const SETTLE_MS = 1000;
      const INPUT_EVENTS = ["keydown", "pointerdown", "wheel", "touchstart"];
      if (!this.statusSettleStops) this.statusSettleStops = new WeakMap();
      const earlier = this.statusSettleStops.get(statusArea);
      if (earlier) earlier();

      let frame = 0;
      const started = performance.now();
      const onInput = (e) => {
        if (e.isTrusted) stop();
      };
      const stop = () => {
        cancelAnimationFrame(frame);
        INPUT_EVENTS.forEach((type) => document.removeEventListener(type, onInput, true));
        if (this.statusSettleStops.get(statusArea) === stop) {
          this.statusSettleStops.delete(statusArea);
        }
      };
      this.statusSettleStops.set(statusArea, stop);
      INPUT_EVENTS.forEach((type) => document.addEventListener(type, onInput, true));

      const tick = () => {
        if (
          !el.isConnected ||
          document.activeElement !== el ||
          performance.now() - started > SETTLE_MS
        ) {
          stop();
          return;
        }
        this.ensureControlVisible(statusArea, el);
        frame = requestAnimationFrame(tick);
      };
      frame = requestAnimationFrame(tick);
    }

    updateModalStatus(modalId, message, type = "info", options = {}) {
      this.showModalStatus(modalId, message, type, options);
    }

    addModalEventListeners(modal, modalId, options, resolve) {
      // Background-close listener, attached ONLY when background close is
      // enabled. The guard is the exact expression the handler itself used to
      // test, so wherever it is false the handler could never have acted and
      // the listener was unreachable — removing it there changes no behaviour.
      //
      // Why it is worth not attaching: a screen-reader listen against this
      // repo's probe fixture (a11y-fixtures/nvda-modal-probe.html, 27 July
      // 2026) compared two dialogs identical but for this listener, and the
      // state reported for the focused element inside them differed. That is
      // the whole of what was measured; nothing here predicts what any given
      // reader or version will say.
      // It is registered on `document`, not on the dialog. A backdrop click
      // still targets the dialog element, so the handler is unchanged and the
      // stacked case still works — each open modal registers its own handler
      // and each only answers to its own element. The cost is that a listener
      // on `document` outlives the dialog, so it MUST be removed on close;
      // cleanupBackgroundCloseHandler does that from finishClose, following the
      // statusPositionHandlers pattern.
      if (options.allowBackgroundClose !== false) {
        const backgroundClickHandler = (e) => {
          // Still required. Clicks on the modal's own content bubble up to the
          // dialog element, so only a click whose target IS the dialog itself
          // is a backdrop click.
          if (e.target === modal) {
            this.close(modalId, "background");
          }
        };

        // Stored before attaching, so the handle always exists for teardown.
        this.backgroundCloseHandlers.set(modalId, backgroundClickHandler);
        document.addEventListener("click", backgroundClickHandler);
      }

      modal.addEventListener("keydown", (e) => {
        if (e.key === "Tab") {
          this.trapFocus(e, modal);
        }
      });
    }

    displayModal(modal, modalId) {
      document.body.appendChild(modal);

      if (this.activeModals.size === 1) {
        this.preventBackgroundScroll();
      }

      modal.showModal();
      this.makeBackgroundInert(modalId);

      requestAnimationFrame(() => {
        this.setupStatusPositionHandlers(modal, modalId);
        this.updateStatusPosition(modalId);

        // Focus the dialog element itself rather than its <h1>. A listen
        // against this repo's own probe fixture (a11y-fixtures/nvda-modal-
        // probe.html, 28 July 2026) compared the two landing places: focusing
        // the dialog produced two utterances of the name in one pass, against
        // four across two passes when the heading was focused. That is the
        // whole of what was measured, on one reader and one build; nothing
        // here predicts what any other reader or version will say.
        //
        // The heading keeps tabindex="-1" and keeps supplying the dialog's
        // aria-labelledby — neither is touched by this call. No tabindex is
        // needed on the dialog: <dialog> reports tabIndex -1 with no attribute
        // set (measured 28 July 2026), so it is already programmatically
        // focusable, and adding one would put it in trapFocus's list.
        if (typeof modal.focus === "function") modal.focus();
      });

      // Notify other components (like toggletips) that a modal has opened
      document.dispatchEvent(
        new CustomEvent("modalOpened", { detail: { modalId } }),
      );

      logInfo(`Modal ${modalId} displayed with enhanced positioning`);
    }

    close(modalId, result = null) {
      const modalData = this.activeModals.get(modalId);
      if (!modalData) return;

      const modal = modalData.element;

      if (
        window.matchMedia("(prefers-reduced-motion: no-preference)").matches
      ) {
        modal.setAttribute("closing", "");
        setTimeout(() => this.finishClose(modalId, result), 200);
      } else {
        this.finishClose(modalId, result);
      }
    }

    /**
     * Resolves a `returnFocusTo` declaration to a focusable element, at CLOSE
     * time.
     *
     * Resolving late is the point: a string or a function survives the DOM being
     * rebuilt while the modal was open, which is precisely what defeats a
     * captured element (parcel g-6 — the card's Remove button died in the
     * refresh() that followed a delete). A caller that genuinely wants the
     * element it held at open time may still pass the element itself.
     *
     * Returns null rather than throwing for every failure — a bad selector, a
     * throwing function, a target that has been removed, or one that is
     * disabled. A null sends finishClose to its lower tiers, which is a worse
     * landing but never a vanished focus.
     *
     * @param {string|Element|Function|null} spec
     * @returns {Element|null}
     */
    resolveReturnFocusTarget(spec) {
      if (!spec) return null;

      let target = null;
      try {
        if (typeof spec === "function") {
          target = spec();
        } else if (typeof spec === "string") {
          // Bare id first, so the common case needs no selector syntax.
          target =
            document.getElementById(spec) || document.querySelector(spec);
        } else if (spec && spec.nodeType === 1) {
          target = spec;
        } else {
          logWarn(`returnFocusTo has unusable type "${typeof spec}"; ignoring`);
          return null;
        }
      } catch (error) {
        logWarn(`returnFocusTo could not be resolved: ${error.message}`);
        return null;
      }

      // A target that cannot take focus is refused rather than attempted:
      // attempting it would leave focus wherever removeChild left it — usually
      // <body> — because the tiers below sit in an else and never get a turn.
      //
      // The three clauses this used to spell out inline now live in
      // whyCannotTakeFocus(), shared with finishClose's openerUsable. The
      // provenance of the layout-box clause, which is the non-obvious one, is
      // recorded there: MEASURED 20 August 2026 during the session-manager
      // migration, where deleting every saved session re-hid
      // #resume-storage-dashboard and took #resume-manage-sessions-btn with it,
      // so declaring the opener took that journey from main#main to body and
      // the declaration made the landing WORSE than no declaration.
      const refusal = whyCannotTakeFocus(target);
      if (refusal) {
        logWarn(
          `returnFocusTo resolved to a target that cannot take focus: ${refusal}; ` +
            "falling through to the tiers",
        );
        return null;
      }

      return target;
    }

    finishClose(modalId, result) {
      const modalData = this.activeModals.get(modalId);
      if (!modalData) return;

      const modal = modalData.element;

      // The room reserved under the body for a status message ends with the dialog.
      const closingBody = modal.querySelector(".universal-modal-body");
      if (closingBody) closingBody.style.paddingBottom = "";

      this.cleanupStatusPositionHandlers(modalId);
      this.cleanupBackgroundCloseHandler(modalId);
      this.cleanupModalInert(modalId);

      modal.close();
      if (modal.parentNode) modal.parentNode.removeChild(modal);

      this.activeModals.delete(modalId);
      this.hasActiveModal = this.activeModals.size > 0;
      this.activeModalElement = this.hasActiveModal
        ? Array.from(this.activeModals.values()).pop().element
        : null;

      // RESOLVED ONCE, HERE, and used by both arms of the restore below.
      // (Added 14 August 2026, parcel F-1.)
      //
      // Deliberately NOT re-read inside the branch after a focus() attempt: an
      // attempt that moved focus into a different dialog would make a later
      // read stale, and the whole point of attempt-and-verify is that the
      // attempt has already happened by the time the branch decides anything.
      //
      // activeModalElement MEANS LAST-OPENED, not visual top and not
      // next-in-order: it is Array.from(this.activeModals.values()).pop()
      // .element over an insertion-ordered Map, so .pop() yields the most
      // recently opened survivor. That is the right question for the top layer,
      // which native <dialog> orders by showModal() call order. Note that this
      // same file computes a DIFFERENT successor in cleanupModalInert — heirId,
      // the OLDEST modal opened after the closing one — because inert custody
      // is a different question. The two agree at stack depth two and can
      // diverge at depth three or on an out-of-order close; the F-1 captures
      // reached NEITHER, so the divergence is real but unmeasured here.
      const remainingModal = this.hasActiveModal ? this.activeModalElement : null;

      // Scroll prevention is still a whole-stack concern — it is a single set of
      // <body> styles owned by the first modal to open, so it can only be undone
      // once the stack empties. Inert is no longer restored here: cleanupModalInert
      // above has already released exactly what this modal added, and the
      // document-wide `[inert]` strip that used to live here destroyed inert set
      // by owners outside UniversalModal (the MathPix fullscreen viewer sets its
      // own, on its own captured list) as well as inert present in authored
      // markup.
      if (!this.hasActiveModal) {
        this.restoreBackgroundScroll();
      }

      // Restore focus. Three tiers (10 July 2026), plus a SURVIVING-MODAL
      // FALLBACK added 14 August 2026 (parcel F-1) that fires ONLY where a tier
      // below it would otherwise land nothing:
      //  1. The saved opener, if it still exists, is connected, and is not
      //     <body> or the skip-link (a captured skip-link/body means the modal
      //     was opened without a focused trigger — restoring there reproduces
      //     the focus-at-top bug).
      //  2. Otherwise the #main landmark, so focus lands at the start of the
      //     main content rather than the page top. This covers the case where
      //     the opener was removed before close (e.g. deleting every saved
      //     session removes the button that opened the manager). #main is the
      //     one always-present, always-visible, id-stable anchor on the page.
      //     tabindex="-1" is set at runtime (native <main> is not focusable),
      //     and { preventScroll: true } stops the focus yanking the viewport
      //     away from where the page was when the modal opened.
      //  3. If neither is reachable, focus is left to the browser's native
      //     <dialog> handling.
      //
      // WHY THE FALLBACK EXISTS, and what it does NOT do. It does NOT take
      // focus away from the opener: tier 1 runs first and unchanged, and where
      // tier 1 lands, nothing else happens. An earlier version of this parcel
      // put the surviving dialog FIRST and was withdrawn, because on the
      // measured journeys it moved focus off the control the person had just
      // pressed and onto the dialog, losing their position in an eleven-item
      // grid. That was a regression traded for an accident, which is a worse
      // deal than the accident.
      //
      // WHAT IT DOES CLOSE, measured 14 August 2026 on the images-remain delete
      // (Remove a card, then Yes). Without the fallback, refresh() rebuilds the
      // grid, so the saved opener is DISCONNECTED, tier 1 is skipped, and tier 2
      // aims at #main — which is inert while the manager is open — so nothing
      // lands and focus sits on <body>, where removeChild left it. Focus was
      // observed passing through <body> at +1419ms before the image manager's
      // own g-9b landing recovered it at +1477ms. With the fallback there is no
      // <body> window at all.
      //   ⚠ LIMITS OF THAT MEASUREMENT, so it is not over-read: n=1 per
      //   condition, the activeElement poll STARVED on the with-fallback arm
      //   (first sample at +571ms), so only the SETTLED outcome is solid and
      //   the timings are indicative. Both arms settled identically, on the
      //   next card's alt button — the fallback did NOT disturb the g-9b
      //   landing, which was measured and HEARD on 12 August 2026.
      // OPT-IN (20 August 2026). A modal that DECLARED where focus should return
      // reads its own per-modal record; one that did not keeps the shared field
      // and the behaviour it has always had.
      //
      // A declared target that resolves to nothing deliberately does NOT fall
      // back to this.originalFocus. That field may hold an element belonging to
      // some other modal on the stack, and silently reintroducing it to a caller
      // that explicitly opted out of it is the defect wearing a disguise. Null
      // here means the tiers below decide, which is the honest outcome.
      // LAST CHANCE TO PUT THE DOM BACK, before anything is resolved or
      // focused. Only modals that declared it are affected. Wrapped, because a
      // throwing callback here would abandon focus restore altogether and leave
      // focus on <body> — strictly worse than whatever the callback was fixing.
      if (typeof modalData.onBeforeFocusRestore === "function") {
        try {
          modalData.onBeforeFocusRestore();
        } catch (error) {
          logError(`onBeforeFocusRestore threw: ${error.message}`);
        }
      }

      const opener = modalData.returnFocusTo
        ? this.resolveReturnFocusTarget(modalData.returnFocusTo)
        : this.originalFocus;
      const skipLink = document.getElementById("skipToContent");

      // SAME GUARDS AS THE DECLARED PATH, AS OF 10 SEPTEMBER 2026. This used to
      // spell out three clauses of its own — focusable, connected, and not
      // <body>/skip-link — while resolveReturnFocusTarget applied two more that
      // this one did not: `disabled`, and "has no layout box". One path was
      // fully guarded and the other was not, and every caller that had not
      // opted in was on the unguarded one. See whyCannotTakeFocus() for the
      // measurement that cost.
      //
      // THIS DOES NOT CHANGE THE OPT-IN DESIGN. An undeclared modal still does
      // not get its opener back; it gets #main instead of <body>, which is what
      // the proof row "UNDECLARED modal still loses its opener" already
      // asserts. That row expects main#main and stays green.
      //
      // The <body> and skip-link clauses stay HERE rather than moving into the
      // shared predicate, because they are not about whether an element can
      // take focus — both can. They detect a modal opened with no focused
      // trigger at all, where restoring would reproduce the focus-at-top bug,
      // and they are meaningless on the declared path where a caller named a
      // target on purpose.
      const openerRefusal = whyCannotTakeFocus(opener);
      if (openerRefusal) {
        logDebug(`Saved opener cannot take focus: ${openerRefusal}; using a lower tier`);
      }
      const openerUsable =
        !openerRefusal && opener !== document.body && opener !== skipLink;

      // The surviving-modal fallback, defined once and used by both arms so the
      // two cannot drift apart.
      //
      // ⚠ NAMED CONNECTION — CLOSED BY CONSTRUCTION ON 31 AUGUST 2026. THE
      // HAZARD BELOW IS HISTORY, NOT A LIVE WARNING. Kept because the 300ms
      // close it names still exists in
      // mathpix-scripts/ui/components/mathpix-image-manager-ui.js, and a reader
      // who finds that delay and no explanation here will assume this note was
      // lost rather than discharged.
      //
      // WHAT THE HAZARD WAS. MathPixImageManagerUI carried a hand-rolled
      // _returnFocus() that focused its captured trigger,
      // #resume-manage-images-btn. It ran from the show() promise reaction —
      // Modal.prototype.open attaches .then, and modalData.resolve below
      // enqueues it — so it ran AFTER this entire synchronous body and
      // therefore LANDED LAST AND WON. Measured in the F-1 before capture at
      // +1080ms against tier 1 at +1068ms, both aiming at the same element.
      //
      // That redundancy was harmless only while the manager never closed over a
      // surviving modal. Had it done so, the fallback below would have aimed at
      // the surviving dialog and _returnFocus would then have yanked focus to
      // #resume-manage-images-btn — behind the top layer at that instant, and
      // unreachable. AND IT WOULD HAVE BEEN SILENT: the identity check below
      // would already have passed, because at that moment the fallback had
      // genuinely landed, and _returnFocus undid it afterwards, outside
      // anything this method can see.
      //
      // WHY IT CANNOT HAPPEN NOW. Phase 2 step 4 (21 August 2026) declared
      // returnFocusTo on the manager's modal, so tier 1 reaches its opener from
      // its own per-modal record. Step 4b (31 August 2026) then DELETED
      // _returnFocus(), its captured trigger field and the dead
      // _focusModalTrigger() stub — so there is no longer any code in that file
      // that moves focus after this body runs, and nothing left to undo the
      // fallback. Before/after landing sequences at n=2 a side, five journeys,
      // are unchanged and none touches #main
      // (.claude/a11y/sr/modal-focus-step4-drive.mjs).
      //
      // THE 300ms CLOSE STAYS, AND NOT BECAUSE OF THIS. The last-image path in
      // that file's handleDelete() still closes the manager via
      // setTimeout(() => this.close(), 300), and its own comment records the
      // reason that survives: the confirm must have left the stack first.
      // Retiring _returnFocus removed one thing the delay was incidentally
      // protecting; it did not remove the delay's own justification. See
      // docs/universal-modal-focus-return-plan.md § Phase 2 step 4b.
      const focusSurvivingModal = () => {
        if (typeof remainingModal.focus === "function") {
          remainingModal.focus();
        }

        // Verified by IDENTITY, immediately, and never retried. Identity is
        // DELIBERATE rather than a containment test: no opener reachable in
        // this app can delegate focus to a descendant — there is no
        // attachShadow and no delegatesFocus anywhere in the shipped tree, the
        // one custom element carries no shadow root and no tabindex, a <label>
        // is not focusable so it can never be the opener, and a native <dialog>
        // focused by .focus() lands on itself. An opener that COULD delegate
        // would need this test revisited.
        //
        // The two ways the call can fail share no attribute: an inert ancestor
        // is readable from the DOM, a top-layer block is not, and
        // closest("[inert]") passes the second one clean — measured 14 August
        // 2026 on a control inside a lower dialog, which read insideInert false
        // while being unreachable. Only comparing document.activeElement
        // catches both. No retry and no onward fallback: the tiers below would
        // put focus behind the very dialog that is still open.
        if (document.activeElement !== remainingModal) {
          logWarn(
            `Modal ${modalId} closed with ${this.activeModals.size} modal(s) still open, ` +
              `but focus did not land on the remaining modal (${
                remainingModal.id || "no id"
              }); document.activeElement is ${
                document.activeElement
                  ? document.activeElement.tagName.toLowerCase()
                  : "null"
              }`,
          );
        }
      };

      if (openerUsable) {
        // ATTEMPT-AND-VERIFY. The attempt tests the real thing rather than a
        // proxy for it, and a focus() call on a top-layer-blocked element was
        // measured to be a complete no-op — focus does not move at all, so
        // attempting costs nothing and cannot leave focus anywhere worse.
        opener.focus();

        // The ONLY new behaviour on this arm, and it is unreachable unless the
        // attempt failed. Where tier 1 lands — every journey either F-1 capture
        // could reach — nothing below runs and the outcome is byte-identical to
        // the pre-parcel build.
        if (remainingModal && document.activeElement !== opener) {
          focusSurvivingModal();
        }
      } else if (remainingModal) {
        // Tier 1 was skipped and tier 2 cannot land: #main is inert while any
        // modal is open. Without this arm focus stays wherever removeChild left
        // it, which is <body>.
        focusSurvivingModal();
      } else {
        const main = document.getElementById("main");
        if (main) {
          if (!main.hasAttribute("tabindex")) {
            main.setAttribute("tabindex", "-1");
          }
          main.focus({ preventScroll: true });
        }
      }

      modalData.resolve(result);
      logInfo(`Modal ${modalId} closed with enhanced cleanup`);
    }

    /**
     * The places Tab can really stop inside a dialog, in order. A selector alone
     * also finds things the key skips (hidden, disabled, inside a closed
     * <details>), and wrapping on one of those lets focus leave the dialog.
     * `backwards` matters only for a radio group with nothing chosen.
     */
    tabStopsIn(modal, backwards) {
      const CONTROLS =
        'button, [href], input, select, textarea, summary, iframe, audio[controls], video[controls], [contenteditable]:not([contenteditable="false"]), [tabindex]';
      // Firefox differs twice: it stops on a scrolling box even when the box holds
      // controls, and Shift+Tab enters an unchosen radio group at its first button.
      const IS_FIREFOX = CSS.supports("-moz-orient", "inline");

      const isDrawn = (el) =>
        !el.closest("[inert]") && el.checkVisibility({ visibilityProperty: true });
      const canTab = (el) =>
        isDrawn(el) &&
        !el.matches(":disabled") &&
        // An editing host reports tabIndex -1 although the key stops on it.
        (el.tabIndex >= 0 || (el.isContentEditable && !el.hasAttribute("tabindex")));
      const controls = Array.from(modal.querySelectorAll(CONTROLS)).filter(canTab);

      // A radio group is one stop: the chosen button, else the end Tab arrives at.
      const stops = controls.filter((el) => {
        if (el.type !== "radio" || !el.name) return true;
        const group = controls.filter(
          (r) => r.type === "radio" && r.name === el.name && r.form === el.form,
        );
        const chosen = group.find((r) => r.checked);
        const entered = backwards && !IS_FIREFOX ? group.length - 1 : 0;
        return el === (chosen || group[entered]);
      });

      // A scrolling box is a stop of its own that no selector finds. Only those
      // before the first control or after the last can change where to wrap.
      const follows = (a, b) =>
        !!(a.compareDocumentPosition(b) & Node.DOCUMENT_POSITION_FOLLOWING);
      const scrolls = (el) => {
        const tall = el.scrollHeight > el.clientHeight;
        const wide = el.scrollWidth > el.clientWidth;
        if (!tall && !wide) return false;
        const { overflowX, overflowY } = getComputedStyle(el);
        return (
          (tall && /auto|scroll/.test(overflowY)) ||
          (wide && /auto|scroll/.test(overflowX))
        );
      };
      const [first, last] = [stops[0], stops[stops.length - 1]];
      const leading = [];
      const trailing = [];
      for (const box of modal.querySelectorAll("*")) {
        const isLeading = !!first && follows(box, first);
        const isTrailing = !last || follows(last, box);
        if (!isLeading && !isTrailing) continue;
        if (box.hasAttribute("tabindex") || !scrolls(box) || !isDrawn(box)) continue;
        if (!IS_FIREFOX && controls.some((c) => box.contains(c))) continue;
        (isLeading ? leading : trailing).push(box);
      }

      return [...leading, ...stops, ...trailing];
    }

    trapFocus(e, modal) {
      const stops = this.tabStopsIn(modal, e.shiftKey);
      // Nothing to reach: leave the key alone.
      if (!stops.length) return;

      const edge = e.shiftKey ? stops[0] : stops[stops.length - 1];
      const target = e.shiftKey ? stops[stops.length - 1] : stops[0];
      const active = document.activeElement;
      // A player has stops inside it that script cannot see, and not all of their
      // key presses reach the dialog, so its keys are left to the browser. It is
      // still in the list above, so wrapping never skips over it.
      if (active.matches("audio, video")) return;
      // A radio group is one stop, whichever of its buttons has focus.
      const onEdge =
        active === edge ||
        (active.type === "radio" &&
          edge.type === "radio" &&
          !!active.name &&
          active.name === edge.name &&
          active.form === edge.form);
      // Shift+Tab straight after opening starts on the dialog itself.
      if (!onEdge && !(e.shiftKey && active === modal)) return;

      e.preventDefault();
      target.focus();
    }

    /**
     * Make the background inert for one modal, recording exactly which elements
     * THIS modal changed.
     *
     * The selector is unchanged. What is new is the `hasAttribute` test: an
     * element already carrying `inert` — because an outer modal swept it, or
     * because an owner outside UniversalModal set it — is left alone and is NOT
     * recorded, so this modal's close can never release somebody else's inert.
     *
     * The added-set is only derivable here. Once the sweep has run the attribute
     * reads identically whoever set it, so nothing downstream can reconstruct
     * it; that is why the record is taken inside the loop rather than by
     * diffing the DOM either side of the call.
     *
     * @param {string} modalId - the modal whose sweep this is.
     */
    makeBackgroundInert(modalId) {
      const mainElements = document.querySelectorAll(
        "body > *:not(dialog):not(script):not(style)",
      );

      const added = new Set();
      mainElements.forEach((element) => {
        if (element.hasAttribute("inert")) return;
        element.setAttribute("inert", "");
        added.add(element);
      });

      // A second sweep under the same id would find its own first-sweep
      // elements already inert and record an empty set, which on close would
      // leave them inert forever. Merging keeps the record cumulative so that
      // cannot happen. Unreachable through show() — modalId is minted from an
      // incrementing counter — hence a warn rather than a silent merge.
      const existing = this.modalInertElements.get(modalId);
      if (existing) {
        existing.forEach((element) => added.add(element));
        logWarn(
          `Modal ${modalId} swept the background twice; inert sets merged (${added.size} element(s))`,
        );
      }

      this.modalInertElements.set(modalId, added);
      logDebug(
        `Modal ${modalId} made ${added.size} background element(s) inert`,
      );
    }

    /**
     * Release the `inert` this modal added, and drain its Map entry.
     *
     * Called UNCONDITIONALLY from finishClose beside the other two cleanups —
     * not under `!hasActiveModal` — so a nested modal releases its own
     * additions the moment it closes, rather than stranding them for the
     * lifetime of the modal underneath it. Elements this modal did not change
     * are never touched, so the outer modal's background stays inert and any
     * inert set outside UniversalModal survives.
     *
     * One case is a hand-over rather than a release. Every element in this set
     * was NOT inert before this modal's sweep, so no OLDER modal needs it — but
     * a NEWER modal's sweep skipped it precisely because this modal had already
     * set it, and that newer modal does need it. So when a modal opened after
     * this one is still open, the set is handed to the oldest such modal
     * instead of being freed. Without that, closing an outer modal before an
     * inner one would free the page behind a modal that is still showing. In
     * the ordinary last-opened-closes-first case there is no newer modal and
     * the set is simply released.
     *
     * @param {string} modalId - the modal that is closing.
     */
    cleanupModalInert(modalId) {
      const owned = this.modalInertElements.get(modalId);
      if (!owned) return;

      // Map iteration is insertion order, which is open order, so the next key
      // after this one is the oldest modal opened after it.
      const openOrder = Array.from(this.modalInertElements.keys());
      const heirId = openOrder[openOrder.indexOf(modalId) + 1] || null;

      this.modalInertElements.delete(modalId);

      if (heirId) {
        const heir = this.modalInertElements.get(heirId);
        owned.forEach((element) => heir.add(element));
        logDebug(
          `Modal ${modalId} closed out of order; ${owned.size} inert element(s) handed to ${heirId}`,
        );
        return;
      }

      owned.forEach((element) => element.removeAttribute("inert"));
      logDebug(`Modal ${modalId} released ${owned.size} inert element(s)`);
    }

    getCurrentModal() {
      return this.activeModalElement;
    }

    getCurrentModalId() {
      if (this.hasActiveModal) {
        const modalData = Array.from(this.activeModals.values()).pop();
        return modalData ? modalData.id : null;
      }
      return null;
    }

    isModalActive() {
      return this.hasActiveModal;
    }

    getTemplate(template) {
      const templates = {
        alert: {
          buttons: [{ text: "OK", type: "primary", action: "close" }],
          allowBackgroundClose: false,
        },
        confirm: {
          buttons: [
            { text: "Cancel", type: "secondary", action: "cancel" },
            { text: "OK", type: "primary", action: "confirm" },
          ],
          allowBackgroundClose: true,
        },
        prompt: {
          hasInput: true,
          buttons: [
            { text: "Cancel", type: "secondary", action: "cancel" },
            { text: "OK", type: "primary", action: "confirm" },
          ],
          allowBackgroundClose: true,
        },
      };
      return templates[template] || {};
    }
  }

  // Create singleton instance
  const modalManager = new ModalManager();

  // ====== BACKWARD COMPATIBILITY LAYER ======

  /**
   * Legacy Modal class for backward compatibility
   * Maps old API to new implementation
   */
  function Modal(options) {
    options = options || {};

    this.options = {
      id: options.id || `universal-modal-${Date.now()}`,
      title: options.title || "Modal Dialog",
      content: options.content || "",
      size: options.size || "medium",
      closeOnOverlayClick: options.closeOnOverlayClick !== false,
      closeOnEscape: options.closeOnEscape !== false,
      // ------------------------------------------------------------------
      // AND STILL DROPPED ON PURPOSE FOR A DECISION DIALOGUE — Matthew's
      // ruling, 18 September 2026, recorded so the next reader does not file
      // it as a bug (parcel SC-2).
      //
      // SC-1 measured the consequence exactly: a `window.safeConfirm` dialogue
      // does NOT close on Escape, three seconds after a real key press, and its
      // promise never settles. It has no close cross either, so the only two
      // ways out are `Yes` and `No`.
      //
      // THAT IS THE INTENDED BEHAVIOUR HERE. An ambiguous dismissal of a
      // DECISION could be read as an answer, and 19 of these call sites decide
      // on truthiness — several of them guarding a destructive action: clearing
      // credentials, deleting a saved session, discarding unsaved work. A
      // dialogue that asks a question should be answered, not waved away.
      //
      // IT IS NOT A KEYBOARD TRAP, and that framing was WITHDRAWN on the
      // measurement rather than on the argument: UM-2 measured focus as
      // CONTAINED with zero escapes, so a person can always reach both buttons.
      //
      // So `closeOnEscape` stays unforwarded and no dismissal value changes.
      // Anyone revisiting it should read SC-1 finding F first, and should note
      // that a repair lands on all 19 truthiness sites at once.
      //
      // EXTENDED TO `UniversalModal.confirm` BY MATTHEW ON 22 SEPTEMBER 2026
      // (parcel DC-1, DC1_CONFIRM_DISMISSAL). The same rule now covers that
      // entry point, because its close cross and its Escape key resolved the
      // TRUTHY STRINGS `"close"` and `"escape"` — and a backdrop click resolved
      // `"background"`, a fifth route CL-1 finding C had not enumerated — while
      // every caller reads the result with `if (result)`. So three of its five
      // dismissals answered YES, and on two dialogues that meant reloading the
      // page. It reaches the SAME mechanism as this one rather than a second:
      // `allowBackgroundClose: false`, forced after the caller's own options.
      // The full account and the measurements are beside that function.
      // ------------------------------------------------------------------
      // STILL DROPPED, deliberately (20 August 2026): closeOnEscape and
      // focusElement are accepted here and never reach modalManager, because
      // neither has manager-side support — the escape handler keys off
      // allowBackgroundClose, and there is no focus-target plumbing. Forwarding
      // them would be a real behaviour change wearing the clothes of a bug fix.
      // className and returnFocusTo ARE forwarded; see Modal.prototype.open.
      focusElement: options.focusElement || null,
      className: options.className || "",
      returnFocusTo: options.returnFocusTo || null,
      onBeforeFocusRestore: options.onBeforeFocusRestore || null,
      onOpen: options.onOpen || null,
      onClose: options.onClose || null,
      onBeforeClose: options.onBeforeClose || null,
    };

    this.modal = null;
    this.isOpen = false;
    this.previousActiveElement = null;
    this._resolvePromise = null;

    logInfo(`Legacy Modal instance created with ID: ${this.options.id}`);
  }

  Modal.prototype.open = function (callback) {
    if (this.isOpen) {
      logWarn("Modal is already open");
      return this;
    }

    // Use new system under the hood
    const config = {
      title: this.options.title,
      content: this.options.content,
      size: this.options.size,
      className: this.options.className,
      returnFocusTo: this.options.returnFocusTo,
      onBeforeFocusRestore: this.options.onBeforeFocusRestore,
      options: {
        allowBackgroundClose: this.options.closeOnOverlayClick,
      },
    };

    modalManager.show(config).then((result) => {
      this.isOpen = false;
      if (typeof this.options.onClose === "function") {
        this.options.onClose(this);
      }
      if (callback) callback(this);
    });

    this.isOpen = true;
    this.modal = modalManager.getCurrentModal();

    if (typeof this.options.onOpen === "function") {
      this.options.onOpen(this);
    }

    return this;
  };

  Modal.prototype.close = function (callback) {
    if (!this.isOpen) {
      logWarn("Modal is not open");
      if (callback) callback(this);
      return this;
    }

    let canClose = true;
    if (typeof this.options.onBeforeClose === "function") {
      canClose = this.options.onBeforeClose(this) !== false;
    }

    if (!canClose) {
      logDebug("Modal close prevented by onBeforeClose callback");
      if (callback) callback(this);
      return this;
    }

    // ---------------------------------------------------------------------
    // Close THIS modal, not merely the stack top.
    // (Added 10 July 2026.) Modal.prototype.close() historically closed
    // modalManager.getCurrentModalId() — the top of the stack — on the
    // assumption that the instance calling close() was always the topmost
    // modal. That breaks when a confirm/alert is opened OVER a modal and then
    // dismissed: on the default animated path the child modal lingers on the
    // stack for ~200ms (its finishClose is deferred by setTimeout), so a
    // parent that calls close() during that window closes the already-closing
    // child and leaves itself open. Observed in the session-manager and
    // image-manager delete-to-empty flows.
    //
    // Fix: prefer this instance's own modal id (this.modal.id, stamped in
    // createModal()); fall back to the stack top only when this.modal is
    // absent (a never-opened instance — already filtered by the isOpen guard
    // above, so the fallback is effectively unreachable in production and
    // preserves the exact legacy behaviour if it ever is).
    //
    // To revert: replace the line below with
    //   const modalId = modalManager.getCurrentModalId();
    // and delete this comment. No other code changed for this fix.
    // ---------------------------------------------------------------------
    const modalId = this.modal?.id || modalManager.getCurrentModalId();
    if (modalId) {
      modalManager.close(modalId);
    }

    if (callback) {
      callback(this);
    }

    return this;
  };

  // =========================================================================
  // THE REBUILD FOCUS CONTRACT (parcel FIX-5b, 22 August 2026)
  // =========================================================================
  // setContent below replaces .universal-modal-body wholesale, and consumers
  // that also rebuild a footer replace that too. Neither does anything about
  // focus. So a person standing on a control inside the modal has that control
  // destroyed under them, and focus falls to the document.
  //
  // MEASURED (FIX-5a, 22 August 2026, headless, pinned chromium-1223) on the
  // MathPix AI enhancer error journey, by activeElement IDENTITY at each step:
  //   baseline, Start Enhancement focused    -> button:Start Enhancement
  //   before updateFooterButtons(processing) -> button:Start Enhancement
  //   after  updateFooterButtons(processing) -> BODY, button gone from the DOM
  //   after  showError                       -> dialog element, and it stays
  // Two things that measurement settled, both of which had been assumed wrong:
  //   - The destroying call is the FOOTER rebuild at the START of the run, not
  //     setContent inside showError. The control the person was standing on
  //     lived in the footer, which setContent never touches.
  //   - The resting place here was the dialog element, not document.body. The
  //     BODY reading is the synchronous moment after innerHTML, before the
  //     browser fixup runs. A HEADED run with a real keypress read document.body
  //     at rest, and that discrepancy is UNRESOLVED — it rides the checkpoint
  //     listen for this parcel. Do not quote either as settled.
  // Either way the person is outside a dialog that still covers the page, and
  // NVDA announced "Accessibility tools document" mid-journey.
  //
  // WHY THE CAPTURE IS A SEPARATE CALL. After the rebuild, activeElement is the
  // dialog or the body in BOTH the case we must repair (focus was inside and was
  // destroyed) and the case we must not touch (focus was never in this modal).
  // Those two are indistinguishable after the fact, so the question has to be
  // asked BEFORE. Two calls, each doing one honest thing, beats one call that
  // guesses. The capture lives here rather than in the caller so the container
  // boundary is decided in one place and no consumer can get it wrong.
  const UNIVERSAL_MODAL_REBUILD_ANNOUNCE_SETTLE_MS = 1000;
  // ^ THE SETTLE, and it is the CALLER who applies it — see the JSDoc below.
  //
  // Started at 1000 ms in the REMOVE_ANNOUNCE_SETTLE_MS precedent
  // (mathpix-image-manager-ui.js), which was measured against a reader
  // re-orienting after a dialog-scale change — the same failure mode this
  // contract creates, because landing focus immediately before a polite write
  // is exactly the window in which g-5 and g-8 lost their announcements.
  //
  // WARNING — ONE READER, ONE MACHINE, ONE DATE, AND BORROWED RATHER THAN
  // MEASURED HERE. The lower bound is NOT bracketed: nothing between 0 and this
  // value has been tested on THIS journey, so it is a starting value, not a
  // threshold. Tune it only from a listen against this contract. And never read
  // a passing guard row as evidence anybody heard anything — the rows assert
  // that the delay was scheduled, which is a different claim.

  /**
   * Record where focus is BEFORE the caller rebuilds this modal.
   *
   * Ask this immediately before setContent or a footer rebuild, and hand the
   * result to restoreFocusAfterRebuild once the new DOM is in place.
   *
   * The boundary is the dialog element, not .universal-modal-container, so a
   * focus already resting on the dialog itself counts as inside.
   *
   * @returns {{wasInside: boolean, previous: (Element|null)}} an opaque context
   */
  Modal.prototype.captureFocusContext = function () {
    const previous = document.activeElement || null;
    const wasInside = !!(this.modal && previous && this.modal.contains(previous));
    logDebug(
      `captureFocusContext: wasInside=${wasInside}, previous=${
        previous ? previous.tagName.toLowerCase() : "(none)"
      }`,
    );
    return { wasInside, previous };
  };

  /**
   * Put focus back inside this modal after its content has been rebuilt.
   *
   * WHAT IT DOES. If the captured context says focus was inside this modal, it
   * focuses `target` and VERIFIES by identity that activeElement really is that
   * element — per F-0/F-1, a focus call on a target inside a hidden or inert
   * ancestor is a SILENT no-op, and a proxy check cannot tell the difference.
   * Where the target refuses focus it falls back to the dialog element, which is
   * natively focusable with no attribute, identity-checks that too, and logs a
   * warning either way so a silent no-op cannot pass as a landing.
   *
   * WHAT IT NEVER DOES, and each of these is deliberate:
   *   - It never steals focus from outside. If the captured context says focus
   *     was not inside this modal, it does nothing at all and returns null. A
   *     person working elsewhere on the page is not dragged into a dialog.
   *   - It never mutates the target. If a target needs tabindex="-1" to be
   *     focusable, the CALLER puts it in its own markup. A helper that quietly
   *     adds attributes makes the caller markup lie about what is focusable.
   *   - It never announces. Deferral stays with the caller so this contract
   *     does exactly one job.
   *
   * THE DROP WINDOW, and why a caller that announces must defer. Landing focus
   * is a focus change, and a polite write landing within roughly ten
   * milliseconds of one has been measured lost — the reader is still working
   * through the context change and never speaks it. So a caller that both
   * rebuilds and announces should schedule its announcement
   * UNIVERSAL_MODAL_REBUILD_ANNOUNCE_SETTLE_MS after this call rather than
   * beside it. Read the constant from the facade; do not copy the number.
   *
   * @param {{wasInside: boolean}} context from captureFocusContext
   * @param {Element|null} target where focus should land
   * @param {{label?: string}} [options] label used only in logs
   * @returns {Element|null} what actually took focus, verified, or null
   */
  Modal.prototype.restoreFocusAfterRebuild = function (
    context,
    target,
    options,
  ) {
    const label = (options && options.label) || "modal rebuild";

    if (!context || context.wasInside !== true) {
      logDebug(
        `restoreFocusAfterRebuild (${label}): focus was not inside this modal, leaving it where it is`,
      );
      return null;
    }

    if (!this.modal) {
      logWarn(
        `restoreFocusAfterRebuild (${label}): no modal element, cannot land focus`,
      );
      return null;
    }

    if (target && typeof target.focus === "function") {
      target.focus();
      if (document.activeElement === target) {
        logDebug(`restoreFocusAfterRebuild (${label}): landed on the target`);
        return target;
      }
      logWarn(
        `restoreFocusAfterRebuild (${label}): focus on the target was a SILENT NO-OP, falling back to the dialog`,
      );
    } else {
      logWarn(
        `restoreFocusAfterRebuild (${label}): no usable target, falling back to the dialog`,
      );
    }

    this.modal.focus();
    if (document.activeElement === this.modal) {
      logWarn(`restoreFocusAfterRebuild (${label}): landed on the dialog`);
      return this.modal;
    }

    logWarn(
      `restoreFocusAfterRebuild (${label}): the target AND the dialog fallback were both silent no-ops, focus is loose`,
    );
    return null;
  };

  Modal.prototype.setContent = function (content) {
    if (!this.modal) {
      logWarn("Cannot set content: modal not created yet");
      return this;
    }

    const bodyElement = this.modal.querySelector(".universal-modal-body");
    if (bodyElement) {
      bodyElement.innerHTML = content;
      // RE-DECIDED, not merely re-asserted (parcel UM-1). This call replaces the
      // body's CHILDREN and never the element, so the derived id survives and a
      // pointer cannot go stale — but the new children may be rich where the old
      // were simple, or empty where they were not, and a description that was
      // right before the rebuild can be wrong after it.
      applyBodyDescription(this.modal, bodyElement);
      // RE-DECIDED HERE TOO, and for a sharper reason than the body's (parcel
      // SC-2). The body ELEMENT survives this write and a marked message does
      // NOT: these children are new, so a message pointer left standing from
      // before the rebuild would address an element that has gone. Withdrawing
      // it is part of the same decision as setting it.
      applyMessageDescription(this.modal, bodyElement);
      logDebug("Modal content updated");
    }
    return this;
  };

  Modal.prototype.setTitle = function (title) {
    if (!this.modal) {
      logWarn("Cannot set title: modal not created yet");
      return this;
    }

    const titleElement = this.modal.querySelector(".universal-modal-heading");
    if (titleElement) {
      titleElement.textContent = title;
      logDebug("Modal title updated");
    }
    return this;
  };

  Modal.prototype.destroy = function () {
    if (this.isOpen) {
      this.close();
    }

    this.modal = null;
    logInfo("Modal destroyed and cleaned up");
    return this;
  };

  // ====== PUBLIC API METHODS (NEW STYLE) ======

  function show(config) {
    return modalManager.show(config);
  }

  function alert(message, options = {}) {
    return show({
      title: options.title || "Alert",
      content: message,
      type: options.type || "info",
      size: options.size || "small",
      template: "alert",
      options: { allowBackgroundClose: false, ...options },
    });
  }

  /**
   * The second argument of `confirm()` where a caller passed a plain STRING.
   *
   * PARCEL FB-1, 19 September 2026 — CL-1 finding B. `confirm(message, options)`
   * reads `options.title`. Three call sites in files `tools.html` loads pass a
   * plain string instead, so `"High Cost Warning".title` is `undefined`, the
   * literal fallback wins, and every one of those dialogues announces its
   * accessible NAME as the single word `Confirm`. Matthew heard it at SC-3
   * sitting 2 as "heading level 1 Confirm" on the spend-approval dialogue, and
   * the two high-cost asks in a row are indistinguishable by name because of it.
   *
   * WHY A STRING IS ACCEPTED RATHER THAN THE THREE CALL SITES BEING EDITED.
   * A repair at the call sites leaves the trap armed for the next caller, and
   * the shape a caller reaches for is the one `window.safeConfirm` and
   * `FileHandler.safeConfirm` both already document — `(message, title)`. Every
   * caller enumerated in the tree that passes a string means it as a TITLE, so
   * there is no shape to collide with; a string is not an options object and
   * `typeof` separates them outright.
   *
   * IT ALSO CLOSES A SECOND FAULT NOBODY HAD NAMED. `{ ...options }` over a
   * string spreads its CHARACTERS, so `"High Cost Warning"` handed the manager
   * seventeen indexed keys as modal options. Normalising first means a string
   * can no longer reach the spread at all.
   *
   * @param {Object|string|null|undefined} options the second argument as passed
   * @param {Object} [extraOptions] a third argument, where a caller used the
   *   `(message, title, options)` shape
   * @returns {Object} always an options object, never a string
   */
  function normaliseConfirmOptions(options, extraOptions) {
    if (typeof options === "string") {
      // The explicit title wins over any `title` inside the third argument,
      // because the caller named it in the position reserved for it.
      return { ...(extraOptions || {}), title: options };
    }
    return options || {};
  }

  /**
   * A CONFIRMATION DIALOGUE CANNOT BE DISMISSED WITHOUT AN ANSWER.
   *
   * DC1_CONFIRM_DISMISSAL — parcel DC-1, 22 September 2026. Matthew's rule of
   * 18 September 2026, recorded beside the legacy `Modal` constructor below for
   * `window.safeConfirm`, EXTENDED BY HIM ON 22 SEPTEMBER 2026 to cover
   * `UniversalModal.confirm`: on a DECISION dialogue Escape must not close it,
   * because an ambiguous dismissal could be read as an answer.
   *
   * WHY, AND IT IS NOT A TIDINESS ARGUMENT. `close(modalId, result)` resolves
   * the promise with whatever the route hands it, so this dialogue used to
   * resolve FIVE values: `true` for OK, `false` for Cancel, and the STRINGS
   * `"close"` (the close cross, announced *Close modal dialog*), `"escape"` and
   * `"background"`. Every caller in the tree is written `if (result)`, and a
   * non-empty string is truthy — so THREE of the five dismissals took the same
   * branch as OK. Measured 22 September 2026 by driving each route and reading
   * what it resolved:
   *
   *   - on `RecoveryStrategies.tokenRefresh` (*Session Expired*) and
   *     `.domRefresh` (*Interface Issue*), a trusted Escape press, two of them,
   *     or a backdrop click each RELOADED THE PAGE. Not inferred from the
   *     `if (refresh) window.location.reload()` line — the reload was observed,
   *     through a per-load token that the reload wiped.
   *   - on the first high-cost ask, each of those three ADVANCED TO THE SECOND
   *     ASK instead of cancelling, observed as a new dialogue id appearing.
   *   - `"background"` was a FIFTH route nobody had named. CL-1 finding C
   *     enumerated four.
   *
   * THE MECHANISM IS THE ONE `window.safeConfirm` ALREADY USES, deliberately
   * rather than a second one: `allowBackgroundClose: false`. One key drives all
   * three behaviours, because `createHeader` takes its `showClose` argument from
   * it, the manager's global Escape handler gates on it, and `open()`'s backdrop
   * listener is only attached when it is not false. So there is no close cross
   * to press, Escape is ignored, and a backdrop click does nothing — leaving OK
   * and Cancel as the only routes, and `true`/`false` as the only values.
   *
   * IT IS FORCED AFTER THE SPREAD, not before. A caller passing
   * `allowBackgroundClose: true` would otherwise reinstate all three routes,
   * which is exactly the trap FB-1 found in the old `{ ...options }` over a
   * string. Nothing in the tree passes that key to `confirm`, so this narrows no
   * caller — enumerated 22 September 2026: six call sites, three of them in
   * `js/modal-integration-examples.js`, which no page references.
   *
   * ESCAPE SURVIVES TWO CONSECUTIVE PRESSES, MEASURED AND NOT ARGUED. Current
   * Chromium can close a dialog on a second close signal arriving with no user
   * activation in between, so one press proving nothing about two is a real
   * possibility rather than a pedantic one. Driven with TRUSTED key presses —
   * Group 11's synthetic `KeyboardEvent` drives no default action and therefore
   * says nothing about the native `<dialog>` cancel path — `safeConfirm` held
   * open and unsettled after both, with Cancel settling `false` on the same
   * dialogue afterwards as the positive control.
   *
   * NOT CHANGED, and each is a deliberate boundary: `alert`, `prompt`, `custom`
   * and `create` keep the behaviour they had, the `confirm` TEMPLATE's own
   * `allowBackgroundClose: true` is left alone so `create({ template:
   * "confirm" })` is untouched, and no title, body, button label or focus order
   * moves. The header is `display: flex` with the heading at `flex: 1`, so
   * removing the cross cannot shift the title.
   *
   * @param {string} message the question
   * @param {Object|string} [options] options, or a plain string title
   * @param {Object} [extraOptions] a third argument, for `(message, title, options)`
   * @returns {Promise<boolean>} `true` for OK, `false` for Cancel, nothing else
   */
  function confirm(message, options = {}, extraOptions) {
    const settings = normaliseConfirmOptions(options, extraOptions);

    return show({
      title: settings.title || "Confirm",
      content: message,
      type: settings.type || "confirmation",
      size: settings.size || "medium",
      template: "confirm",
      options: { ...settings, allowBackgroundClose: false },
    });
  }

  function prompt(message, options = {}) {
    return show({
      title: options.title || "Input Required",
      content: message,
      type: options.type || "info",
      size: options.size || "medium",
      template: "prompt",
      options: { allowBackgroundClose: true, ...options },
    });
  }

  function custom(content, options = {}) {
    return show({
      title: options.title || "Modal",
      content: content,
      type: options.type || "info",
      size: options.size || "medium",
      buttons: options.buttons || [],
      options: options,
    });
  }

  // ====== LEGACY API METHODS (BACKWARD COMPATIBILITY) ======

  /**
   * Legacy showAlert - matches old signature: showAlert(title, message, options)
   */
  function showAlert(title, message, options) {
    options = options || {};

    return new Promise(function (resolve) {
      const modal = new Modal({
        title: title,
        content: `<div class="universal-alert-content"><p>${escapeHtml(
          message,
        )}</p></div>`,
        size: options.size || "small",
        className: options.className || "universal-alert",
        closeOnOverlayClick: options.closeOnOverlayClick !== false,
        closeOnEscape: options.closeOnEscape !== false,
        onClose: function (modalInstance) {
          modalInstance.destroy();
          if (typeof options.onClose === "function") {
            options.onClose();
          }
          resolve(modalInstance);
        },
      });
      modal.open();
    });
  }

  /**
   * Legacy showConfirm - matches old signature: showConfirm(title, message, options)
   */
  function showConfirm(title, message, options) {
    options = options || {};
    const confirmText = options.confirmText || "Yes";
    const cancelText = options.cancelText || "No";

    return new Promise(function (resolve) {
      const content = `
        <div class="universal-confirm-content confirmation-content">
          <p ${MESSAGE_MARKER_ATTRIBUTE}>${escapeHtml(message)}</p>
          <div class="universal-confirm-actions confirmation-actions">
            <button type="button" class="universal-confirm-yes modal-confirm-yes" autofocus>${escapeHtml(
              confirmText,
            )}</button>
            <button type="button" class="universal-confirm-no modal-confirm-no">${escapeHtml(
              cancelText,
            )}</button>
          </div>
        </div>
      `;

      const modal = new Modal({
        title: title,
        content: content,
        size: options.size || "small",
        className: options.className || "universal-confirm",
        // FORWARDED 10 September 2026. Until now this literal named every
        // option it wanted and silently dropped the rest, so a caller reaching
        // here through window.safeConfirm(message, title, { returnFocusTo })
        // had its declaration discarded between the wrapper and the Modal —
        // measured on the fixture, where a declared target was ignored and the
        // journey landed identically with and without it. The Modal
        // constructor and Modal.prototype.open have accepted and forwarded
        // this key since 20 August 2026; only this hop was missing.
        //
        // NOTE the same gap remains in showAlert below, deliberately untouched:
        // an alert has no destructive .then to outlive, so nothing has yet
        // needed it, and widening two entry points on one journey's evidence is
        // how an unproven path gets shipped.
        returnFocusTo: options.returnFocusTo || null,
        closeOnOverlayClick: false,
        // A DEAD OPTION, and deliberately left dead. The Modal constructor
        // accepts `closeOnEscape` and never forwards it, and the manager's
        // Escape handler keys off `allowBackgroundClose`, which the line above
        // sets false — so Escape does not close this dialogue. The decision to
        // keep it that way, and the measurement behind it, are recorded beside
        // that constructor (parcel SC-2, 18 September 2026).
        closeOnEscape: true,
        onOpen: function (modalInstance) {
          const yesButton = modalInstance.modal.querySelector(
            ".universal-confirm-yes",
          );
          const noButton = modalInstance.modal.querySelector(
            ".universal-confirm-no",
          );

          yesButton.addEventListener("click", function () {
            modalInstance.close();
            resolve(true);
          });

          noButton.addEventListener("click", function () {
            modalInstance.close();
            resolve(false);
          });

          // RP-6: an optional details element, placed straight after the marked message and before the buttons.
          // The description still points at the message paragraph alone (applyMessageDescription ran at open), so
          // the details are read on arrowing and nothing is read twice. Anything but an Element is ignored.
          if (options.details instanceof Element) {
            const messageParagraph = modalInstance.modal.querySelector(
              `[${MESSAGE_MARKER_ATTRIBUTE}]`,
            );
            if (messageParagraph) messageParagraph.after(options.details);
          }
          if (typeof options.onOpen === "function") {
            options.onOpen(modalInstance);
          }
        },
        onClose: function (modalInstance) {
          modalInstance.destroy();
          if (typeof options.onClose === "function") {
            options.onClose();
          }
        },
        onBeforeClose: function () {
          setTimeout(() => resolve(false), 0);
          return true;
        },
      });

      modal.open();
    });
  }

  /**
   * Escape HTML to prevent XSS
   */
  function escapeHtml(text) {
    const div = document.createElement("div");
    div.textContent = text;
    return div.innerHTML;
  }

  /**
   * Fallback for when modal system isn't working
   */
  function fallbackToNative(message, type) {
    logWarn(`Falling back to native ${type} dialog`);

    if (window.UniversalNotifications) {
      window.UniversalNotifications.warning(
        `Modal system unavailable, using native ${type}`,
      );
    }

    if (type === "confirm") {
      return confirm(message);
    } else {
      alert(message);
    }
  }

  // ====== DEBUG FUNCTIONS (PRESERVED) ======

  function checkModalCompliance(modal) {
    if (!modal) return null;

    const compliance = {
      hasRole: modal.getAttribute("role") === "dialog",
      hasAriaModal: modal.getAttribute("aria-modal") === "true",
      // Read the effective tabIndex, not the attribute. A <dialog> reports
      // tabIndex === -1 natively with no attribute present, and UM-3 declined to
      // add one because trapFocus's selector includes
      // [tabindex]:not([tabindex="-1"]) — an attribute here would put the dialog
      // itself into the focus cycle. Requiring the attribute made isCompliant
      // unreachable for every modal this system creates.
      hasTabIndex: modal.tabIndex === -1,
      hasLabel:
        modal.hasAttribute("aria-label") ||
        modal.hasAttribute("aria-labelledby"),
      isDialogElement: modal.tagName.toLowerCase() === "dialog",

      labelSource: modal.hasAttribute("aria-label")
        ? "aria-label"
        : modal.hasAttribute("aria-labelledby")
          ? "aria-labelledby"
          : "none",
      labelValue: modal.hasAttribute("aria-label")
        ? modal.getAttribute("aria-label")
        : modal.hasAttribute("aria-labelledby")
          ? modal.getAttribute("aria-labelledby")
          : null,

      canReceiveFocus: (function () {
        try {
          const originalActiveElement = document.activeElement;
          modal.focus();
          const canFocus = document.activeElement === modal;
          if (originalActiveElement && originalActiveElement.focus) {
            originalActiveElement.focus();
          }
          return canFocus;
        } catch (error) {
          return false;
        }
      })(),

      get isCompliant() {
        return (
          this.hasRole &&
          this.hasAriaModal &&
          this.hasTabIndex &&
          this.hasLabel &&
          this.canReceiveFocus
        );
      },
    };

    return compliance;
  }

  function quickDiagnostic() {
    logInfo("🚀 Quick Modal Diagnostic");

    let modal = document.querySelector(".universal-modal[open], dialog[open]");

    if (!modal) {
      logInfo(
        "🔧 No modal currently open, creating test modal for diagnostic...",
      );

      const testModal = new Modal({
        title: "Diagnostic Test Modal",
        content: `
          <div>
            <p>This is a test modal for diagnostic purposes.</p>
            <button type="button" class="test-button">Test Button</button>
            <input type="text" placeholder="Test input" />
            <p>Use this modal to test focus management and accessibility.</p>
          </div>
        `,
        size: "medium",
        className: "diagnostic-test-modal",
        onClose: function () {
          logInfo("🔍 Diagnostic test modal closed");
        },
      });

      testModal.open();
      modal = testModal.modal;

      logInfo("✅ Test modal created for diagnostic. Modal ID:", modal.id);
    }

    const focusableElements = modal.querySelectorAll(
      'button, [href], input, select, textarea, [tabindex]:not([tabindex="-1"])',
    );
    const closeButtons = Array.from(focusableElements).filter(
      (el) =>
        el.classList.contains("modal-close-button") ||
        el.classList.contains("universal-modal-close"),
    );
    const compliance = checkModalCompliance(modal);

    logInfo(`✅ Modal found: ${modal.id}`);
    logInfo(`📊 Focusable elements: ${focusableElements.length}`);
    logInfo(`🔘 Close buttons: ${closeButtons.length}`);

    logInfo("🔍 Compliance Check:");
    logInfo(`  role="dialog": ${compliance.hasRole ? "✅" : "❌"}`);
    logInfo(`  aria-modal="true": ${compliance.hasAriaModal ? "✅" : "❌"}`);
    logInfo(`  tabindex="-1": ${compliance.hasTabIndex ? "✅" : "❌"}`);
    logInfo(
      `  Label (${compliance.labelSource}): ${
        compliance.hasLabel ? "✅" : "❌"
      }`,
    );
    logInfo(`  Can receive focus: ${compliance.canReceiveFocus ? "✅" : "❌"}`);
    logInfo(`  Overall compliant: ${compliance.isCompliant ? "✅" : "❌"}`);

    if (!compliance.isCompliant) {
      logWarn("❌ Modal does not meet standards!");
    }

    if (closeButtons.length === 0) {
      logError("❌ No close button detected!");
    } else {
      logInfo("✅ Close button(s) detected and focusable");
    }

    return {
      modalExists: true,
      focusableCount: focusableElements.length,
      closeButtonCount: closeButtons.length,
      compliance: compliance,
      elements: Array.from(focusableElements),
      modal: modal,
    };
  }

  function testModal() {
    logInfo("🧪 Testing modal...");

    const testModal = new Modal({
      title: "Test Modal",
      content: `
        <div>
          <p>This modal demonstrates proper functionality:</p>
          <ul>
            <li>✅ Focus management</li>
            <li>✅ Tab cycling</li>
            <li>✅ Escape key support</li>
            <li>✅ Focus return</li>
          </ul>
          <button type="button" class="test-btn-1">Button 1</button>
          <input type="text" placeholder="Test input" class="test-input">
          <button type="button" class="test-btn-2">Button 2</button>
        </div>
      `,
      size: "medium",
      className: "test-modal",
    });

    testModal.open();

    setTimeout(() => {
      const compliance = checkModalCompliance(testModal.modal);
      logInfo("📊 Test Modal Compliance:");
      logInfo(`  Overall compliant: ${compliance.isCompliant ? "✅" : "❌"}`);
    }, 200);
  }

  // Log module initialization
  logInfo("Universal Modal system initialized with backward compatibility");

  // ====== PUBLIC API ======
  return {
    // Core modal class (legacy)
    Modal: Modal,

    // Legacy convenience functions (old signatures)
    showAlert: showAlert, // showAlert(title, message, options)
    showConfirm: showConfirm, // showConfirm(title, message, options)

    // Direct constructor
    create: function (options) {
      return new Modal(options);
    },

    // New API methods
    show,
    alert, // alert(message, options) - title in options
    confirm, // confirm(message, options) - title in options
    prompt,
    custom,

    // Status methods
    isModalActive: () => modalManager.isModalActive(),
    getCurrentModal: () => modalManager.getCurrentModal(),
    getCurrentModalId: () => modalManager.getCurrentModalId(),

    // In-modal status methods
    showStatus: (message, type, options) => {
      const modalId = modalManager.getCurrentModalId();
      if (modalId)
        modalManager.showModalStatus(modalId, message, type, options);
    },
    hideStatus: () => {
      const modalId = modalManager.getCurrentModalId();
      if (modalId) modalManager.hideModalStatus(modalId);
    },
    updateStatus: (message, type, options) => {
      const modalId = modalManager.getCurrentModalId();
      if (modalId)
        modalManager.updateModalStatus(modalId, message, type, options);
    },

    // Utilities
    escapeHtml: escapeHtml,

    // The rebuild focus contract (parcel FIX-5b). The METHODS live on
    // Modal.prototype, so a consumer holding a modal instance calls them there;
    // only the settle is exported, because a caller that announces after a
    // rebuild has to schedule against it rather than copy the number. Guard rows
    // assert against THIS export, never against a literal.
    UNIVERSAL_MODAL_REBUILD_ANNOUNCE_SETTLE_MS,

    // Built-in debugging tools
    quickDiagnostic: quickDiagnostic,
    checkCompliance: checkModalCompliance,
    testModal: testModal,

    // Logging control
    setLogLevel: function (level) {
      // Implementation would go here
    },
  };
})();

// ====== GLOBAL INTEGRATION (PRESERVED) ======

// Export for environments that support it
if (typeof module !== "undefined" && module.exports) {
  module.exports = UniversalModal;
}

// For AMD (RequireJS) environments
if (typeof define === "function" && define.amd) {
  define(function () {
    return UniversalModal;
  });
}

// Make available globally
window.UniversalModal = UniversalModal;

// Convenient global shortcuts (preserved for compatibility)
window.modalAlert = UniversalModal.alert;
window.modalConfirm = UniversalModal.confirm;
window.showModal = UniversalModal.create;

// Safe wrapper functions (preserved)
window.safeConfirm = function (message, title = "Confirm", options = {}) {
  return new Promise(async function (resolve) {
    try {
      // Use legacy API signature for compatibility
      const result = await UniversalModal.showConfirm(title, message, options);
      resolve(result);
    } catch (error) {
      console.error("Modal confirm failed, falling back to native:", error);
      resolve(confirm(message));
    }
  });
};

window.safeAlert = function (message, title = "Alert", options = {}) {
  return new Promise(async function (resolve) {
    try {
      // Use legacy API signature for compatibility
      await UniversalModal.showAlert(title, message, options);
      resolve();
    } catch (error) {
      console.error("Modal alert failed, falling back to native:", error);
      alert(message);
      resolve();
    }
  });
};

// Debugging functions (preserved)
window.quickModalDiagnostic = UniversalModal.quickDiagnostic;
window.testModalFocus = UniversalModal.testModal;
window.checkModalCompliance = function () {
  let modal = document.querySelector(".universal-modal[open], dialog[open]");

  if (!modal) {
    console.log(
      "🔧 No modal currently open, creating test modal for compliance check...",
    );

    const testModal = new UniversalModal.Modal({
      title: "Compliance Test Modal",
      content: `
        <div>
          <p>This modal is being tested for compliance.</p>
          <button type="button" class="test-button">Test Button</button>
          <input type="text" placeholder="Test input" />
          <a href="#" onclick="event.preventDefault();">Test Link</a>
        </div>
      `,
      size: "medium",
      className: "compliance-test-modal",
    });

    testModal.open();
    modal = testModal.modal;

    console.log("✅ Test modal created for compliance check");
  }

  const compliance = UniversalModal.checkCompliance(modal);
  console.log("🔍 Compliance Report for:", modal.id);
  console.table(compliance);

  if (compliance.isCompliant) {
    console.log("✅ Modal is fully compliant!");
  } else {
    console.log("❌ Modal needs improvements for compliance");
  }

  return compliance;
};
