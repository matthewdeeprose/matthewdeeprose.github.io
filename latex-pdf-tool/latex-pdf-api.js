/**
 * ═══════════════════════════════════════════════════════════════════════════
 * LATEX PDF TOOL — the service client (window.LatexPdfApi)
 * ═══════════════════════════════════════════════════════════════════════════
 *
 * Talks to the LaTeX PDF service (tools/latex-pdf/docs/API.md). No DOM here.
 * The page never holds a key: the token is the person's own University
 * sign-in, taken from EntraAuth for the "latexPdf" scope.
 *
 * What it returns instead of throwing: every call resolves to a plain result
 * object, { ok, status, body, failure } where `failure` is one of
 *   "no-sign-in"  nobody is signed in, or no token could be had
 *   "signed-out"  the service said 401 (token missing or expired)
 *   "forbidden"   403: signed in, but this account may not use the service
 *   "timeout"     no answer in REQUEST_TIMEOUT_MS
 *   "network"     the request never completed (cold start refusal, offline, CORS)
 *   "cancelled"   the page cancelled it (tool closed, new run)
 *   null          the service answered; read `status` and `body.error`
 *
 * Architecture: IIFE with a window global, no import/export.
 * ═══════════════════════════════════════════════════════════════════════════
 */

window.LatexPdfApi = (function () {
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
    if (shouldLog(LOG_LEVELS.ERROR)) console.error("[LatexPdfApi]", message, ...args);
  }
  function logWarn(message, ...args) {
    if (shouldLog(LOG_LEVELS.WARN)) console.warn("[LatexPdfApi]", message, ...args);
  }
  function logInfo(message, ...args) {
    if (shouldLog(LOG_LEVELS.INFO)) console.log("[LatexPdfApi]", message, ...args);
  }
  function logDebug(message, ...args) {
    if (shouldLog(LOG_LEVELS.DEBUG)) console.log("[LatexPdfApi]", message, ...args);
  }

  const FAILURE = Object.freeze({
    NO_SIGN_IN: "no-sign-in",
    SIGNED_OUT: "signed-out",
    FORBIDDEN: "forbidden",
    TIMEOUT: "timeout",
    NETWORK: "network",
    CANCELLED: "cancelled",
  });

  const HTTP = Object.freeze({ ACCEPTED: 202, UNAUTHORISED: 401, FORBIDDEN: 403, NOT_FOUND: 404, TOO_MANY: 429, SERVER_ERROR: 500 });

  // Build jobs (4.10b; API.md § Build jobs). A job is the same build as /build, but no request waits for it.
  const JOB_STATE = Object.freeze({ RUNNING: "running", DONE: "done", FAILED: "failed", CANCELLED: "cancelled" });
  // API.md § What a front end does: ask about every 5 s. Each ask also keeps the job alive (the 90 s abandon rule).
  const JOB_POLL_SECONDS = 5;
  // A poll that does not complete (a network blip) is tried again at the next tick; this many in a row ends the wait.
  const JOB_POLL_MAX_MISSES = 3;
  // The fields of a job's status that are about the job, not the /build body it carries.
  const JOB_META_FIELDS = Object.freeze(["id", "state", "stage", "pass", "maxPasses", "elapsedMs", "limitMs", "httpStatus", "cancelReason", "result"]);

  // One controller per request in flight, so cleanup() can cancel them all.
  const inFlight = new Set();
  let retryTimer = null;
  let retryResolve = null;

  function config() {
    return window.LatexPdfConfig.CONFIG;
  }

  // ── Token ─────────────────────────────────────────────────────────────────

  /** True when the sign-in module exists and a University account is signed in. */
  function isSignedIn() {
    return Boolean(window.EntraAuth && typeof window.EntraAuth.isSignedIn === "function" && window.EntraAuth.isSignedIn());
  }

  /**
   * A fresh token for the LaTeX scope, or null. ensureFresh resolves to null on
   * every failure (it catches inside), so the guard is on the return value.
   */
  async function getToken() {
    if (!isSignedIn() || typeof window.EntraAuth.ensureFresh !== "function") return null;
    try {
      const token = await window.EntraAuth.ensureFresh(config().SCOPE_NAME);
      return typeof token === "string" && token.trim() ? token.trim() : null;
    } catch (error) {
      logWarn("ensureFresh threw", error);
      return null;
    }
  }

  // ── One request ───────────────────────────────────────────────────────────

  /**
   * One request to the service, with a timeout and a cancel handle.
   *
   * @param {string} method
   * @param {string} path - "/health", "/check" or "/build"
   * @param {{token?:string|null, body?:string, contentType?:string, timeoutMs?:number}} [options]
   * @returns {Promise<{ok:boolean, status:number, body:*, failure:string|null, headers:Object}>}
   */
  async function request(method, path, options) {
    const opts = options || {};
    const controller = new AbortController();
    inFlight.add(controller);
    let timedOut = false;
    const timer = setTimeout(function () {
      timedOut = true;
      controller.abort();
    }, opts.timeoutMs || config().REQUEST_TIMEOUT_MS);

    const headers = {};
    if (opts.token) headers.Authorization = "Bearer " + opts.token;
    if (opts.contentType) headers["Content-Type"] = opts.contentType;

    try {
      const response = await fetch(config().SERVICE_URL + path, {
        method: method,
        headers: headers,
        body: opts.body,
        signal: controller.signal,
      });
      let body = null;
      const text = await response.text();
      if (text) {
        try {
          body = JSON.parse(text);
        } catch (e) {
          body = null; // a 401 or 403 from the platform has no body or no JSON
        }
      }
      let failure = null;
      if (response.status === HTTP.UNAUTHORISED) failure = FAILURE.SIGNED_OUT;
      else if (response.status === HTTP.FORBIDDEN && !(body && body.error)) failure = FAILURE.FORBIDDEN;
      return {
        ok: response.ok,
        status: response.status,
        body: body,
        failure: failure,
        headers: { retryAfter: response.headers.get("Retry-After") },
      };
    } catch (error) {
      let failure = FAILURE.NETWORK;
      if (timedOut) failure = FAILURE.TIMEOUT;
      else if (error && error.name === "AbortError") failure = FAILURE.CANCELLED;
      logWarn("Request " + method + " " + path + " did not complete: " + failure);
      return { ok: false, status: 0, body: null, failure: failure, headers: {} };
    } finally {
      clearTimeout(timer);
      inFlight.delete(controller);
    }
  }

  /**
   * A request with the person's token. On a 401 it asks for a fresh token once
   * and tries again, so a token that expired between two requests is not shown
   * to the person as a sign-out.
   */
  async function authorised(method, path, options) {
    let token = await getToken();
    if (!token) return { ok: false, status: 0, body: null, failure: FAILURE.NO_SIGN_IN, headers: {} };
    let result = await request(method, path, Object.assign({}, options, { token: token }));
    if (result.failure === FAILURE.SIGNED_OUT) {
      token = await getToken();
      if (token) result = await request(method, path, Object.assign({}, options, { token: token }));
    }
    return result;
  }

  // ── The service's calls ───────────────────────────────────────────────────

  /**
   * Wakes the service when the tool is opened (D-30). With a token it is an
   * ordinary authenticated GET /health, and its answer carries the limits.
   * Without one it is a plain request that only wakes the container: Azure
   * answers 401, the browser may report that as a network failure because a
   * 401 from the platform carries no CORS headers, and neither is an error to
   * show. Never throws.
   *
   * @returns {Promise<{ok:boolean, status:number, body:*, failure:string|null, authenticated:boolean}>}
   */
  async function wake() {
    const token = await getToken();
    const result = await request("GET", "/health", { token: token, timeoutMs: config().WAKE_TIMEOUT_MS });
    return Object.assign({}, result, { authenticated: Boolean(token) });
  }

  /** The limits to enforce: the service's own where it reported them, else the config's. */
  function readLimits(health) {
    const fallback = config().LIMITS;
    const reported = health && health.limits ? health.limits : {};
    const merged = {};
    Object.keys(fallback).forEach(function (key) {
      const value = reported[key];
      merged[key] = typeof value === "number" && value > 0 ? value : fallback[key];
    });
    return Object.freeze(merged);
  }

  /** POST /check: the source as a raw text body. */
  function check(sourceText) {
    return authorised("POST", "/check", { body: sourceText, contentType: "text/plain; charset=utf-8" });
  }

  /**
   * POST /check with the paper's text files too (B2b, API.md § POST /check): a JSON body { source, files }, so the
   * check reads what LaTeX reads and every finding, image and bibliography entry names the file it is in. `files` maps
   * a path to its bytes in base64 and takes text files only; an image is refused.
   *
   * @param {string} sourceText
   * @param {Object<string,string>} files - path -> base64
   */
  function checkWithFiles(sourceText, files) {
    return authorised("POST", "/check", { body: JSON.stringify({ source: sourceText, files: files }), contentType: "application/json" });
  }

  /**
   * POST /convert (6.6a): a beamer deck; the reply is { source, changes, leftForAPerson, refused }.
   * With no files it is the deck as a raw text body. With the deck's other text files (6.15, API.md § POST /convert) it is a
   * JSON body { source, files }, and the reply also has `folded` and `notFolded`.
   *
   * @param {string} sourceText
   * @param {Object<string,string>|null} [files] - path -> base64 of the deck's text files, or null/empty for the raw body
   */
  function convert(sourceText, files) {
    if (files && Object.keys(files).length > 0) {
      return authorised("POST", "/convert", { body: JSON.stringify({ source: sourceText, files: files }), contentType: "application/json" });
    }
    return authorised("POST", "/convert", { body: sourceText, contentType: "text/plain; charset=utf-8" });
  }

  /**
   * POST /build. With `files` null it is a raw text body (no images are checked).
   * With an object, EVEN AN EMPTY ONE, it is JSON, because only a JSON body makes
   * the service compare the source's pictures with what was sent and answer
   * `missing-image` before LaTeX starts (API.md § Request bodies).
   * `slides` ("projector") is JSON only, so it always sends JSON; null leaves the
   * service's default, the handout (D-75).
   *
   * @param {string} sourceText
   * @param {Object<string,string>|null} files - path -> base64, or null for none
   * @param {string|null} [slides] - "projector", or null for the default handout
   */
  function build(sourceText, files, slides) {
    return authorised("POST", "/build", buildBody(sourceText, files, slides));
  }

  /** The body and content type of a build, the same for POST /build and POST /jobs (API.md § POST /jobs). */
  function buildBody(sourceText, files, slides) {
    if (slides) {
      return { body: JSON.stringify({ source: sourceText, files: files || {}, slides: slides }), contentType: "application/json" };
    }
    if (files) {
      return { body: JSON.stringify({ source: sourceText, files: files }), contentType: "application/json" };
    }
    return { body: sourceText, contentType: "text/plain; charset=utf-8" };
  }

  // ── Build jobs (4.10b) ────────────────────────────────────────────────────

  /** POST /jobs: the body /build takes. 202 with { id, statusPath }, or the refusal /build would give. */
  function startJob(sourceText, files, slides) {
    return authorised("POST", "/jobs", buildBody(sourceText, files, slides));
  }

  /** GET /jobs/{id}: the job's state, stage, pass and time; then its result or error body. 404 once it is gone. */
  function pollJob(id) {
    return authorised("GET", "/jobs/" + encodeURIComponent(id));
  }

  /** POST /jobs/{id}/cancel: stops a running job and frees the build slot. */
  function cancelJob(id) {
    return authorised("POST", "/jobs/" + encodeURIComponent(id) + "/cancel");
  }

  function cancelledResult() {
    return { ok: false, status: 0, body: null, failure: FAILURE.CANCELLED, headers: {} };
  }

  /**
   * A finished job as the result POST /build would have given (API.md § GET /jobs/{id}), so the page renders
   * and announces it exactly as before: `done` is the /build body; `failed` is /build's status and error body.
   */
  function jobOutcome(job, attempts) {
    if (job.state === JOB_STATE.DONE) {
      return { result: { ok: true, status: 200, body: job.result, failure: null, headers: {} }, gaveUp: false, attempts: attempts };
    }
    if (job.state === JOB_STATE.FAILED) {
      const body = {};
      Object.keys(job).forEach(function (key) {
        if (JOB_META_FIELDS.indexOf(key) === -1) body[key] = job[key];
      });
      const status = typeof job.httpStatus === "number" ? job.httpStatus : HTTP.SERVER_ERROR;
      return { result: { ok: false, status: status, body: body, failure: null, headers: {} }, gaveUp: false, attempts: attempts };
    }
    // Cancelled by the service (abandoned) or by a cancel this page did not make.
    return { result: cancelledResult(), gaveUp: false, attempts: attempts, jobCancelled: job.cancelReason || "requested" };
  }

  /**
   * Polls a started job every JOB_POLL_SECONDS until it ends. When the page stops asking (Stop the build,
   * leaving the tool: cancelAll cuts the wait short) it cancels the job at the service, so the one build slot
   * is freed at once rather than after the 90 s abandon rule.
   */
  async function followJob(started, h, attempts) {
    const id = started.id;
    if (h.onJobStarted) h.onJobStarted({ id: id });
    let misses = 0;
    for (;;) {
      const completed = await wait(JOB_POLL_SECONDS);
      if (!completed || (h.shouldStop && h.shouldStop())) return stopJob(id, attempts);
      const polled = await pollJob(id);
      if (polled.failure === FAILURE.CANCELLED) return stopJob(id, attempts);
      if (polled.status === HTTP.NOT_FOUND) {
        // The job is gone: the service restarted, or the result was kept too long (API.md § The rules).
        logWarn("Job " + id + " is gone (404)");
        return { result: polled, gaveUp: false, attempts: attempts, lost: true };
      }
      if (!polled.ok || !polled.body || !polled.body.state) {
        const final = polled.failure === FAILURE.SIGNED_OUT || polled.failure === FAILURE.NO_SIGN_IN || polled.failure === FAILURE.FORBIDDEN;
        misses += 1;
        if (final || misses >= JOB_POLL_MAX_MISSES) return { result: polled, gaveUp: false, attempts: attempts };
        continue;
      }
      misses = 0;
      if (polled.body.state === JOB_STATE.RUNNING) {
        if (h.onProgress) h.onProgress(polled.body);
        continue;
      }
      return jobOutcome(polled.body, attempts);
    }
  }

  async function stopJob(id, attempts) {
    logInfo("Stopping job " + id);
    await cancelJob(id);
    return { result: cancelledResult(), gaveUp: false, attempts: attempts, stopped: true };
  }

  /** Seconds to wait after a "busy" answer: the body's figure, then the header's, then the fallback. */
  function busyWaitSeconds(result) {
    const fromBody = result.body && result.body.error && result.body.error.retryAfterSeconds;
    const fromHeader = parseInt(result.headers && result.headers.retryAfter, 10);
    const chosen = [fromBody, fromHeader].find(function (n) {
      return typeof n === "number" && n > 0;
    });
    return chosen || config().BUSY_FALLBACK_RETRY_SECONDS;
  }

  function isBusy(result) {
    return result.status === HTTP.TOO_MANY && result.body && result.body.error && result.body.error.type === "busy";
  }

  /** A wait the cleanup can cut short. Resolves true if it ran its full length. */
  function wait(seconds) {
    return new Promise(function (resolve) {
      retryResolve = resolve;
      retryTimer = setTimeout(function () {
        retryTimer = null;
        retryResolve = null;
        resolve(true);
      }, seconds * 1000);
    });
  }

  /**
   * A build, retried while the service is busy (D-32). It runs as a job (4.10b): POST /jobs, then a poll
   * every 5 s until it ends, and the result comes back in the shape /build gives. A service with no jobs
   * (POST /jobs answers 404, as the live one does until 4.15 deploys) is sent POST /build exactly as before.
   *
   * @param {string} sourceText
   * @param {Object<string,string>|null} files
   * @param {{onBusy?:function({attempt:number, seconds:number, maxAttempts:number}), shouldStop?:function():boolean,
   *   onJobStarted?:function({id:string}), onProgress?:function(Object)}} [hooks]
   *   onBusy runs before each wait; the caller announces only the first. onProgress gets each running poll's body.
   * @param {string|null} [slides] - "projector", or null for the default
   * @returns {Promise<{result:Object, gaveUp:boolean, attempts:number, lost?:boolean, stopped?:boolean, jobCancelled?:string}>}
   *   lost: the job was gone when polled (404). stopped: the page stopped asking and cancelled it.
   *   jobCancelled: the service cancelled it (its reason).
   */
  async function buildWithRetry(sourceText, files, hooks, slides) {
    const h = hooks || {};
    const max = config().BUSY_MAX_ATTEMPTS;
    let attempts = 0;
    let useJobs = true;
    for (;;) {
      attempts += 1;
      const result = useJobs ? await startJob(sourceText, files, slides) : await build(sourceText, files, slides);
      if (useJobs && result.status === HTTP.NOT_FOUND) {
        logInfo("POST /jobs answered 404: this service has no jobs, so the build goes to /build");
        useJobs = false;
        attempts -= 1; // the 404 was not a try at the build
        continue;
      }
      if (useJobs && result.status === HTTP.ACCEPTED && result.body && result.body.id) return followJob(result.body, h, attempts);
      if (!isBusy(result)) return { result: result, gaveUp: false, attempts: attempts };
      if (attempts >= max) return { result: result, gaveUp: true, attempts: attempts };
      const seconds = busyWaitSeconds(result);
      if (h.onBusy) h.onBusy({ attempt: attempts, seconds: seconds, maxAttempts: max });
      const completed = await wait(seconds);
      if (!completed || (h.shouldStop && h.shouldStop())) {
        return { result: cancelledResult(), gaveUp: false, attempts: attempts, stopped: true };
      }
    }
  }

  /** Cancels every request in flight and any retry wait. Safe to call at any time. */
  function cancelAll() {
    inFlight.forEach(function (controller) {
      controller.abort();
    });
    inFlight.clear();
    if (retryTimer) {
      clearTimeout(retryTimer);
      retryTimer = null;
    }
    if (retryResolve) {
      const resolve = retryResolve;
      retryResolve = null;
      resolve(false);
    }
  }

  logDebug("Api loaded");

  return {
    FAILURE: FAILURE,
    isSignedIn: isSignedIn,
    getToken: getToken,
    wake: wake,
    readLimits: readLimits,
    check: check,
    checkWithFiles: checkWithFiles,
    convert: convert,
    build: build,
    startJob: startJob,
    pollJob: pollJob,
    cancelJob: cancelJob,
    JOB_POLL_SECONDS: JOB_POLL_SECONDS,
    buildWithRetry: buildWithRetry,
    busyWaitSeconds: busyWaitSeconds,
    isBusy: isBusy,
    cancelAll: cancelAll,
  };
})();
