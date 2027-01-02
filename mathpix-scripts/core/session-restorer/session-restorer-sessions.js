// ─── MathPixSessionRestorer Sessions Mixin ───────────────────────────────────
// Session discovery, banners, recovery, visibility, image save warnings.
// Cache API image persistence moved to session-restorer-images.js
// Storage dashboard and session manager moved to session-restorer-session-manager.js
// Depends on: session-restorer-core.js
// ─────────────────────────────────────────────────────────────────────────────
(function () {
  "use strict";

  if (!window._SRShared) {
    console.error(
      "[SessionRestorer] session-restorer-core.js must load before session-restorer-sessions.js",
    );
    return;
  }

const { logError, logWarn, logInfo, logDebug, getIcon, RESTORER_CONFIG } =
    window._SRShared;
  const proto = MathPixSessionRestorer.prototype;

  // Lazy-diff threshold: if total diffable versions (localStorage + ZIP edits) is at or
  // below this number, compute all diffs eagerly on banner open for instant previews.
  // Above this number, diffs are computed on demand when the user selects an option.
  const EAGER_DIFF_THRESHOLD = 6;

  // FI-29i: key prefix every resumed-session entry carries, and the warning raised
  // when another tab writes an entry for the same source as this tab's open session.
  const SESSION_STORAGE_PREFIX = "mathpix-resume-session-";
  // FI-29k: the presence entry; not a session key, so no session scan reads it.
  const PRESENCE_STORAGE_KEY = "mathpix-resume-presence";
  const PRESENCE_MIN_INTERVAL_MS = 5000;
  // FI-29n: a presence entry is a HELLO (written by a tab after it restores, answered
  // once) or a REPLY (never answered, so there is no ping loop). An entry with no
  // kind, as FI-29k wrote, counts as a reply.
  const PRESENCE_KIND = Object.freeze({ HELLO: "hello", REPLY: "reply" });
  // FI-29l: the warning waits until the shared polite region has been quiet this long
  // (the restore's own line sits 30 to 37 ms ahead of it), and never longer than the cap.
  const SHARED_ANNOUNCE_REGION_ID = "a11y-sr-announce";
  const ANNOUNCE_QUIET_MS = 1500;
  const ANNOUNCE_MAX_WAIT_MS = 8000;
  // FI-30: the two events that release a held other-tab warning.
  const VISIBILITY_CHANGE_EVENT = "visibilitychange";
  const WINDOW_FOCUS_EVENT = "focus";
  // FI-30b: the two input events that also release a held warning (a person using this tab).
  const KEYDOWN_EVENT = "keydown";
  const POINTERDOWN_EVENT = "pointerdown";
  // FI-30b: which tab this is. ACTED = the tab that just restored (it heard a REPLY, or
  // an entry with no kind); OTHER = the tab that already held the session (it heard a
  // HELLO or a session-key write).
  const WARNING_ROLE = Object.freeze({ ACTED: "acted", OTHER: "other" });
  const OTHER_TAB_WARNING =
    "This session is also open in another browser tab. Changes made in the two tabs are not combined, and the tab that saves last is the one you get back when you reopen the ZIP. Close one tab, or download a ZIP from the tab you want to keep.";

  /**
   * FI-29i: a `storage` event fires only in OTHER tabs, never in the writer. When
   * another tab writes a session entry for the same source as the session open in
   * this tab, warn once per page load. The toast is the only voice (it announces
   * through the shared announcer); a region write beside it would speak twice.
   * @param {StorageEvent} event
   * @private
   */
  proto.handleOtherTabSessionWrite = function (event) {
    if (!event || typeof event.key !== "string" || !event.newValue) return;
    const isSessionWrite = event.key.startsWith(SESSION_STORAGE_PREFIX);
    const isPresenceWrite = event.key === PRESENCE_STORAGE_KEY;
    if (!isSessionWrite && !isPresenceWrite) return;

    // Only while a resumed session is open in this tab
    const ownName = this.restoredSession?.source?.filename;
    if (!ownName) return;
    const ownBase = ownName.replace(/\.[^/.]+$/, "");
    // No own-key skip: a storage event never fires for this tab's own writes, and a
    // tab that reopened the session adopts the OTHER tab's key (FI-29i probe), so a
    // write to this tab's key from elsewhere is exactly the case to warn about.

    let stored;
    try {
      stored = JSON.parse(event.newValue);
    } catch (e) {
      return;
    }

    // Same comparison as checkForMatchingSessions: base name, extension dropped
    const storedName = isPresenceWrite
      ? stored?.base
      : stored?.sourceFileName || stored?.sourceFilename;
    const storedBase = String(storedName || "").replace(/\.[^/.]+$/, "");
    if (!storedBase || storedBase !== ownBase) return;

    // FI-29k: tell the tab that wrote, which is the one the person is looking at.
    // FI-29n: a HELLO is answered once, the same way. A reply, or an entry with no
    // kind, is never answered, so there is no ping loop.
    const isHello = isPresenceWrite && stored?.kind === PRESENCE_KIND.HELLO;
    if (isSessionWrite || isHello) this._announcePresence(ownBase);

    // FI-30b: a REPLY (or an entry with no kind) means this tab just restored, so the
    // person acted here. A HELLO or a session write means the other tab restored.
    const role = isSessionWrite || isHello ? WARNING_ROLE.OTHER : WARNING_ROLE.ACTED;
    this._raiseOtherTabWarning(role);
  };

  /**
   * FI-29n: say hello after a restore that saved no session entry. A restore that
   * auto-applies an edit stored on an earlier page load writes no session key, so
   * the other tab never hears it. Sent once the shared polite region has been
   * quiet, so the other tab's reply cannot beat this tab's own restore line.
   * @private
   */
  proto._sendPresenceHello = function () {
    const ownName = this.restoredSession?.source?.filename;
    if (!ownName) return;
    const base = ownName.replace(/\.[^/.]+$/, "");
    this._whenAnnouncerQuiet(() => this._writePresence(base, PRESENCE_KIND.HELLO));
  };

  /**
   * FI-29n: the one place the presence entry is written.
   * @param {string} base - this tab's document base name
   * @param {string} kind - a PRESENCE_KIND value
   * @private
   */
  proto._writePresence = function (base, kind) {
    try {
      localStorage.setItem(PRESENCE_STORAGE_KEY, JSON.stringify({ base, ts: Date.now(), kind }));
    } catch (e) {
      logWarn("Could not write the tab presence entry:", e);
    }
  };

  /**
   * FI-29k: write one small presence entry so the tab that wrote the session hears
   * that this tab holds the same document. Throttled so a run of saves makes one.
   * @param {string} base - this tab's document base name
   * @private
   */
  proto._announcePresence = function (base) {
    const now = Date.now();
    if (this._presenceWrittenAt && now - this._presenceWrittenAt < PRESENCE_MIN_INTERVAL_MS) return;
    this._presenceWrittenAt = now;
    this._writePresence(base, PRESENCE_KIND.REPLY);
  };

  /**
   * FI-29l: run `callback` once the shared polite announcer region has had no write
   * for ANNOUNCE_QUIET_MS, or after ANNOUNCE_MAX_WAIT_MS at the latest. Any write
   * (the restore's own line, a clear) starts the quiet period again.
   * @param {Function} callback
   * @private
   */
  proto._whenAnnouncerQuiet = function (callback) {
    const region = document.getElementById(SHARED_ANNOUNCE_REGION_ID);
    let quietTimer = null;
    let observer = null;
    let done = false;

    const finish = () => {
      if (done) return;
      done = true;
      clearTimeout(quietTimer);
      clearTimeout(capTimer);
      if (observer) observer.disconnect();
      callback();
    };
    const arm = () => {
      clearTimeout(quietTimer);
      quietTimer = setTimeout(finish, ANNOUNCE_QUIET_MS);
    };

    const capTimer = setTimeout(finish, ANNOUNCE_MAX_WAIT_MS);
    if (region && typeof MutationObserver === "function") {
      observer = new MutationObserver(arm);
      observer.observe(region, { childList: true, characterData: true, subtree: true });
    }
    arm();
  };

  /**
   * FI-29k: raise the other-tab warning once per page load, and not while this tab
   * is hidden (a toast raised in a background tab is not read when the person
   * returns): wait for the tab to become visible, then raise it.
   * FI-30: and not while this tab's window lacks focus. Two visible tabs in two
   * windows each raised it and it was spoken twice; only the tab the person is in
   * (visible and focused) raises it, and the other holds until it gains focus.
   * FI-30b: on a browser where every window reports focus, focus cannot tell the two
   * tabs apart. The presence exchange can: the tab that heard a REPLY just restored
   * (WARNING_ROLE.ACTED) and raises as above; the tab that heard a HELLO or a session
   * write (WARNING_ROLE.OTHER) holds until the person uses it (a key or pointer press
   * here, a window focus, or the tab becoming visible), then raises.
   * @param {string} [role] - a WARNING_ROLE value; no value counts as ACTED
   * @private
   */
  proto._raiseOtherTabWarning = function (role = WARNING_ROLE.ACTED) {
    if (this._otherTabWarned) return;
    this._otherTabWarned = true;

    // FI-29l: the tab in front is told while its own restore line is being written,
    // 30 to 37 ms behind it in the same polite region, and a listen heard only the
    // restore line. Raise the warning only once the shared region has been quiet.
    const raise = () =>
      this._whenAnnouncerQuiet(() => {
        if (typeof window.notifyWarning === "function") {
          window.notifyWarning(OTHER_TAB_WARNING, { duration: 0 });
        } else {
          logWarn("notifyWarning unavailable: other-tab warning logged only");
        }
      });

    // FI-30: ready means visible AND this window has focus.
    const isReady = () => document.visibilityState !== "hidden" && document.hasFocus();

    if (role === WARNING_ROLE.OTHER) {
      // FI-30b: hold until the person uses this tab. Every listener is removed on release.
      const release = () => {
        document.removeEventListener(VISIBILITY_CHANGE_EVENT, onVisibility);
        window.removeEventListener(WINDOW_FOCUS_EVENT, release);
        document.removeEventListener(KEYDOWN_EVENT, release, true);
        document.removeEventListener(POINTERDOWN_EVENT, release, true);
        raise();
      };
      const onVisibility = () => {
        if (document.visibilityState !== "hidden") release();
      };
      document.addEventListener(VISIBILITY_CHANGE_EVENT, onVisibility);
      window.addEventListener(WINDOW_FOCUS_EVENT, release);
      document.addEventListener(KEYDOWN_EVENT, release, true);
      document.addEventListener(POINTERDOWN_EVENT, release, true);
      return;
    }

    if (isReady()) {
      raise();
      return;
    }
    const onReady = () => {
      if (!isReady()) return;
      document.removeEventListener(VISIBILITY_CHANGE_EVENT, onReady);
      window.removeEventListener(WINDOW_FOCUS_EVENT, onReady);
      raise();
    };
    document.addEventListener(VISIBILITY_CHANGE_EVENT, onReady);
    window.addEventListener(WINDOW_FOCUS_EVENT, onReady);
  };

  // =========================================================================
  // MODE VISIBILITY
  // =========================================================================

  /**
   * Show the resume mode interface
   */
  proto.show = function () {
    logDebug("Showing resume mode");

    if (!this.isInitialised) {
      this.initialise();
    }

    if (this.elements.container) {
      this.elements.container.style.display = "";
    }

    // Reset to upload state if no active session
    if (!this.restoredSession) {
      this.resetToUploadState();
    }

    // Update storage dashboard (Phase 9 Feature 1A)
    this.updateStorageDashboard();
  };

  /**
   * F-O self-heal: coerce a stored MMD field to a usable string, or null.
   *
   * Stored session fields (original/baseline/current) must be strings. The F-O
   * bug wrote empty objects {} into original/baseline (an un-awaited async
   * getMMDForAPI serialised by JSON.stringify). Because {} is truthy, the
   * historical `field || fallback` guards did NOT rescue it — a corrupt {}
   * passed straight through and later threw in computeDiff (`{}.split` is not a
   * function). Treating any non-string as absent (null) lets the existing
   * `|| fallback` chains heal such sessions: an empty string still falls
   * through to the fallback exactly as before, and a corrupt {} now does too.
   *
   * This heals sessions already corrupted on disk from before the encoder fix;
   * it is a read-time guard only, not a localStorage rewrite migration.
   *
   * @param {*} value - Raw value read from a parsed localStorage session
   * @returns {string|null} The value if it is a string, otherwise null
   * @private
   */
  proto._coerceStoredMMDField = function (value) {
    return typeof value === "string" ? value : null;
  };

  /**
   * Check for existing localStorage sessions matching the uploaded ZIP
   * Called after ZIP parsing to offer recovery of unsaved edits
   * Returns ALL matching sessions sorted by lastModified (newest first)
   * @param {string} sourceFilename - Filename from the uploaded ZIP
   * @returns {Array} Array of matching sessions, or empty array
   * @private
   */
  proto.checkForMatchingSessions = function (sourceFilename) {
    if (!sourceFilename) return [];

    logDebug("Checking for matching localStorage sessions:", sourceFilename);

    try {
      const keys = Object.keys(localStorage).filter((k) =>
        k.startsWith("mathpix-resume-session"),
      );

      const uploadedBaseName = sourceFilename.replace(/\.[^/.]+$/, "");
      const matchingSessions = [];

      for (const key of keys) {
        try {
          const data = JSON.parse(localStorage.getItem(key));

          // Handle both property name variants for backwards compatibility
          const storedName = data?.sourceFileName || data?.sourceFilename || "";
          const storedBaseName = storedName.replace(/\.[^/.]+$/, "");

          if (
            storedBaseName &&
            storedBaseName === uploadedBaseName &&
            data.current
          ) {
            matchingSessions.push({
              key,
              data,
              lastModified: data.lastModified || 0,
              contentLength: data.current?.length || 0,
            });
          }
        } catch (e) {
          logDebug("Skipping invalid localStorage entry:", key);
        }
      }

      // Sort by lastModified descending (newest first)
      matchingSessions.sort((a, b) => b.lastModified - a.lastModified);

      // Deduplicate sessions with identical content (keeps newest of each)
      const dedupedSessions = this.deduplicateSessions(matchingSessions);

      // Filter out sessions where user made no changes (current === baseline)
      // This catches sessions where user loaded but didn't edit, regardless of
      // minor whitespace differences between ZIP original and stored baseline
      const sessionsWithChanges = dedupedSessions.filter((session) => {
        const current = session.data?.current || "";
        // F-O: coerce so a corrupt {} baseline is treated as absent, not as a
        // truthy bogus value (which would wrongly mark a no-edit session as edited).
        const baseline = this._coerceStoredMMDField(session.data?.baseline) || "";

        // If no baseline stored, keep the session (older format)
        if (!baseline) return true;

        // Filter out if current equals baseline (no user edits made)
        if (current !== baseline) return true;

        // QZ-33b: unless only the practice quiz changed (a different saved quiz is an edit)
        if (this._quizEditsDiffer?.(session.data) === true) return true;
        // NS-1: and a saved list of notes that differs from the archive's
        if (this._notesEditsDiffer?.(session.data) === true) return true;

        // VS-3d-2: unless the version changed only on the registry side (a
        // decorative tick, a description edit). Compared with the ARCHIVE's
        // registry as restoreSession held it, never the live registry, which
        // a re-show may have changed. No held key: today's drop.
        if (typeof this._archiveSnapshotKey !== "string") return false;
        // S6-1f: only an authored registry difference keeps it (B-D1a)
        return this._registryEditsDiffer(session.data) === true;
      });

      const filteredCount = dedupedSessions.length - sessionsWithChanges.length;

      logInfo(
        `Found ${sessionsWithChanges.length} localStorage session(s) with actual changes` +
          (filteredCount > 0
            ? ` (filtered ${filteredCount} with no edits)`
            : "") +
          (dedupedSessions.length !== matchingSessions.length
            ? ` (${matchingSessions.length} total before deduplication)`
            : ""),
      );
      return sessionsWithChanges;
    } catch (error) {
      logWarn("Error checking for matching sessions:", error);
      return [];
    }
  };

  /**
   * A stored session's registry snapshot as a comparable string (VS-3d), or an
   * empty string when the session has none. The chooser's dedupe and the
   * upload filter compare these, so a registry-only change is a change.
   * @param {Object} data - stored session data
   * @returns {string}
   * @private
   */
  proto._registrySnapshotKey = function (data) {
    let snapshot = data?.registrySnapshot;
    if (snapshot === undefined || snapshot === null) return "";
    try {
      if (typeof snapshot === "string") snapshot = JSON.parse(snapshot);
      if (!snapshot || !Array.isArray(snapshot.images)) return "";
      // Content-bearing fields only: metadata timestamps and the had-blob flags
      // can differ between two saves of one state and must not split a version.
      return JSON.stringify({
        images: snapshot.images.map((e) => {
          const row = [
            e.id, e.altText, e.altTextSource, e.title, e.titleSource,
            e.textInImage, e.textInImageSource, e.longDescription,
            e.longDescriptionSource, e.decorative, e.status, e.source,
          ];
          // FI-19a: the TikZ code is an authored field. A trailing slot, added
          // only when the entry has code, so a no-code key is byte-identical.
          if (typeof e.tikzSource === "string") row.push(e.tikzSource);
          return row;
        }),
        filenames: snapshot.filenames || {},
        // VS-3e: two versions that swap one picture differently differ here.
        swaps: snapshot.swaps || {},
      });
    } catch (error) {
      return "";
    }
  };

  /**
   * S6-1f (B-D1a): does a stored session's registry differ from the ARCHIVE's
   * (the held _archiveSnapshotKey) in anything a person authored? Alt text,
   * title, in-image text, long description (each with its source), decorative
   * and swaps are authored. Status, the entry source, filenames and which
   * pictures have bytes are not: a bigger or smaller picture set is not an
   * edit. An id on one side only counts only when it carries authored content.
   * @param {Object} data - stored session data
   * @returns {?boolean} null when either side has no comparable snapshot
   * @private
   */
  proto._registryEditsDiffer = function (data, againstKey = this._archiveSnapshotKey) {
    // Through proto, not this: a test borrows this method onto a stub (vs3d-10).
    const fields = proto._registryEditFields.call(this, data, againstKey);
    return fields === null ? null : fields.length > 0;
  };

  // DP-1: the authored fields as the person names them. Each pairs a value with
  // its source in the snapshot key's slice (altText, altTextSource, title, ...).
  const PICTURE_FIELD_GROUPS = Object.freeze([
    { name: "alt", slots: [0, 1] },
    { name: "caption", slots: [2, 3] },
    { name: "textInImage", slots: [4, 5] },
    { name: "longDescription", slots: [6, 7] },
    { name: "decorative", slots: [8] },
    { name: "tikzCode", slots: [9] }, // FI-19a: the key's trailing slot, see TIKZ_KEY_SLOT
  ]);
  const TIKZ_KEY_SLOT = 12; // id plus eleven fields in _registrySnapshotKey, then the code
  const UNREADABLE_FIELD = "unreadable";

  /**
   * DP-1: which authored fields differ between a stored session's registry and
   * the archive's. The list behind _registryEditsDiffer (its boolean is
   * length > 0, so every boolean caller behaves as before).
   * @param {Object} data - stored session data
   * @returns {?Array<{id: ?string, field: string}>} null when either side has no
   *   comparable snapshot; one entry per differing field per picture, plus one
   *   per differing swap. An unreadable snapshot is one entry named "unreadable".
   * @private
   */
  proto._registryEditFields = function (data, againstKey = this._archiveSnapshotKey) {
    const storedKey = this._registrySnapshotKey?.(data) ?? "";
    // CH-1: againstKey defaults to the archive's held key; the chooser passes the
    // live registry's key to find which stored copy is on screen.
    const archiveKey = againstKey;
    if (storedKey === "" || typeof archiveKey !== "string" || archiveKey === "") return null;
    if (storedKey === archiveKey) return [];
    const AUTHORED_FIELDS = 10; // id, then the nine authored fields; status and source follow
    const entries = (key) => {
      const parsed = JSON.parse(key);
      return {
        // Slots 1 to 9 are the nine authored fields; the code, when present, is
        // appended as a tenth (an absent code reads as null, which has no content).
        map: new Map(parsed.images.map((e) => [e[0], [...e.slice(1, AUTHORED_FIELDS), e[TIKZ_KEY_SLOT] ?? null]])),
        swaps: parsed.swaps || {},
      };
    };
    try {
      const stored = entries(storedKey);
      const archive = entries(archiveKey);
      const differing = [];
      const hasContent = (value) => value !== undefined && value !== null && value !== "" && value !== false;
      const swapIds = new Set([...Object.keys(stored.swaps), ...Object.keys(archive.swaps)]);
      for (const id of swapIds) {
        if (JSON.stringify(stored.swaps[id]) !== JSON.stringify(archive.swaps[id])) differing.push({ id, field: "swap" });
      }
      // Same swaps in a different key order still differ as a string: keep the
      // boolean this helper replaces exactly, counting it as one swap.
      if (!differing.length && JSON.stringify(stored.swaps) !== JSON.stringify(archive.swaps)) {
        differing.push({ id: null, field: "swap" });
      }
      const ids = new Set([...stored.map.keys(), ...archive.map.keys()]);
      for (const id of ids) {
        const a = stored.map.get(id);
        const b = archive.map.get(id);
        if (a && b) {
          for (const group of PICTURE_FIELD_GROUPS) {
            if (group.slots.some((s) => JSON.stringify(a[s]) !== JSON.stringify(b[s]))) differing.push({ id, field: group.name });
          }
        } else {
          // an id on one side only counts only for the fields that carry content
          const present = a || b;
          for (const group of PICTURE_FIELD_GROUPS) {
            if (group.slots.some((s) => hasContent(present[s]))) differing.push({ id, field: group.name });
          }
        }
      }
      return differing;
    } catch (error) {
      return [{ id: null, field: UNREADABLE_FIELD }]; // unreadable: treat as different, never as safe to drop
    }
  };

  /**
   * DP-1: the chooser preview for a stored copy. Text changes keep the existing
   * figures; when the registry differs from the archive's, a visible clause
   * names how many picture fields changed. An equal document with changed
   * pictures reads the clause alone, never "No changes from original".
   * @param {Object} session - { data }
   * @param {Object} diffResult - from computeDiff()
   * @returns {string} preview HTML
   * @private
   */
  proto._renderSessionPreview = function (session, diffResult) {
    const html = this.renderDiffPreview(diffResult);
    const fields = (this._registryEditFields(session?.data) || []).filter((f) => f.field !== UNREADABLE_FIELD);
    if (!fields.length) return html;
    // OV-1: the clause is its own wrapping element after the text figures, so a long
    // diff line is cut with an ellipsis on its own line and never pushes the clause out of view.
    const clause = `<span class="resume-session-preview-clause"><span class="diff-preview diff-preview-pictures">Picture descriptions changed: ${fields.length} field${fields.length === 1 ? "" : "s"}</span></span>`;
    return diffResult?.magnitude === "identical" ? clause : `<span class="resume-session-preview-text">${html}</span>${clause}`;
  };

  /**
   * CH-1: text compared with every picture URL form (blob, CDN, data) folded to
   * one placeholder. The same normalisation restoreSession applies to decide
   * whether a stored copy is newer than the archive (session-restorer-restore.js,
   * left untouched by CH-1); kept in step with it by hand.
   * @param {string} text
   * @returns {string}
   * @private
   */
  proto._normaliseMMDForComparison = function (text) {
    if (!text) return "";
    const cdnUrlRegex = window.MathPixImageRegistry?.createCdnUrlRegex?.() || null;
    const withoutBlobs = text.replace(/blob:http[^\s)}"\\]+/g, "IMG_URL");
    const withoutCdn = cdnUrlRegex ? withoutBlobs.replace(cdnUrlRegex, "IMG_URL") : withoutBlobs;
    return withoutCdn.replace(/data:image\/[^\s)}"\\]+/g, "IMG_URL");
  };

  /**
   * CH-1: the archive's document as the ZIP as saved loads it (the most recent
   * edit, else the results document), in the blob form a loaded document has.
   * @returns {string}
   * @private
   */
  proto._archiveSavedMMD = function () {
    const archiveEdit = this.parseResult?.edits?.mostRecent || null;
    const archiveMMD = archiveEdit?.content || this.parseResult?.results?.mmd || "";
    if (!archiveMMD) return "";
    return this.rewriteMMDWithBlobUrls(this.rewriteRelativePathsToBlobUrls(archiveMMD));
  };

  /**
   * CH-1: is a stored copy the ZIP as saved? Same document under the URL
   * normalisation AND no authored registry difference (swaps included). An
   * unreadable or absent snapshot on either side is NOT equal, so a copy that
   * cannot be compared is listed rather than folded away.
   * @param {Object} session - { data }
   * @returns {boolean}
   * @private
   */
  proto._storedEqualsArchive = function (session) {
    const archive = this._normaliseMMDForComparison(this._archiveSavedMMD());
    if (!archive) return false;
    if (this._normaliseMMDForComparison(session?.data?.current || "") !== archive) return false;
    // QZ-33b: a stored copy whose saved quiz differs from the archive's is not the ZIP as saved
    if (this._quizEditsDiffer?.(session.data) === true) return false;
    // NS-1: nor is one whose saved notes differ from the archive's
    if (this._notesEditsDiffer?.(session.data) === true) return false;
    return this._registryEditsDiffer(session.data) === false;
  };

  /**
   * Remove duplicate sessions with identical content
   * Keeps sessions with actual edit value when duplicates are found
   * Prefers: 1) Sessions with user edits (current !== baseline)
   *          2) Legacy sessions without baseline (have real edit history)
   *          3) Newest session as fallback
   * @param {Array} sessions - Array of sessions sorted by lastModified (newest first)
   * @returns {Array} Deduplicated sessions array
   * @private
   */
  proto.deduplicateSessions = function (sessions) {
    if (!sessions || sessions.length <= 1) return sessions;

    // Group sessions by their current content AND registry snapshot (VS-3d): two
    // versions with the same text and different pictures or descriptions are
    // different versions. A session with no snapshot keys on content alone.
    const contentGroups = new Map();

    for (const session of sessions) {
      const content = `${session.data?.current || ""}\u0000${this._registrySnapshotKey?.(session.data) ?? ""}`;

      if (!contentGroups.has(content)) {
        contentGroups.set(content, []);
      }
      contentGroups.get(content).push(session);
    }

    const uniqueSessions = [];

    // For each group of sessions with identical content, pick the best one
    for (const [content, group] of contentGroups) {
      if (group.length === 1) {
        uniqueSessions.push(group[0]);
        continue;
      }

      // Score each session - higher is better
      const scored = group.map((session) => {
        // F-O: coerce so a corrupt {} baseline is treated as absent (legacy-like)
        // rather than scoring as a real user edit.
        const baselineStr = this._coerceStoredMMDField(session.data?.baseline);
        const hasBaseline = !!baselineStr;
        const baseline = baselineStr || "";
        const current = session.data?.current || "";
        const hasUserEdits = hasBaseline && baseline !== current;
        const isLegacyWithEdits = !hasBaseline; // Legacy sessions without baseline have real edits

        let score = 0;
        if (hasUserEdits)
          score = 3; // Best: has baseline and user made changes
        else if (isLegacyWithEdits)
          score = 2; // Good: legacy session with edit history
        else if (hasBaseline) score = 1; // OK: has baseline but no changes yet
        // else score = 0: no baseline, probably broken

        return { session, score };
      });

      // Sort by score (descending), then by lastModified (newest first) as tiebreaker
      scored.sort((a, b) => {
        if (b.score !== a.score) return b.score - a.score;
        return (b.session.lastModified || 0) - (a.session.lastModified || 0);
      });

      // Keep the best session from this group
      uniqueSessions.push(scored[0].session);

      logDebug(
        `Deduplicated ${group.length} sessions with identical content, ` +
          `kept session with score ${scored[0].score}`,
      );
    }

    const removedCount = sessions.length - uniqueSessions.length;
    if (removedCount > 0) {
      logDebug(
        `Deduplicated sessions: removed ${removedCount} duplicate(s), ` +
          `keeping ${uniqueSessions.length} unique version(s)`,
      );
    }

    // Re-sort by lastModified (newest first) since Map iteration order doesn't preserve timestamp sort
    uniqueSessions.sort(
      (a, b) => (b.lastModified || 0) - (a.lastModified || 0),
    );

    return uniqueSessions;
  };

  // =========================================================================
  // BANNER HELPER METHODS (extracted for maintainability and future lazy-diff)
  // =========================================================================

  /**
   * Find the most recent version across localStorage sessions and ZIP edits.
   * Pure logic — no DOM, no HTML.
   *
   * @param {Array} sessions - localStorage sessions
   * @param {Array} zipEdits - ZIP edit entries
   * @returns {{ source: string, index: number, timestamp: number }|null}
   * @private
   */
  proto._findMostRecentVersion = function (sessions, zipEdits) {
    const allTimestamps = [];

    // Collect localStorage timestamps
    sessions.forEach((session, index) => {
      if (session.lastModified) {
        allTimestamps.push({
          source: "localStorage",
          index: index,
          timestamp: new Date(session.lastModified).getTime(),
        });
      }
    });

    // Collect ZIP edit timestamps
    zipEdits.forEach((edit, index) => {
      if (edit.timestamp) {
        allTimestamps.push({
          source: "zipEdit",
          index: -2 - index,
          timestamp: new Date(edit.timestamp).getTime(),
        });
      }
    });

    const mostRecentItem =
      allTimestamps.length > 0
        ? allTimestamps.reduce((newest, current) =>
            current.timestamp > newest.timestamp ? current : newest,
          )
        : null;

    logDebug("Most recent item across all sources:", mostRecentItem);
    return mostRecentItem;
  };

  /**
   * Render a single localStorage session as a radio option HTML string.
   * Contains diff computation — future lazy-diff target.
   *
   * @param {Object} session - localStorage session object
   * @param {number} index - Session index (0+)
   * @param {Object} context - { mostRecentItem, currentSessionIndex, originalMMD }
   * @returns {string} HTML string for this option
   * @private
   */
  proto._renderSessionOption = function (session, index, context) {
    const { mostRecentItem, currentSessionIndex, originalMMD } = context;

    const date = new Date(session.lastModified);
    const isoDateTime = date.toISOString();
    const dateStr = date.toLocaleDateString("en-GB", {
      day: "numeric",
      month: "short",
      year: "numeric",
    });
    const timeStr = date.toLocaleTimeString("en-GB", {
      hour: "2-digit",
      minute: "2-digit",
    });
    const sizeKB = Math.round((session.contentLength / 1024) * 10) / 10;
    const isNewest =
      mostRecentItem?.source === "localStorage" &&
      mostRecentItem?.index === index;
    const isCurrent = index === currentSessionIndex;

// Eager diff for small version counts; lazy placeholder for large counts.
    // Future extensibility: a cheap summary stat (e.g. character length delta) could be
    // added here as a data-diff-hint attribute or inline text without running the full diff.
    let diffContent = "Select to preview changes";
if (context.eagerDiff) {
      // F-O: coerce so a corrupt {} baseline falls back to originalMMD rather than
      // reaching computeDiff (where `{}.split` throws).
      const comparisonContent =
        this._coerceStoredMMDField(session.data?.baseline) || originalMMD;
      const diffResult = this.computeDiff(session.data?.current, comparisonContent);
      if (this._distinguishingLines?.has(index)) {
        diffResult.distinguishingLine = this._distinguishingLines.get(index);
      }
      diffContent = this._renderSessionPreview(session, diffResult);
      this._diffCache.set(index, diffContent);
    }
    const previewHTML = `<span class="resume-session-preview" data-diff-index="${index}" data-diff-type="localStorage">${diffContent}</span>`;
    return `
        <label class="resume-session-option resume-session-option-localstorage ${
          isNewest ? "resume-session-option-newest" : ""
        } ${isCurrent ? "resume-session-option-current" : ""}">
          <input type="radio" name="resume-session-choice" value="${index}" ${
            isNewest && currentSessionIndex === null ? "checked" : ""
          } ${isCurrent ? "checked" : ""}>
          <span class="resume-session-option-content">
<time class="resume-session-option-date" datetime="${isoDateTime}">
              <span class="resume-session-source-icon">${getIcon(session.data?.aiEnhanced ? "aiSparkle" : "disk")}</span>
              <span class="visually-hidden">${session.data?.aiEnhanced ? "AI enhanced, browser storage: " : "Browser storage: "}</span>
              ${this.escapeHtml(dateStr)} at ${this.escapeHtml(timeStr)}
            </time>
            ${
              isNewest
                ? '<strong class="resume-session-badge">Most Recent</strong>'
                : ""
            }
            ${
              isCurrent
                ? '<strong class="resume-session-badge resume-session-badge-current">Currently Loaded</strong>'
                : ""
            }
            ${previewHTML}
            <span class="resume-session-option-size">${sizeKB} KB</span>
          </span>
        </label>
      `;
  };

  /**
   * Render a single ZIP edit as a radio option HTML string.
   * Contains diff computation — future lazy-diff target.
   *
   * @param {Object} edit - ZIP edit object
   * @param {number} index - Edit array index (0-based; converted to -2-N scheme internally)
   * @param {Object} context - { mostRecentItem, currentSessionIndex, originalMMD }
   * @returns {string} HTML string for this option
   * @private
   */
  proto._renderZipEditOption = function (edit, index, context) {
    const { mostRecentItem, currentSessionIndex, originalMMD } = context;

    const editIndex = -2 - index; // -2, -3, -4, etc.
    const date = edit.timestamp ? new Date(edit.timestamp) : null;
    const isoDateTime = date ? date.toISOString() : "";
    const dateStr = date
      ? date.toLocaleDateString("en-GB", {
          day: "numeric",
          month: "short",
          year: "numeric",
        })
      : "Unknown date";
    const timeStr = date
      ? date.toLocaleTimeString("en-GB", {
          hour: "2-digit",
          minute: "2-digit",
        })
      : "";
    const sizeKB = edit.content
      ? Math.round((edit.content.length / 1024) * 10) / 10
      : 0;
    const isCurrent = editIndex === currentSessionIndex;

// Eager diff for small version counts; lazy placeholder for large counts.
    // Future extensibility: a cheap summary stat could be shown here without the full diff.
    let diffContent = "Select to preview changes";
if (context.eagerDiff) {
      const diffResult = this.computeDiff(edit.content, originalMMD);
      if (this._distinguishingLines?.has(editIndex)) {
        diffResult.distinguishingLine = this._distinguishingLines.get(editIndex);
      }
      diffContent = this.renderDiffPreview(diffResult);
      this._diffCache.set(editIndex, diffContent);
    }
    const previewHTML = `<span class="resume-session-preview" data-diff-index="${editIndex}" data-diff-type="zipEdit">${diffContent}</span>`;

    // Build date/time display with semantic <time> element when date is available
    const dateTimeDisplay = date
      ? `<time class="resume-session-option-date" datetime="${isoDateTime}">${getIcon(
          "pencil",
        )} Earlier ZIP edit: ${this.escapeHtml(dateStr)}${
          timeStr ? ` at ${this.escapeHtml(timeStr)}` : ""
        }</time>`
      : `<span class="resume-session-option-date">${getIcon(
          "pencil",
        )} Earlier ZIP edit: ${this.escapeHtml(dateStr)}</span>`;

    // Check if this ZIP edit is the globally most recent
    const isNewest =
      mostRecentItem?.source === "zipEdit" &&
      mostRecentItem?.index === editIndex;

    return `
        <label class="resume-session-option resume-session-option-zip-edit ${
          isCurrent ? "resume-session-option-current" : ""
        } ${isNewest ? "resume-session-option-newest" : ""}">
          <input type="radio" name="resume-session-choice" value="${editIndex}" ${
            isCurrent ? "checked" : ""
          }>
          <span class="resume-session-option-content">
            ${dateTimeDisplay}
            ${
              isNewest
                ? '<strong class="resume-session-badge">Most Recent</strong>'
                : ""
            }
            ${
              isCurrent
                ? '<strong class="resume-session-badge resume-session-badge-current">Currently Loaded</strong>'
                : ""
            }
            ${previewHTML}
            <span class="resume-session-option-size">${sizeKB} KB</span>
          </span>
        </label>
      `;
  };

  /**
   * Attach all event listeners to the session recovery banner.
   *
   * @param {HTMLElement} banner - The banner element
   * @param {Object} options - { isReshow, onRestore, onDismiss, currentSessionIndex }
   * @private
   */
  proto._attachBannerEventListeners = function (banner, options) {
    const { isReshow, onRestore, onDismiss } = options;

    document
      .getElementById("resume-session-restore-btn")
      ?.addEventListener("click", async () => {
        const selectedIndex = this.getSelectedSessionIndex();

        if (selectedIndex === -1) {
          // User chose ZIP original (results folder). VS-2: awaited, so the
          // sentence and the switch button follow the rebuild, not precede it.
          banner.remove();
          await this.loadZIPContents();
          this._currentSessionIndex = -1;
        } else if (selectedIndex <= -2) {
          // User chose a ZIP edit (index -2, -3, etc.)
          const editIndex = Math.abs(selectedIndex) - 2;
          const zipEdit = this._zipEdits?.[editIndex];
          if (zipEdit) {
            banner.remove();
            await this.loadZIPEdit(zipEdit);
            this._currentSessionIndex = selectedIndex;
          }
        } else if (
          selectedIndex !== null &&
          selectedIndex >= 0 &&
          this._recoverySessions[selectedIndex]
        ) {
          // User chose a localStorage session
          const selected = this._recoverySessions[selectedIndex];
          banner.remove();
          this._currentSessionIndex = selectedIndex;
          if (onRestore) onRestore({ key: selected.key, data: selected.data });
        }

        // Show the switch button after loading
        this.showSwitchVersionButton();
      });

    document
      .getElementById("resume-session-close-btn")
      ?.addEventListener("click", () => {
        banner.remove();
        // Show switch button so user can reopen
        if (isReshow || this._currentSessionIndex !== null) {
          this.showSwitchVersionButton();
        }
      });

    document
      .getElementById("resume-session-clear-local-btn")
      ?.addEventListener("click", () => {
        this.clearLocalSavesForCurrentZIP(banner);
      });

    document
      .getElementById("resume-session-close-action-btn")
      ?.addEventListener("click", () => {
        banner.remove();
        // Show switch button so user can reopen
        if (isReshow || this._currentSessionIndex !== null) {
          this.showSwitchVersionButton();
        }
        if (!isReshow && onDismiss) onDismiss();
      });

// Lazy-diff: event delegation — compute diff when a radio option is selected
    const optionsFieldset = banner.querySelector(".resume-session-options");
    if (optionsFieldset) {
      optionsFieldset.addEventListener("change", (e) => {
        if (e.target.type === "radio" && e.target.name === "resume-session-choice") {
          const label = e.target.closest(".resume-session-option");
          const previewEl = label?.querySelector(".resume-session-preview[data-diff-index]");
          if (previewEl) {
            this._computeLazyDiff(previewEl, { silent: false });
          }
        }
      });

      // Auto-trigger diff for the pre-selected (checked) option — silent, no screen reader announcement
      const checkedRadio = optionsFieldset.querySelector("input[name='resume-session-choice']:checked");
      if (checkedRadio) {
        const checkedLabel = checkedRadio.closest(".resume-session-option");
        const checkedPreview = checkedLabel?.querySelector(".resume-session-preview[data-diff-index]");
        if (checkedPreview) {
          this._computeLazyDiff(checkedPreview, { silent: true });
        }
      }
    }

    // Hide switch button while banner is open
    this.hideSwitchVersionButton();
  };

  /**
   * Compute diff on demand for a session preview element.
   * Checks an instance cache to avoid re-computing for previously viewed options.
   * Called when a radio button is selected, or auto-triggered for the pre-selected option.
   *
   * @param {HTMLElement} previewElement - The .resume-session-preview span with data attributes
   * @param {Object} options - { silent: boolean } — if true, skips screen reader announcement
   * @private
   */
  proto._computeLazyDiff = function (previewElement, options) {
    if (!previewElement) return;

    const diffIndex = parseInt(previewElement.getAttribute("data-diff-index"), 10);
    const diffType = previewElement.getAttribute("data-diff-type");
    const silent = options?.silent || false;

    if (isNaN(diffIndex) || !diffType) {
      logWarn("_computeLazyDiff: missing or invalid data attributes on element");
      return;
    }

    // Check cache first
    if (!this._diffCache) {
      this._diffCache = new Map();
    }

    if (this._diffCache.has(diffIndex)) {
      previewElement.innerHTML = this._diffCache.get(diffIndex);
      if (!silent) {
        this.announceToScreenReader("Change preview loaded");
      }
      return;
    }

    // Resolve comparison content based on type
    const originalMMD = this.restoredSession?.originalMMD || "";
    let current = "";
    let comparison = "";

    if (diffType === "localStorage") {
      const session = this._recoverySessions?.[diffIndex];
      if (!session) {
        logWarn("_computeLazyDiff: no localStorage session at index", diffIndex);
        return;
      }
      current = session.data?.current || "";
      // F-O: coerce so a corrupt {} baseline falls back to originalMMD rather than
      // reaching computeDiff (where `{}.split` throws).
      comparison =
        this._coerceStoredMMDField(session.data?.baseline) || originalMMD;
    } else if (diffType === "zipEdit") {
      const editArrayIndex = Math.abs(diffIndex) - 2;
      const edit = this._zipEdits?.[editArrayIndex];
      if (!edit) {
        logWarn("_computeLazyDiff: no ZIP edit at index", diffIndex);
        return;
      }
      current = edit.content || "";
      comparison = originalMMD;
    } else {
      logWarn("_computeLazyDiff: unknown diff type:", diffType);
      return;
    }

// Compute and cache
    const diffResult = this.computeDiff(current, comparison);
    // Inject cross-referenced distinguishing line if available
    if (this._distinguishingLines?.has(diffIndex)) {
      diffResult.distinguishingLine = this._distinguishingLines.get(diffIndex);
    }
    const html =
      diffType === "localStorage"
        ? this._renderSessionPreview(this._recoverySessions?.[diffIndex], diffResult)
        : this.renderDiffPreview(diffResult);

    this._diffCache.set(diffIndex, html);
    previewElement.innerHTML = html;

    if (!silent) {
      this.announceToScreenReader("Change preview loaded");
    }
};

/**
   * Compute a distinguishing line for each version using pairwise comparison.
   * Compares each version against the next-older version to find lines that
   * were added in that specific edit session. This captures progressive edits
   * (e.g. user adds one line per save) even when those lines appear across
   * multiple newer versions.
   *
   * Results are stored in this._distinguishingLines (Map<versionIndex, string>).
   * Called once in showSessionRecoveryBanner; consumed by _computeLazyDiff
   * and the eager-diff path in _renderSessionOption / _renderZipEditOption.
   *
   * @param {Array} sessions - localStorage sessions
   * @param {Array} zipEdits - ZIP edit entries
   * @param {string} originalMMD - Original MMD content (common base)
   * @private
   */
  proto._computeDistinguishingLines = function (sessions, zipEdits, originalMMD) {
    this._distinguishingLines = new Map();

    // Build version list with content and timestamps
    const versions = [];

    sessions.forEach((session, i) => {
      versions.push({
        index: i,
        timestamp: session.lastModified || 0,
        content: session.data?.current || "",
      });
    });

    zipEdits.forEach((edit, i) => {
      versions.push({
        index: -2 - i,
        timestamp: edit.timestamp ? new Date(edit.timestamp).getTime() : 0,
        content: edit.content || "",
      });
    });

    if (versions.length < 2) return;

    // Sort newest first by timestamp
    versions.sort((a, b) => b.timestamp - a.timestamp);

    const maxLen = 50;
    const truncate = (str) =>
      str.length > maxLen ? str.substring(0, maxLen - 1) + "…" : str;

    // Pairwise comparison: find lines added since the next-older version
    for (let v = 0; v < versions.length; v++) {
      const currentLines = versions[v].content
        .split("\n").map((l) => l.trim()).filter((l) => l);

      // Compare against next-older version, or original if this is the oldest edit
      const olderContent =
        v < versions.length - 1 ? versions[v + 1].content : (originalMMD || "");
      const olderSet = new Set(
        olderContent.split("\n").map((l) => l.trim()).filter((l) => l),
      );

      const addedLines = currentLines.filter((l) => !olderSet.has(l));

      if (addedLines.length > 0) {
        // Prefer first substantive line (>3 chars) — in document order this is
        // typically the user's most visible edit, near the top of their changes
        const best =
          addedLines.find((l) => l.length > 3) || addedLines[0];
        this._distinguishingLines.set(versions[v].index, truncate(best));
      }
    }

    logDebug(
      `Distinguishing lines computed for ${this._distinguishingLines.size} of ${versions.length} versions`,
    );
  };

  // =========================================================================
  // SESSION RECOVERY BANNER (orchestrator)
  // =========================================================================
  /**
   * Show the session recovery banner with available versions.
   * Orchestrates helper methods for rendering and event binding.
   * Includes localStorage sessions, ZIP edits, and ZIP original.
   *
   * @param {Array} sessions - localStorage sessions
   * @param {Function} onRestore - Callback for restore action
   * @param {Function} onDismiss - Callback for dismiss action
   * @param {Object} options - Display options (isReshow, currentSessionIndex)
   */
  proto.showSessionRecoveryBanner = function (
    sessions,
    onRestore,
    onDismiss,
    options,
  ) {
    options = options || {};
    const isReshow = options.isReshow || false;
    const currentSessionIndex =
      options.currentSessionIndex !== undefined
        ? options.currentSessionIndex
        : null;

    logDebug("[SessionRestorer] showSessionRecoveryBanner called:", {
      sessionCount: sessions?.length,
      isReshow,
      currentSessionIndex,
      options,
    });

// Clear lazy-diff cache on each show/re-show
    this._diffCache = new Map();

    // Remove any existing banner first
    const existingBanner = document.getElementById("resume-session-banner");
    if (existingBanner) {
      existingBanner.remove();
    }

    // Create banner element
    const banner = document.createElement("div");
    banner.id = "resume-session-banner";
    banner.className = "resume-session-banner";
    banner.setAttribute("role", "region");
    banner.setAttribute("aria-labelledby", "resume-session-banner-title");

    // Gather data. CH-1: the archive is ONE entry, "ZIP as saved" (value -1),
    // loading its most recent edit with its registry exactly as loadZIPContents
    // does. Only edits OLDER than that one stay as entries of their own, because
    // they genuinely differ; they are re-indexed from 0, and the current
    // marker is moved into the same scheme.
    const allZipEdits = this.parseResult?.edits?.files || [];
    const archiveEdit = this.parseResult?.edits?.mostRecent || null;
    const zipEdits = allZipEdits.filter((edit) => edit !== archiveEdit);
    const originalMMD = this.restoredSession?.originalMMD || "";

    let archiveIsCurrent = currentSessionIndex === -1;
    let currentEditIndex = currentSessionIndex;
    if (currentSessionIndex !== null && currentSessionIndex <= -2) {
      const loaded = allZipEdits[-2 - currentSessionIndex];
      if (loaded && loaded === archiveEdit) {
        archiveIsCurrent = true;
        currentEditIndex = null;
      } else {
        const olderIndex = zipEdits.indexOf(loaded);
        currentEditIndex = olderIndex >= 0 ? -2 - olderIndex : null;
      }
    }
    if (archiveIsCurrent) currentEditIndex = -1;

    // Find the globally most recent version across all sources
    const mostRecentItem = this._findMostRecentVersion(sessions, allZipEdits);
    const storedMostRecentItem =
      mostRecentItem?.source === "localStorage" ? mostRecentItem : null;
    const archiveIsNewest = mostRecentItem?.source === "zipEdit" && mostRecentItem.index === -2;

// Build shared context for rendering helpers
    // Eager diff for small version counts — instant previews without selection
    const diffableCount = sessions.length + zipEdits.length;
    const eagerDiff = diffableCount <= EAGER_DIFF_THRESHOLD;
    const context = {
      mostRecentItem: storedMostRecentItem,
      currentSessionIndex: currentEditIndex,
      originalMMD,
      eagerDiff,
    };

    // Cross-reference unique lines across all versions (cheap line-level operation)
    // Must run before rendering helpers so _distinguishingLines is populated
    this._computeDistinguishingLines(sessions, zipEdits, originalMMD);

    // Render option groups via helpers
    const localStorageOptionsHTML = sessions
      .map((session, index) =>
        this._renderSessionOption(session, index, context),
      )
      .join("");

    const zipEditsOptionsHTML = zipEdits
      .map((edit, index) => this._renderZipEditOption(edit, index, context))
      .join("");

    // CH-1: the ZIP as saved (inline — simple static template). Its date is the
    // archive edit's where there is one; an archive with no edits/ shows none.
    const savedMMD = archiveEdit?.content || this.parseResult?.results?.mmd || originalMMD;
    const zipPreview = this.getContentPreview(savedMMD);
    const savedDate = archiveEdit?.timestamp ? new Date(archiveEdit.timestamp) : null;
    const savedDateText = savedDate
      ? `: ${this.escapeHtml(
          savedDate.toLocaleDateString("en-GB", { day: "numeric", month: "short", year: "numeric" }),
        )} at ${this.escapeHtml(
          savedDate.toLocaleTimeString("en-GB", { hour: "2-digit", minute: "2-digit" }),
        )}`
      : "";
    const savedSizeKB = Math.round(((savedMMD || "").length / 1024) * 10) / 10;
    const zipOriginalOptionHTML = `
      <label class="resume-session-option resume-session-option-zip ${
        archiveIsCurrent ? "resume-session-option-current" : ""
      }">
        <input type="radio" name="resume-session-choice" value="-1" ${
          archiveIsCurrent ? "checked" : ""
        }>
<span class="resume-session-option-content">
          <span class="resume-session-option-date">
            ${getIcon("box")} ZIP as saved${savedDateText}
          </span>
          ${
            archiveIsNewest
              ? '<strong class="resume-session-badge">Most Recent</strong>'
              : ""
          }
          ${
            archiveIsCurrent
              ? '<strong class="resume-session-badge resume-session-badge-current">Currently Loaded</strong>'
              : ""
          }
          <span class="resume-session-preview">${getIcon(
            "document",
          )} ${this.escapeHtml(zipPreview)}</span>
          <span class="resume-session-option-size">${savedSizeKB} KB</span>
        </span>
      </label>
    `;

    // Assemble all options with dividers
    const hasLocalStorage = sessions && sessions.length > 0;
    const hasZipEdits = zipEdits.length > 0;
    let optionsHTML = "";

    if (hasLocalStorage) {
      optionsHTML += localStorageOptionsHTML;
      optionsHTML += `
        <div class="resume-session-options-divider">
          <span>or use the ZIP as saved</span>
        </div>
      `;
    }

    optionsHTML += zipOriginalOptionHTML;

    if (hasZipEdits) {
      optionsHTML += `
        <div class="resume-session-options-divider">
          <span>or use ${zipEdits.length > 1 ? "earlier ZIP edits" : "an earlier ZIP edit"}</span>
        </div>
      `;
      optionsHTML += zipEditsOptionsHTML;
    }

    // Build banner content
    const totalVersions = (sessions?.length || 0) + zipEdits.length + 1;
    const titleText = isReshow ? "Other versions" : "Unsaved Edits Found";
    const messageText = isReshow
      ? `You can switch between ${totalVersions} available version${
          totalVersions > 1 ? "s" : ""
        }.`
      : `Found previous edits for this document. Would you like to restore one?`;

    banner.innerHTML = `
      <div class="resume-session-banner-header">
        <h3 id="resume-session-banner-title">
          ${isReshow ? getIcon("refresh") : getIcon("disk")} ${titleText}
        </h3>
        <button type="button" 
                id="resume-session-close-btn" 
                class="resume-session-close-btn"
                aria-label="Close version selector">
          ${getIcon("close")}
        </button>
      </div>
      
      <p id="resume-session-banner-message">${messageText}</p>
      
      <fieldset class="resume-session-options">
        <legend class="visually-hidden">Select a version to load</legend>
        ${optionsHTML}
      </fieldset>
      
<div class="resume-session-banner-actions">
        <button type="button" id="resume-session-restore-btn" class="resume-btn resume-btn-primary">
          ${getIcon("returnArrow")} Load Selected
        </button>
        <button type="button" id="resume-session-clear-local-btn" class="resume-btn resume-btn-secondary">
          ${getIcon("trash")} Clear Local Saves
        </button>
        <button type="button" id="resume-session-close-action-btn" class="resume-btn resume-btn-secondary">
          Cancel
        </button>
      </div>
    `;

    // Insert at top of working area
    if (this.elements.workingArea) {
      this.elements.workingArea.insertBefore(
        banner,
        this.elements.workingArea.firstChild,
      );
    }

    // Store references for restore action
    this._recoverySessions = sessions;
    this._zipEdits = zipEdits;
    this._currentSessionIndex = currentSessionIndex;

    // Attach event listeners via helper
    this._attachBannerEventListeners(banner, {
      isReshow,
      onRestore,
      onDismiss,
      currentSessionIndex,
    });

    logInfo("Session recovery banner shown with", sessions.length, "options");
  };

  /**
   * Show an informational banner after auto-restoring the most recent localStorage session
   * This replaces the selection banner when auto-restore is enabled
   *
   * @param {Object} restoredSession - The session that was auto-restored
   * @param {number} restoredSession.lastModified - Timestamp of the restored session
   * @param {string} restoredSession.key - Storage key of the restored session
   * @param {Object} restoredSession.data - Session data
   * @private
   */
  proto.showAutoRestoredBanner = function (restoredSession) {
    logDebug("Showing auto-restored banner for session:", restoredSession?.key);

    // Remove any existing banners first
    const existingBanner = document.getElementById("resume-session-banner");
    if (existingBanner) {
      existingBanner.remove();
    }
    const existingAutoBanner = document.getElementById(
      "resume-auto-restored-banner",
    );
    if (existingAutoBanner) {
      existingAutoBanner.remove();
    }

    // Format the restoration date/time
    const restoredDate = new Date(restoredSession.lastModified);
    const isoDateTime = restoredDate.toISOString();
    const dateStr = restoredDate.toLocaleDateString("en-GB", {
      day: "numeric",
      month: "short",
      year: "numeric",
    });
    const timeStr = restoredDate.toLocaleTimeString("en-GB", {
      hour: "2-digit",
      minute: "2-digit",
    });

    // Create the banner element
    const banner = document.createElement("div");
    banner.id = "resume-auto-restored-banner";
    banner.className = "resume-auto-restored-banner";
    // VS-5: not a live region. Its sentence is composed into the ONE restore
    // line (rule C10) by restoreSession, so the banner stays visible text only.

    banner.innerHTML = `
    <div class="resume-auto-restored-header">
      <h3 id="resume-auto-restored-title">
        ${getIcon("disk")} Restored from Browser Storage
      </h3>
      <button type="button" 
              id="resume-auto-restored-close-btn" 
              class="resume-session-close-btn"
              aria-label="Dismiss restoration notice">
        ${getIcon("close")}
      </button>
    </div>
    
    <p id="resume-auto-restored-message">
      Your most recent edit 
      (<time datetime="${isoDateTime}">${this.escapeHtml(
        dateStr,
      )} at ${this.escapeHtml(timeStr)}</time>) 
      was automatically loaded. Browser storage is temporary — save your work as a ZIP to keep it.
    </p>
    
    <div class="resume-auto-restored-actions">
      <button type="button" 
              id="resume-auto-restored-download-btn" 
              class="resume-btn resume-btn-primary">
        ${getIcon("box")} Save my work (ZIP)
      </button>
      <button type="button" 
              id="resume-auto-restored-switch-btn" 
              class="resume-btn resume-btn-secondary">
        ${getIcon("refresh")} Other versions
      </button>
      <button type="button" 
              id="resume-auto-restored-dismiss-btn" 
              class="resume-btn resume-btn-tertiary">
        Dismiss
      </button>
    </div>
  `;

    // Insert at top of working area
    if (this.elements.workingArea) {
      this.elements.workingArea.insertBefore(
        banner,
        this.elements.workingArea.firstChild,
      );
    }

    // Set up event listeners
    this.setupAutoRestoredBannerListeners(banner);

    // FI-29n: this restore saved no session entry, so tell the other tab here.
    this._sendPresenceHello();

    // VS-5: no announce here. The sentence is spoken once, inside the restore
    // line (MathPixSessionRestorer.autoRestoredBannerSentence).

    logInfo("Auto-restored banner shown for session from:", dateStr, timeStr);
  };

  /**
   * Set up event listeners for the auto-restored banner buttons
   * @param {HTMLElement} banner - The banner element
   * @private
   */
  proto.setupAutoRestoredBannerListeners = function (banner) {
    // Download ZIP button
    const downloadBtn = document.getElementById(
      "resume-auto-restored-download-btn",
    );
    if (downloadBtn) {
      downloadBtn.addEventListener("click", () => {
        logDebug("Download ZIP clicked from auto-restored banner");
        this.triggerDownloadZIP();
      });
    }

    // Switch Version button
    const switchBtn = document.getElementById(
      "resume-auto-restored-switch-btn",
    );
    if (switchBtn) {
      switchBtn.addEventListener("click", () => {
        logDebug("Switch Version clicked from auto-restored banner");
        banner.remove();
        this.reshowSessionSelector();
      });
    }

    // Dismiss button
    const dismissBtn = document.getElementById(
      "resume-auto-restored-dismiss-btn",
    );
    if (dismissBtn) {
      dismissBtn.addEventListener("click", () => {
        logDebug("Dismiss clicked on auto-restored banner");
        this.dismissAutoRestoredBanner(banner);
      });
    }

    // Close (X) button
    const closeBtn = document.getElementById("resume-auto-restored-close-btn");
    if (closeBtn) {
      closeBtn.addEventListener("click", () => {
        logDebug("Close clicked on auto-restored banner");
        this.dismissAutoRestoredBanner(banner);
      });
    }
  };

  /**
   * Dismiss the auto-restored banner and show the Switch Version button
   * @param {HTMLElement} banner - The banner element to remove
   * @private
   */
  proto.dismissAutoRestoredBanner = function (banner) {
    banner.remove();
    // Show the Switch Version button so user can still access version switching
    this.showSwitchVersionButton();
  };

  /**
   * Trigger the Download ZIP functionality
   * Uses the existing Total Downloader if available
   * @private
   */
  proto.triggerDownloadZIP = function () {
    // Try to get the Total Downloader instance
    const downloader = window.getMathPixTotalDownloader?.();

    if (downloader && typeof downloader.downloadAll === "function") {
      // Use the Total Downloader
      downloader.downloadAll();
    } else if (this.elements.downloadAllBtn) {
      // Fall back to clicking the download button
      this.elements.downloadAllBtn.click();
    } else {
      logWarn("Download ZIP not available - no downloader or button found");
      this.showNotification(
        "Download is not available at this time. Please try again later.",
        "warning",
      );
    }
  };

  // NOTE: announceToScreenReader is defined in session-restorer-editor.js
  // (the runtime winner from the original monolith). Removed from here to
  // eliminate dead code. If this file's methods need screen reader
  // announcements, they call this.announceToScreenReader() which resolves
  // to the editor version on the shared prototype.

  // =========================================================================
  // IMAGE SAVE WARNING (Phase 9 Feature 1C)
  // =========================================================================

  /**
   * Show the image save warning banner.
   * Called after any image mutation (add, swap, delete).
   */
  proto.showImageSaveWarning = function () {
    // Only announce on first trigger (avoid repeated announcements)
    const wasAlreadyShowing = this.hasUnsavedImageChanges;
    this.hasUnsavedImageChanges = true;
    if (this.elements.imageSaveWarning) {
      this.elements.imageSaveWarning.hidden = false;
    }
    // Belt-and-braces: explicit screen reader announcement on first show
    if (!wasAlreadyShowing) {
      this.announceToScreenReader(
        "Warning: You have made changes to pictures. Save your work as a ZIP to keep the changes.",
      );
    }
    logDebug("Image save warning shown");
  };

  /**
   * Dismiss the image save warning banner.
   * Note: does NOT clear hasUnsavedImageChanges — only ZIP download does that.
   */
  proto.dismissImageSaveWarning = function () {
    if (this.elements.imageSaveWarning) {
      this.elements.imageSaveWarning.hidden = true;
    }
    logDebug("Image save warning dismissed (flag still set)");
  };

  /**
   * Clear the image save warning completely (flag + banner).
   * Called after a successful ZIP download.
   * @private
   */
  proto._clearImageSaveWarning = function () {
    this.hasUnsavedImageChanges = false;
    if (this.elements.imageSaveWarning) {
      this.elements.imageSaveWarning.hidden = true;
    }
    logDebug("Image save warning cleared (ZIP downloaded)");
  };

  /**
   * Load the original ZIP contents (discard localStorage version).
   *
   * Async since post-Stage-6 (Finding 5 retirement): the registry-purge step
   * now uses _cleanupBuildFromMMDRemoved which awaits Cache API removal.
   * Both call sites are fire-and-forget — neither consumes the return value,
   * so awaiting cleanup before the subsequent local assignments is a detached
   * promise (the post-load flow continues synchronously).
   *
   * @returns {Promise<void>}
   * @private
   */
  proto.loadZIPContents = async function (options = {}) {
    // VS-2: the Manage images button stays disabled while the switch settles,
    // as it does during a restore (RL-2), and is released on every path.
    this._setManageImagesBusy?.({ busy: true });
    try {
      await this._loadArchiveOriginal(options);
      this._afterLoadZipOriginal?.(); // MS-3
    } finally {
      this._setManageImagesBusy?.({ busy: false });
    }
  };

  /**
   * The body of loadZIPContents: the registry, pictures and document of the
   * archive as saved (VS-2).
   * @param {{writeMirror?: boolean}} [options] writeMirror false leaves the
   *   registry mirror key unwritten (Clear Local Saves).
   * @private
   */
  proto._loadArchiveOriginal = async function ({ writeMirror = true } = {}) {
    logInfo("Loading original ZIP contents (results folder)");

    // VS-2 (GR-D3): the ZIP original is the archive as saved. The document is
    // chosen the way a clean restore chooses it (the archive's most recent
    // edit, else the results document); the registry and pictures come from
    // the archive, never from a browser-stored version.
    const archiveEdit = this.parseResult?.edits?.mostRecent || null;
    const archiveMMD = archiveEdit?.content || this.parseResult?.results?.mmd;
    const rebuilt = await this._rebuildRegistryFromArchive();

    let originalMMD = this.restoredSession?.originalMMD;
    if (archiveMMD) {
      const toBlobForm = (mmd) =>
        this.rewriteMMDWithBlobUrls(this.rewriteRelativePathsToBlobUrls(mmd));
      // PM-1 (PM-D1b): page markers on the raw text before it takes blob form.
      const rawOcrMMD = this.parseResult?.results?.mmd || archiveMMD;
      const markPages = (text) =>
        MathPixSessionRestorer.prototype._applyPageMarkers.call(this, {
          workingMMD: text,
          originalMMD: rawOcrMMD,
          linesData: this.restoredSession?.linesData,
        });
      this.restoredSession.originalMMD = toBlobForm(markPages(rawOcrMMD));
      this.restoredSession.selectedEdit = archiveEdit;
      originalMMD = toBlobForm(markPages(archiveMMD));
    }

    if (originalMMD) {
      // Reset to original content
      this.restoredSession.currentMMD = originalMMD;
      this.restoredSession.baselineMMD = originalMMD;

      if (rebuilt.rebuilt) {
        this.syncRegistryReferencesToBlobUrls();
        if (writeMirror) this.imageRegistry._writeMirrorNow();
        logInfo(
          `loadZIPContents: rebuilt from the archive, ${rebuilt.relinked} re-linked, ${rebuilt.reextracted} re-extracted, registry now ${this.imageRegistry.getCount()} image(s)`,
        );
      } else if (this.imageRegistry) {
      // Archive has no registry to rebuild from: the earlier reconcile path.
      // Sync registry to original MMD — purge entries not referenced in the
      // ZIP-original content. Replaces the markdown-only Fix-9 ghost-purge
      // loop with the Stage 6 reconcile pattern (per Finding 5 of
      // stage-6-planning-decisions.md and Phase 3 of the post-close interlude).
      //
      // originalMMD is in blob form at this point — session-restorer-restore.js:140-142
      // rewrites it with rewriteMMDWithBlobUrls during the initial restore so the
      // preview renders correctly. Phase A translates back to CDN form so
      // buildFromMMD's hash(url+lineNumber) IDs align with the registry's
      // CDN-derived IDs (same Finding 10 fix as Phase 2b of the manager-open path).
      // Phase D then restores blob form to mmdReference for findImage and the
      // live editor.
      {
        const cdnMMD = this._translateBlobUrlsToCdnForMMD(originalMMD);
        const setDiff = this.imageRegistry.buildFromMMD(cdnMMD);
        await this._cleanupBuildFromMMDRemoved(setDiff.removed);
        this.syncRegistryReferencesToBlobUrls();
        logInfo(
          `loadZIPContents: setDiff added=${setDiff.added.length} removed=${setDiff.removed.length}, registry now ${this.imageRegistry.getCount()} image(s)`,
        );
      }
      }

      // Reinitialise display layer with correct image count
      this.initialiseDisplayLayer(originalMMD);

      this.loadMMDContent(
        originalMMD,
        this.restoredSession.originalMMD || originalMMD,
      );
      this.updateSessionStatus("saved");
      this.hasUnsavedChanges = false;
      this.hasContextEdits = false;

      // Update manage images button state (count may have changed)
      this.updateManageImagesButtonState();

      this.showNotification("Loaded original ZIP contents", "success");
    }
  };

  /**
   * Load a specific ZIP edit
   * @param {Object} zipEdit - ZIP edit object with content and metadata
   * @private
   */
  proto.loadZIPEdit = async function (zipEdit) {
    // VS-5: held busy while the switch settles, as loadZIPContents does (RL-2).
    this._setManageImagesBusy?.({ busy: true });
    try {
      await this._loadArchiveEdit(zipEdit);
    } finally {
      this._setManageImagesBusy?.({ busy: false });
    }
  };

  /**
   * The body of loadZIPEdit (VS-5): the archive's registry and pictures, with
   * the chosen edit as the document, so a ZIP edit no longer shows whichever
   * registry was loaded before it.
   * @param {Object} zipEdit
   * @private
   */
  proto._loadArchiveEdit = async function (zipEdit) {
    logInfo("Loading ZIP edit:", zipEdit.filename || "unknown");

    const originalMMD = this.restoredSession?.originalMMD;
    let editContent = zipEdit.content;

    if (editContent) {
      // VS-5: the same rebuild the ZIP original runs (VS-2), never a copy.
      const rebuilt = await this._rebuildRegistryFromArchive();
      if (rebuilt.rebuilt) {
        logInfo(
          `loadZIPEdit: rebuilt from the archive, ${rebuilt.relinked} re-linked, ${rebuilt.reextracted} re-extracted`,
        );
      }

      // PM-1 (PM-D1b): page markers on the raw edit before it takes blob form.
      editContent = MathPixSessionRestorer.prototype._applyPageMarkers.call(this, {
        workingMMD: editContent,
        originalMMD: this.parseResult?.results?.mmd,
        linesData: this.restoredSession?.linesData,
      });

      // Phase 8H.3: Rewrite relative image paths to blob URLs for display
      editContent = this.rewriteRelativePathsToBlobUrls(editContent);
      // Also apply standard CDN→blob rewriting (for any CDN URLs in the content)
      editContent = this.rewriteMMDWithBlobUrls(editContent);

      this.restoredSession.currentMMD = editContent;
      this.restoredSession.baselineMMD = editContent;
      this.restoredSession.selectedEdit = zipEdit;

      // Phase 4a.5: sync registry's mmdReference fields to blob-URL form
      // so the Fix F12 purge below (and downstream consumers) see consistent
      // references between the registry and the live MMD.
      this.syncRegistryReferencesToBlobUrls();

      // Fix F12: Purge ghost registry entries not referenced in the ZIP edit.
      // Same pattern as Fix 9 (loadZIPContents). The registry was built from
      // the ZIP's image-registry.json but the edit may reference a different
      // set of images (e.g. user added images in a later session that aren't
      // in this edit's MMD).
      //
      // Survival note (post-Stage-6 Finding-5 retirement, 2026-05-25):
      // loadZIPContents and applyRecoveredSession were migrated to the
      // Stage 6 reconcile pattern (_translateBlobUrlsToCdnForMMD +
      // buildFromMMD + _cleanupBuildFromMMDRemoved). This loop survives
      // because it carries a third referential form via
      // imageFilenameMap[id].filename formatted as "images/<filename>" —
      // ZIP edits store relative paths inside the archive, and buildFromMMD's
      // URL-only matching does not reproduce that fallback. Migration is
      // deferred to Stage 7; see F-B in
      // pre-stage-7-discoveries-stage6-post-close-audit.md.
      if (this.imageRegistry) {
        const editImageUrls = new Set();
        const imgRegex = /!\[[^\]]*\]\(([^)]+)\)/g;
        let match;
        while ((match = imgRegex.exec(editContent)) !== null) {
          editImageUrls.add(match[1]);
        }

        const allImages = this.imageRegistry.getAllImages();
        let purgedCount = 0;
        for (const img of allImages) {
          const blobUrl =
            this.imageBlobUrlMap?.get(img.originalUrl) || img.originalUrl;
          // Also check relative path from filenameMap (ZIP edits store relative paths)
          const fnEntry = this.imageFilenameMap?.[img.id];
          const relativePath = fnEntry?.filename
            ? `images/${fnEntry.filename}`
            : null;
          const isReferenced =
            editImageUrls.has(blobUrl) ||
            editImageUrls.has(img.originalUrl) ||
            (relativePath && editImageUrls.has(relativePath));
          if (!isReferenced) {
            logDebug(
              `loadZIPEdit: purging ghost registry entry ${img.id} (status: ${img.status})`,
            );
            this.imageRegistry.removeImage(img.id);
            purgedCount++;
          }
        }
        if (purgedCount > 0) {
          logInfo(
            `loadZIPEdit: purged ${purgedCount} ghost registry entry/entries`,
          );
        }
        // VS-5: as the ZIP original does, so the mirror matches what is shown.
        if (rebuilt.rebuilt) this.imageRegistry._writeMirrorNow();
      }

      // Reinitialise display layer with correct image count
      this.initialiseDisplayLayer(editContent);

      this.loadMMDContent(editContent, originalMMD);
      this.updateSessionStatus("saved");
      this.hasUnsavedChanges = false;
      this.hasContextEdits = false;

      // Update manage images button state (count may have changed)
      this.updateManageImagesButtonState();

      const dateStr = zipEdit.timestamp
        ? new Date(zipEdit.timestamp).toLocaleString("en-GB")
        : "unknown date";
      this.showNotification(`Loaded ZIP edit from ${dateStr}`, "success");
    }
  };

  /**
   * Show the "Switch Version" button near session controls
   * @private
   */
  proto.showSwitchVersionButton = function () {
    // Check if button already exists
    let switchBtn = document.getElementById("resume-switch-version-btn");

    if (!switchBtn) {
      // Find a suitable container - prefer the header area with New Session button
      const newSessionBtn = this.elements.newSessionBtn;
      const container =
        newSessionBtn?.parentElement || this.elements.workingArea;

      if (!container) {
        logWarn("Cannot show switch version button - no container found");
        return;
      }

      // Create the button
      switchBtn = document.createElement("button");
      switchBtn.type = "button";
      switchBtn.id = "resume-switch-version-btn";
      switchBtn.className =
        "resume-btn resume-btn-secondary resume-switch-version-btn";
      switchBtn.innerHTML = `${getIcon("refresh")} Other versions`;

      // MS-2: the same words as a description, not a title. Hidden, so it is
      // read with the button and not again as a line of its own.
      const hint = document.createElement("span");
      hint.id = "resume-switch-version-hint";
      hint.hidden = true;
      hint.textContent = "Switch to a different saved version";
      switchBtn.setAttribute("aria-describedby", hint.id);

      switchBtn.addEventListener("click", () => this.reshowSessionSelector());

      // Insert before the New Session button if possible, otherwise at start of container
      if (newSessionBtn && newSessionBtn.parentElement === container) {
        container.insertBefore(switchBtn, newSessionBtn);
      } else {
        container.insertBefore(switchBtn, container.firstChild);
      }
      switchBtn.after(hint);

      logDebug("Switch version button created");
    }

    // DEFENSIVE: Ensure button is truly visible
    switchBtn.hidden = false;
    switchBtn.style.display = ""; // Clear any inline display:none
    switchBtn.removeAttribute("aria-hidden");

    logDebug("Switch version button shown", {
      hidden: switchBtn.hidden,
      display: getComputedStyle(switchBtn).display,
    });
  };

  /**
   * Hide the "Switch Version" button
   * @private
   */
  proto.hideSwitchVersionButton = function () {
    const switchBtn = document.getElementById("resume-switch-version-btn");
    if (switchBtn) {
      switchBtn.hidden = true;
    }
  };

  /**
   * Show the "Download Updated ZIP" button when session has edits
   * @private
   */
  proto.showDownloadUpdatedButton = function () {
    // Check if button already exists
    let downloadBtn = document.getElementById("resume-download-updated-btn");

    if (!downloadBtn) {
      // Find a suitable container - prefer the header area with New Session button
      const newSessionBtn = this.elements.newSessionBtn;
      const container =
        newSessionBtn?.parentElement || this.elements.workingArea;

      if (!container) {
        logWarn("Cannot show download updated button - no container found");
        return;
      }

      // Create the button
      downloadBtn = document.createElement("button");
      downloadBtn.type = "button";
      downloadBtn.id = "resume-download-updated-btn";
      downloadBtn.className =
        "resume-btn resume-btn-primary resume-download-updated-btn";
      downloadBtn.innerHTML = `${getIcon("download")} Save my work (ZIP)`;

      downloadBtn.addEventListener("click", () =>
        this.triggerUpdatedZIPDownload(),
      );

      // Insert at the start of container (before other buttons)
      const switchBtn = document.getElementById("resume-switch-version-btn");
      if (switchBtn && switchBtn.parentElement === container) {
        container.insertBefore(downloadBtn, switchBtn);
      } else if (newSessionBtn && newSessionBtn.parentElement === container) {
        container.insertBefore(downloadBtn, newSessionBtn);
      } else {
        container.insertBefore(downloadBtn, container.firstChild);
      }

      logDebug("Download updated button created");
    }

    // Ensure button is visible
    downloadBtn.hidden = false;
    downloadBtn.style.display = "";
    downloadBtn.removeAttribute("aria-hidden");

    logDebug("Download updated button shown");
  };

  /**
   * Hide the "Download Updated ZIP" button
   * @private
   */
  proto.hideDownloadUpdatedButton = function () {
    const downloadBtn = document.getElementById("resume-download-updated-btn");
    if (downloadBtn) {
      downloadBtn.hidden = true;
    }
  };

  /**
   * Trigger download of updated ZIP with edits
   * @private
   */
  proto.triggerUpdatedZIPDownload = async function () {
    logInfo("Triggering updated ZIP download...");

    try {
      // Use the existing downloadUpdatedZIP method which handles everything
      await this.downloadUpdatedZIP();
    } catch (error) {
      logError("Failed to trigger updated ZIP download:", error);
      this.showNotification(
        "Failed to download ZIP: " + error.message,
        "error",
      );
    }
  };

  /**
   * Reshow the session selector banner
   * @private
   */
  proto.reshowSessionSelector = function () {
    const sourceFilename = this.restoredSession?.source?.filename;
    if (!sourceFilename) {
      logWarn("Cannot reshow session selector - no source filename");
      return;
    }

    // Get all matching sessions (not just newer ones)
    const allSessions = this.checkForMatchingSessions(sourceFilename);

    // CH-1: checkForMatchingSessions has already dropped a copy that holds no
    // edit (text AND authored registry both unchanged). The text-only re-filter
    // this method used to apply hid an alt-only edit, which leaves the text
    // untouched. What is dropped HERE is a stored copy that IS the ZIP as saved:
    // it is that entry, not a second one.
    const sessionsWithEdits = allSessions.filter(
      (session) => !this._storedEqualsArchive(session),
    );

    logDebug("Session filtering:", {
      total: allSessions.length,
      listed: sessionsWithEdits.length,
    });

    // Nothing to switch to only when no stored copy differs from the archive and
    // the version on screen IS the ZIP as saved. A person who has edited since
    // (unsaved) still has the ZIP as saved to go back to.
    const liveText = this.getCurrentMMDContent?.() || this.restoredSession?.currentMMD || "";
    const onScreenIsArchive =
      !this.hasUnsavedChanges &&
      this._normaliseMMDForComparison(liveText) ===
        this._normaliseMMDForComparison(this._archiveSavedMMD()) &&
      this._registryEditsDiffer({ registrySnapshot: this._registrySnapshot?.({ keepStale: true }) }) !== true;

    if (sessionsWithEdits.length === 0 && onScreenIsArchive) {
      this.showNotification("No alternative versions available", "info");
      return;
    }

    // Store sessions reference for validation (use filtered list)
    this._recoverySessions = sessionsWithEdits;

    // DEFENSIVE: Validate _currentSessionIndex against actual content
    const actualVersion = this.getCurrentVersionType();
    // CH-1: getCurrentVersionType reads the TEXT alone, so a stored copy that
    // differs from the archive only in its registry (an alt-only edit) reads as
    // the ZIP. Now that such a copy is listed, identify it by the registry on
    // screen: the listed copy whose snapshot is the live one.
    if (actualVersion.type !== "localStorage" && !onScreenIsArchive) {
      const liveKey = this._registrySnapshotKey({ registrySnapshot: this._registrySnapshot?.({ keepStale: true }) });
      const onScreen = liveKey
        ? sessionsWithEdits.findIndex(
            (s) =>
              this._normaliseMMDForComparison(s.data?.current || "") ===
                this._normaliseMMDForComparison(liveText) &&
              this._registryEditsDiffer(s.data, liveKey) === false,
          )
        : -1;
      if (onScreen >= 0) actualVersion.index = onScreen;
    }
    if (actualVersion.index !== this._currentSessionIndex) {
      logWarn(
        `Index mismatch in reshowSessionSelector: stored=${this._currentSessionIndex}, actual=${actualVersion.index}`,
      );
      this._currentSessionIndex = actualVersion.index;
    }

    logDebug("Reshowing session selector", {
      sessionCount: allSessions.length,
      currentIndex: this._currentSessionIndex,
      versionType: actualVersion.type,
    });

    // Show banner with validated current selection
    this.showSessionRecoveryBanner(
      sessionsWithEdits,
      (sessionInfo) => this.applyRecoveredSession(sessionInfo),
      () => logDebug("Session selector closed"),
      {
        isReshow: true,
        currentSessionIndex: this._currentSessionIndex,
      },
    );
  };

  /**
   * Get the index of the selected session from radio buttons
   * @returns {number|null} Selected index or null
   * @private
   */
  proto.getSelectedSessionIndex = function () {
    const selected = document.querySelector(
      'input[name="resume-session-choice"]:checked',
    );
    if (selected) {
      return parseInt(selected.value, 10);
    }
    return null;
  };

  /**
   * Clear multiple stored sessions from localStorage
   * @param {Array} sessions - Sessions to clear
   * @private
   */
  proto.clearMatchingSessions = function (sessions) {
    sessions.forEach((session) => {
      try {
        localStorage.removeItem(session.key);
        logDebug("Cleared stored session:", session.key);
      } catch (error) {
        logWarn("Failed to clear stored session:", session.key, error);
      }
    });
  };

  /**
   * S6-1e (B-D1): remove stored sessions for one file that hold no edit and
   * the same registry as the archive just restored, and nothing else. A
   * session qualifies only when its current text equals its baseline AND its
   * registry snapshot key equals the held archive key; the session now in
   * use is never removed. checkForMatchingSessions drops such sessions before
   * the chooser cleanup can see them, so repeated hand-overs piled them up.
   * @param {string} sourceFilename - the file the archive was made for
   * @param {{keepKey?: ?string}} [options] - storage key to leave alone
   * @returns {string[]} the storage keys removed
   */
  proto.pruneUnchangedSessions = function (sourceFilename, { keepKey = null } = {}) {
    const removed = [];
    const archiveKey = this._archiveSnapshotKey;
    if (!sourceFilename || typeof archiveKey !== "string" || archiveKey === "") return removed;
    const wanted = sourceFilename.replace(/\.[^/.]+$/, "");

    Object.keys(localStorage)
      .filter((k) => k.startsWith("mathpix-resume-session") && k !== keepKey)
      .forEach((key) => {
        try {
          const data = JSON.parse(localStorage.getItem(key));
          const storedName = data?.sourceFileName || data?.sourceFilename || "";
          if (!storedName || storedName.replace(/\.[^/.]+$/, "") !== wanted) return;
          const current = data.current || "";
          const baseline = this._coerceStoredMMDField(data.baseline) || "";
          if (!current || !baseline || current !== baseline) return;
          // S6-1f (B-D1a): a different picture set is not an edit
          if (this._registryEditsDiffer(data) !== false) return;
          // QZ-33b: a saved quiz that differs from the archive's is work, not an empty copy
          if (this._quizEditsDiffer?.(data) === true) return;
          // NS-1: and saved notes that differ from the archive's are work too
          if (this._notesEditsDiffer?.(data) === true) return;
          localStorage.removeItem(key);
          removed.push(key);
        } catch (e) {
          logDebug("Prune skipped an unreadable stored entry:", key);
        }
      });

    if (removed.length > 0) logInfo("Pruned unchanged stored sessions:", removed);
    return removed;
  };

  /**
   * Clear a stored session from localStorage
   * @param {string} key - Session storage key
   * @private
   */
  proto.clearStoredSession = function (key) {
    try {
      localStorage.removeItem(key);
      logDebug("Cleared stored session:", key);
    } catch (error) {
      logWarn("Failed to clear stored session:", error);
    }
  };

  /**
   * Apply recovered localStorage edits to current session
   * @param {Object} sessionInfo - Session info with recovered data
   * @private
   */
  proto.applyRecoveredSession = async function (sessionInfo) {
    // VS-3d: the Manage images button stays disabled while a stored version is
    // applied, as it does during a restore (RL-2) and an archive-original load
    // (VS-2). A hold the caller already took (restoreSession's) is left alone,
    // so the nested release cannot reopen the window that outer hold closes.
    const alreadyHeld = this.elements?.manageImagesBtn?.disabled === true;
    if (!alreadyHeld) this._setManageImagesBusy?.({ busy: true });
    try {
      await applyRecoveredSessionBody.call(this, sessionInfo);
    } finally {
      if (!alreadyHeld) this._setManageImagesBusy?.({ busy: false });
    }
  };

  /**
   * The ONE line spoken when a stored version is applied (VS-3d, GR-D5, placement
   * contract rule C10). The clause is composed INTO the existing sentence, never
   * raised as a second announcement. Exposed on the class and read at call time,
   * so a suite row matches the spoken line by identity.
   * @param {string} dateText - the version's date, already formatted
   * @param {{snapshotUnreadable?: boolean}} [flags]
   * @returns {string}
   */
  function recoveredVersionLine(
    dateText,
    { snapshotUnreadable = false, bannerSentence = null } = {},
  ) {
    // VS-5: the banner sentence sits after the version and BEFORE the clause,
    // so the clause stays last.
    const base = bannerSentence
      ? `Loaded version from ${dateText}. ${bannerSentence}`
      : `Loaded version from ${dateText}`;
    if (!snapshotUnreadable) return base;
    const stop = /[.!?]$/.test(base) ? "" : ".";
    return `${base}${stop} The saved picture descriptions could not be read.`;
  }
  MathPixSessionRestorer.recoveredVersionLine = recoveredVersionLine;

  /**
   * VS-5: the sentence the auto-restored banner used to announce on its own,
   * now composed into the one restore line. Same wording and en-GB formatting
   * as the banner's own date and time. Exposed for suite rows.
   * @param {number} lastModified - timestamp of the auto-restored session
   * @returns {string}
   */
  function autoRestoredBannerSentence(lastModified) {
    const when = new Date(lastModified);
    const dateStr = when.toLocaleDateString("en-GB", {
      day: "numeric",
      month: "short",
      year: "numeric",
    });
    const timeStr = when.toLocaleTimeString("en-GB", {
      hour: "2-digit",
      minute: "2-digit",
    });
    return `Your edit from ${dateStr} at ${timeStr} was automatically restored from browser storage.`;
  }
  MathPixSessionRestorer.autoRestoredBannerSentence = autoRestoredBannerSentence;

  async function applyRecoveredSessionBody(sessionInfo) {
    logInfo("Applying recovered session edits");

    const data = sessionInfo.data;

    // Update current session with recovered edits
    if (this.restoredSession && data.current) {
      // PM-1 (PM-D1b): a stored version written before page markers existed
      // gets them here, from the raw OCR text and the lines data the session
      // already holds. Idempotent: a version that carries markers is unchanged.
      this.restoredSession.currentMMD = MathPixSessionRestorer.prototype._applyPageMarkers.call(this, {
        workingMMD: data.current,
        originalMMD: this.restoredSession.results?.mmd,
        linesData: this.restoredSession.linesData,
      });

      // QZ-33b: the version's practice quiz, through the full check. Absent
      // field: nothing changes. Through the prototype so a restorer-shaped
      // stand-in without the method still applies the version.
      await MathPixSessionRestorer.prototype.restoreQuizFromRecord.call(this, data);

      // NS-1: the version's notes. Absent field and no older notes: nothing
      // changes (the ZIP's own notes stay). This also mends a gap measured at
      // NS-0: applying a stored version never copied `aiEnhanced` back.
      await MathPixSessionRestorer.prototype.restoreNotesFromRecord.call(this, data);

      // LT-2c-2: the version's stored line ties replace the held ones (or none). Says nothing; a refused field
      // leaves what is held as it was.
      await MathPixSessionRestorer.prototype.restoreLineTiesFromRecord.call(this, data);

      // VS-3d: a version stored with a registry snapshot (VS-3c) restores the
      // registry, the pictures and the document from it, not from the mirror.
      // Absent field: today's path unchanged (migration). Present and refused:
      // today's path too, and the spoken line carries the GR-D5 clause.
      let snapshotApplied = false;
      let snapshotUnreadable = false;
      if (data.registrySnapshot !== undefined && this.imageRegistry) {
        let snapshotResult = null;
        try {
          snapshotResult = await this._restoreRegistryFromSnapshot(
            data.registrySnapshot,
            { mmd: this.restoredSession.currentMMD, render: false },
          );
        } catch (snapshotError) {
          logWarn(
            "applyRecoveredSession: registry snapshot restore threw; falling back.",
            snapshotError,
          );
        }
        if (snapshotResult && snapshotResult.applied) {
          snapshotApplied = true;
          // The mirror is the fallback's source after a reload: write it once
          // from the restored registry so the fallback sees this version.
          this.imageRegistry._writeMirrorNow?.();
          logInfo(
            `applyRecoveredSession: restored from snapshot, relinked=${snapshotResult.relinked} reextracted=${snapshotResult.reextracted} fromCache=${snapshotResult.fromCache} missingBytes=${snapshotResult.missingBytes.length}`,
          );
        } else {
          snapshotUnreadable = true;
          logWarn(
            `applyRecoveredSession: registry snapshot not usable (${snapshotResult?.reason || "restore threw"}); using the rebuild and mirror path`,
          );
        }
      }

      // Phase 8G: Normalise stored content to CDN URLs, then rewrite to fresh blob URLs
      // Stored content may contain: CDN URLs (post-fix), fresh blobs (current session),
      // or stale blobs (previous page loads that getMMDForAPI cannot reverse)
      if (
        !snapshotApplied &&
        this.imageBlobUrlMap.size > 0 &&
        this.restoredSession.currentMMD
      ) {
        // Step 1: Try standard normalisation (handles CDN URLs and fresh blob URLs)
        //
        // F-M async-conversion fallout: getMMDForAPI became async in F-M Phase 4
        // (it now encodes image bytes to dataURIs via canvas.toBlob). The await
        // below is the correctness fix — previously this assigned an unawaited
        // Promise, so `normalisedContent.includes` threw
        // "normalisedContent.includes is not a function" whenever this branch ran.
        //
        // Throwaway-encoding note (deferred follow-up): the result here is used
        // ONLY to reverse blob URLs for stale-blob detection. Steps 3–4 below
        // rewrite back to blob URLs, so the dataURIs getMMDForAPI embeds are
        // discarded — wasteful encoding on this path. A lighter blob→CDN reverse
        // (e.g. _translateBlobUrlsToCdnForMMD in session-restorer-images.js) would
        // avoid it, but switching the helper changes user-added-image handling in
        // ways that need browser verification, so it is left for a tested follow-up.
        let normalisedContent = await this.getMMDForAPI(
          this.restoredSession.currentMMD,
        );

        // Defensive (belt-and-braces): getMMDForAPI should resolve to a string,
        // but session restore is a critical path — guard against any future
        // return-type surprise so it degrades gracefully rather than throwing and
        // aborting the whole restore. Fall back to the raw recovered content.
        if (typeof normalisedContent !== "string") {
          logWarn(
            "applyRecoveredSession: getMMDForAPI did not resolve to a string; " +
              "skipping stale-blob normalisation and using raw recovered content",
            { resolvedType: typeof normalisedContent },
          );
          normalisedContent = this.restoredSession.currentMMD;
        }

        // Step 2: If stale blob URLs remain, fall back to positional replacement
        // using CDN URLs from the raw ZIP original (which was never rewritten)
        if (normalisedContent.includes("blob:")) {
          const rawZipMMD = this.restoredSession.results?.mmd || "";
          const cdnUrls = [];
          // MX-2: the host pattern is the registry's, so an eu-cdn document is
          // recognised too. Resolved here, at call time, because the registry
          // script loads after this mixin.
          const cdnRegex =
            window.MathPixImageRegistry?.createCdnUrlRegex?.() || null;
          if (!cdnRegex) {
            logWarn(
              "applyRecoveredSession: image registry not loaded; stale-blob fallback skipped",
            );
          }
          let match;
          while (cdnRegex && (match = cdnRegex.exec(rawZipMMD)) !== null) {
            cdnUrls.push(match[0]);
          }

          if (cdnUrls.length > 0) {
            let urlIndex = 0;
            normalisedContent = normalisedContent.replace(
              /blob:[^\s)}"\\]+/g,
              () => (urlIndex < cdnUrls.length ? cdnUrls[urlIndex++] : ""),
            );
            logInfo(
              `Replaced ${urlIndex} stale blob URL(s) via positional matching`,
            );
          }
        }

        // Step 3: Rewrite relative paths (from Phase 8H.3 ZIP saves) to blob URLs
        normalisedContent =
          this.rewriteRelativePathsToBlobUrls(normalisedContent);

        // Step 4: Rewrite CDN URLs to fresh blob URLs for local display
        this.restoredSession.currentMMD =
          this.rewriteMMDWithBlobUrls(normalisedContent);
        logDebug("Normalised and rewrote image URLs in recovered session");

        // Phase 4a.5: sync registry's mmdReference fields to blob-URL form
        // so reconcileRecoveredImages and the Fix 13 purge below see consistent
        // references between the registry and the live MMD.
        this.syncRegistryReferencesToBlobUrls();
      }

      // Step 5 (Phase 8H.3): Reconcile recovered images — resolve placeholders and legacy data URIs
      // Phase 9 Feature 2: Pre-fetch cached images for placeholder resolution
      // (The snapshot branch has done this inside _restoreRegistryFromSnapshot.)
      if (!snapshotApplied) {
        const cachedImages = await this._prefetchCachedImages();
        this.restoredSession.currentMMD = this.reconcileRecoveredImages(
          this.restoredSession.currentMMD,
          cachedImages,
        );
      }

      // Step 5b: Generate dataUris for cache-recovered images
      // reconcileRecoveredImages is synchronous so cannot await FileReader;
      // do it here where we have an async context.
      const allImages = snapshotApplied
        ? []
        : this.imageRegistry?.getAllImages() || [];
      for (const img of allImages) {
        if (
          (img.source === "cache-recovery" || img.source === "user-upload") &&
          !img.dataUri &&
          img.blob instanceof Blob
        ) {
          try {
            const dataUri = await new Promise((resolve, reject) => {
              const reader = new FileReader();
              reader.onloadend = () => resolve(reader.result);
              reader.onerror = () => reject(reader.error);
              reader.readAsDataURL(img.blob);
            });
            if (dataUri) {
              // Discovery 23 — restore-time housekeeping. Generating a
              // missing dataUri from the recovered blob is bookkeeping;
              // replaceImage would wrongly flip status to "user-replaced".
              this.imageRegistry.syncDataUriForRestore(img.id, dataUri);
              logDebug(
                `Generated dataUri for recovered image ${img.id} (${(dataUri.length / 1024).toFixed(1)} KB)`,
              );
            }
          } catch (err) {
            logWarn(`Failed to generate dataUri for ${img.id}: ${err.message}`);
          }
        }
      }

      // Sync registry to recovered MMD — purge entries not referenced in
      // the working content. Replaces the markdown-only Fix-13 ghost-purge
      // loop with the Stage 6 reconcile pattern (per Finding 5 of
      // stage-6-planning-decisions.md and Phase 3 of the post-close interlude).
      //
      // The recovered MMD is in blob form here (Step 4 above rewrote it via
      // rewriteMMDWithBlobUrls). Phase A translates back to CDN form so
      // buildFromMMD's hash(url+lineNumber) IDs align with the registry's
      // CDN-derived IDs (same Finding 10 fix as Phase 2b of the manager-open
      // path). Phase D restores blob form to mmdReference for findImage and
      // the live editor (the line-1586 syncRegistryReferencesToBlobUrls call
      // ran BEFORE this block; this second call restores blob form after
      // buildFromMMD's matched-entry refresh).
      if (this.imageRegistry && !snapshotApplied) {
        const workingMMD = this.restoredSession.currentMMD;
        const cdnMMD = this._translateBlobUrlsToCdnForMMD(workingMMD);
        const setDiff = this.imageRegistry.buildFromMMD(cdnMMD);
        await this._cleanupBuildFromMMDRemoved(setDiff.removed);
        this.syncRegistryReferencesToBlobUrls();
        logInfo(
          `applyRecoveredSession: setDiff added=${setDiff.added.length} removed=${setDiff.removed.length}`,
        );

        // Registry mirror hydrate (read side). buildFromMMD has just rebuilt the
        // registry from the recovered MMD with provenance sources null — the
        // autosave store never carried them. Restore those source labels and
        // their content from the localStorage mirror, matched by originalUrl.
        // The key literal matches MIRROR_REGISTRY_KEY in mathpix-image-registry.js;
        // declared locally because the two scopes share no import, exactly as the
        // context mirror declares its key literal locally.
        const MIRROR_REGISTRY_KEY = "mathpix-registry-current";
        let registryMirror = null;
        try {
          const rawMirror = localStorage.getItem(MIRROR_REGISTRY_KEY);
          if (rawMirror) registryMirror = JSON.parse(rawMirror);
        } catch (mirrorError) {
          logWarn(
            "applyRecoveredSession: registry mirror read/parse failed; skipping hydrate.",
            mirrorError,
          );
        }
        if (registryMirror) {
          // DEC-1: setDiff.added carries the ids buildFromMMD just created (an
          // array of id strings). Passing it lets the hydrate restore the
          // decorative flag for those entries only — a created entry's false is
          // a default nobody chose, whereas a matched entry's false may be a
          // person deliberately unticking the box and is left alone.
          //
          // RL-1: on a reload the registry was rebuilt from the archive's own
          // JSON before this point, so buildFromMMD MATCHES every entry and
          // setDiff.added is empty — which left the decorative flag (carried
          // by the mirror alone, since the document writes it as an empty alt)
          // unrestorable on exactly the path DEC-1 was written for. An entry
          // nobody has touched this session (decorative false AND isModified
          // not true) holds a default nobody chose, the same reading DEC-1
          // gives a created entry. A deliberate untick goes through
          // updateDecorative, which sets isModified, so it stays refused.
          const untouchedIds = this.imageRegistry
            .getAllImages()
            .filter((entry) => !entry.decorative && entry.isModified !== true)
            .map((entry) => entry.id);
          const hydrateResult = this.imageRegistry.hydrateFromMirror(
            registryMirror,
            [...setDiff.added, ...untouchedIds],
          );
          logInfo(
            `applyRecoveredSession: registry mirror hydrate matched=${hydrateResult.matched} applied=${hydrateResult.applied} decorativeApplied=${hydrateResult.decorativeApplied}`,
          );
          // FI-19a: code the mirror gave back is checked against the picture's bytes.
          await this._verifyTikzDigests?.();
        } else {
          logDebug("applyRecoveredSession: no registry mirror to hydrate.");
        }
      }

      this.restoredSession.loadedFromKey = sessionInfo.key;

      // Copy undo/redo stacks — reconstitute stored URLs to blob URLs (Fix F13)
      // Stored entries use CDN URLs and [user-image:] placeholders (from getMMDForStorage).
      // Rewrite them to blob URLs so undo/redo works after a refresh.
      const reconstituteUndoEntry = (entry) => {
        if (typeof entry !== "string") return entry;
        // Step 1: CDN → blob for OCR images
        let reconstituted = this.rewriteMMDWithBlobUrls(entry);
        // Step 2: Resolve [user-image:] placeholders from registry
        if (this.imageRegistry && reconstituted.includes("[user-image:")) {
          const allImgs = this.imageRegistry.getAllImages();
          for (const img of allImgs) {
            if (
              img.source === "user-upload" ||
              img.status === "user-added" ||
              img.source === "cache-recovery"
            ) {
              if (!img.originalUrl) continue;
              const fnEntry = this.imageFilenameMap?.[img.id];
              const withFilename = fnEntry?.filename
                ? `[user-image:${img.id}|${fnEntry.filename}]`
                : null;
              const withoutFilename = `[user-image:${img.id}]`;
              if (withFilename) {
                reconstituted = reconstituted.replaceAll(
                  withFilename,
                  img.originalUrl,
                );
              }
              reconstituted = reconstituted.replaceAll(
                withoutFilename,
                img.originalUrl,
              );
            }
          }
        }
        return reconstituted;
      };

      this.undoStack = (data.undoStack || []).map(reconstituteUndoEntry);
      this.redoStack = (data.redoStack || []).map(reconstituteUndoEntry);

      // MS-16: the version's "corrected by AI" mark and its correction steps. Without
      // this the mark was empty in memory and the next save wrote it away. A mark
      // that named the stored text is pointed at the same text as it now reads.
      const storedMark = data.aiEnhanced || null;
      const mark =
        storedMark && storedMark.content === data.current
          ? { ...storedMark, content: this.restoredSession.currentMMD }
          : storedMark;
      this.restoredSession.aiMarkSteps = data.aiMarkSteps || [];
      MathPixSessionRestorer.prototype._setAIMark?.call(this, mark);

      // Load the recovered content into UI
      // Use rewritten currentMMD (blob URLs), not raw localStorage data (CDN URLs)
      this.loadMMDContent(
        this.restoredSession.currentMMD,
        this.restoredSession.originalMMD,
      );

      // Update UI state
      this.updateUndoRedoButtons();
      this.updateSessionStatus("saved");
      this.hasUnsavedChanges = false;
      this.hasContextEdits = false;

      // Show the switch version button
      this.showSwitchVersionButton();

      const date = new Date(data.lastModified).toLocaleString();
      const versionLine = MathPixSessionRestorer.recoveredVersionLine(date, {
        snapshotUnreadable,
        bannerSentence:
          sessionInfo.deferNotification === true
            ? sessionInfo.bannerSentence || null
            : null,
      });
      if (sessionInfo.deferNotification === true) {
        // VS-3d-2 (rule C10): the upload path speaks ONE line. restoreSession
        // composes this into its outcome line instead of raising a second
        // polite line 2 to 3 ms before it, which replaced this one.
        this._pendingVersionLine = versionLine;
      } else {
        this.showNotification(versionLine, "success");
      }
    }
  }

  /**
   * Hide the resume mode interface
   */
  proto.hide = function () {
    logDebug("Hiding resume mode");

    if (this.elements.container) {
      this.elements.container.style.display = "none";
    }
  };

  console.log("[SessionRestorer] Sessions mixin loaded");
})();
