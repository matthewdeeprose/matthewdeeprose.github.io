// music-audio.js
// Web Audio playback service for the Accessible Music proof of concept.
//
// The effects-and-DOM half of Stage 5: it consumes the pure schedule from
// MusicAudioSchedule and plays it through the Web Audio API, and it builds the
// Play and Stop controls into a mount element. Unlike the pure schedule file it
// owns a little state (the model, a reused AudioContext, the live oscillators,
// the played schedule and the audio-clock instant playback began at) and it
// touches the DOM. It mirrors the renderers: SYNCHRONOUS render that logs and
// returns false on bad input, and it never throws. Play-along reads the audio
// clock via getElapsed/getSchedule, started and stopped by the onPlaybackStart
// and onPlaybackStop lifecycle hooks; onNote is retained as an inert
// registration and no longer fires. Exposed as window.MusicAudio.

const MusicAudio = (function () {
  "use strict";

  // Consumer-side logging: route through the shared MusicLog when present,
  // otherwise fall back to silent no-ops so this file never logs directly.
  const log = window.MusicLog || { logError() {}, logWarn() {}, logInfo() {}, logDebug() {} };
  const { logError, logWarn, logInfo, logDebug } = log;

  // Consumer-side notifications: route through the shared MusicNotify when
  // present, otherwise fall back to silent no-ops so this file never notifies
  // directly if the notify layer is absent.
  const notify = window.MusicNotify || { info() {}, success() {}, warning() {}, error() {}, show() {} };

  // Consumer-side schedule provider: route through the shared MusicAudioSchedule
  // when present, otherwise fall back to neutral no-ops so this file never throws
  // if the schedule layer is absent.
  const schedule = window.MusicAudioSchedule || {
    buildSchedule() { return []; },
    pitchToMidi() { return null; },
    frequencyOf() { return null; },
  };

  // Gain envelope shape (seconds and peak). Short attack and release keep the
  // onset and end from clicking; the gentle peak avoids harsh output.
  const PEAK_GAIN = 0.2;
  const ATTACK_SECONDS = 0.005;
  const RELEASE_SECONDS = 0.03;

  // Attribute that marks a playback button unavailable without removing it from
  // the tab order.
  const ARIA_DISABLED = "aria-disabled";
  const MS_PER_SECOND = 1000;

  // Private module state. The model and oscillators are set in render/play and
  // cleared in stop; the AudioContext is created lazily and reused across plays.
  const state = {
    model: null,
    ctx: null,
    oscillators: [],
    onNoteCallback: null,
    onPlaybackStartCallback: null,
    onPlaybackStopCallback: null,
    playing: false,
    // The Play and Stop buttons render() built, kept so their state can be
    // changed in place (attributes only: rebuilding them would lose focus), and
    // the timer that marks the natural end of the piece.
    playButton: null,
    stopButton: null,
    endTimer: null,
    // The single audio-clock instant playback began at, and the schedule being
    // played. Play-along reads these to drive its highlight from the audio clock
    // instead of a wall-clock timer.
    playbackStart: 0,
    entries: [],
  };

  // Build the Play and Stop controls into mountEl, wired to play()/stop(), and
  // store the model. Synchronous; returns true on success and false on any
  // failure; NEVER throws. There is no success notification — the audible
  // playback is the feedback, as with the visual renderer.
  function render(model, mountEl) {
    // Guard: we need a mount element to build into. A missing mount is a wiring
    // error, not user-facing, so we log and return without notifying.
    if (!mountEl) {
      logError("Cannot render audio controls: no mount element supplied");
      return false;
    }

    state.model = model;

    // Clear any previous render from the mount before building afresh.
    mountEl.replaceChildren();

    // Text-only buttons: the visible text is the accessible name (no title, no
    // icon). The library has a "play" icon but no "stop" icon, so keep both
    // buttons text-only and consistent.
    const playButton = document.createElement("button");
    playButton.type = "button";
    playButton.textContent = "Play";
    playButton.addEventListener("click", function () {
      if (playButton.getAttribute(ARIA_DISABLED) === "true") {
        logDebug("Play press ignored: already playing");
        return;
      }
      play();
    });

    const stopButton = document.createElement("button");
    stopButton.type = "button";
    stopButton.textContent = "Stop";
    stopButton.addEventListener("click", function () {
      if (stopButton.getAttribute(ARIA_DISABLED) === "true") {
        logDebug("Stop press ignored: nothing is playing");
        return;
      }
      stop();
    });

    mountEl.appendChild(playButton);
    mountEl.appendChild(stopButton);

    // Keep the buttons and show the starting state: Play available, Stop not.
    state.playButton = playButton;
    state.stopButton = stopButton;
    setPlaybackState(false);

    logInfo("Rendered audio controls into #" + (mountEl.id || "mount"));
    return true;
  }

  // Show whether music is playing on the two buttons, by attribute only. Play is
  // aria-disabled while playing and Stop while stopped. aria-disabled (never the
  // native disabled) keeps whichever button was pressed focusable, so focus does
  // not drop onto the page. No announcement: the sound itself confirms Play.
  function setPlaybackState(isPlaying) {
    if (state.playButton) {
      if (isPlaying) state.playButton.setAttribute(ARIA_DISABLED, "true");
      else state.playButton.removeAttribute(ARIA_DISABLED);
    }
    if (state.stopButton) {
      if (isPlaying) state.stopButton.removeAttribute(ARIA_DISABLED);
      else state.stopButton.setAttribute(ARIA_DISABLED, "true");
    }
    logInfo("Playback buttons: " + (isPlaying ? "playing" : "stopped"));
  }

  // Cancel the natural-end timer, if one is pending.
  function clearEndTimer() {
    if (state.endTimer !== null) {
      clearTimeout(state.endTimer);
      state.endTimer = null;
    }
  }

  // Seconds from the start until the last scheduled sound has finished, release
  // included. Pure, so the selfTest can check it without producing sound.
  function scheduleEndSeconds(entries) {
    let end = 0;
    for (const entry of entries || []) {
      const finish = (entry.startSeconds || 0) + (entry.durationSeconds || 0);
      if (finish > end) end = finish;
    }
    return end + RELEASE_SECONDS;
  }

  // The piece has played to its end. Only the buttons change: state.playing is
  // left as it is so play-along keeps its existing end-of-piece behaviour (it
  // clears the highlight and leaves the cursor in place), and nothing is rebuilt.
  function handleNaturalEnd() {
    state.endTimer = null;
    setPlaybackState(false);
    logDebug("Playback reached the end of the piece");
  }

  // entryFrequencies(entry): the frequencies an entry should sound. Its
  // frequencies array when present (a chord has several, a single note one), else
  // the single frequency for older entries, else none for a rest. Filters out any
  // non-finite value. Pure, so the selfTest can check it without producing sound.
  function entryFrequencies(entry) {
    const e = entry || {};
    if (Array.isArray(e.frequencies)) {
      return e.frequencies.filter(function (f) { return typeof f === "number" && isFinite(f); });
    }
    if (typeof e.frequency === "number" && isFinite(e.frequency)) return [e.frequency];
    return [];
  }

  // Play the current model's schedule through the Web Audio API. Cancels any
  // in-flight playback first so a second Play restarts cleanly. NEVER throws.
  function play() {
    const Ctx = window.AudioContext || window.webkitAudioContext;
    if (typeof Ctx !== "function") {
      logError("Cannot play: Web Audio is not supported in this browser");
      notify.error("Audio playback is not supported in this browser");
      return;
    }

    // Cancel anything already sounding so Play always restarts from the top.
    stop();

    // Create the AudioContext lazily and reuse it; the Play click is the user
    // gesture, so resume a suspended context without awaiting.
    if (!state.ctx) {
      state.ctx = new Ctx();
    }
    if (state.ctx.state === "suspended" && typeof state.ctx.resume === "function") {
      state.ctx.resume();
    }
    const ctx = state.ctx;

    // The model's tempo is quarter notes per minute, normalised from the printed
    // metronome mark where the score has one; buildSchedule falls back to its
    // default when the score carries no tempo, so passing null here is safe.
    const entries = schedule.buildSchedule(state.model, state.model ? state.model.tempo : null);
    if (!entries.length) {
      logDebug("Nothing to play: schedule is empty");
      return;
    }

    // Capture a single audio-clock instant for this play(). Every entry is
    // scheduled relative to it, and getElapsed reads against it, so the sound and
    // play-along's highlight share one clock and cannot drift apart.
    const startTime = ctx.currentTime;
    state.playbackStart = startTime;
    state.entries = entries;

    for (let i = 0; i < entries.length; i++) {
      const entry = entries[i];

      // An event's pitches all sound together over one shared envelope: a chord
      // has several, a single note one, a rest none. Each pitch gets its own
      // oscillator and gain; the peak is split across them so a chord stays at the
      // same comfortable level as a single note rather than summing louder.
      const freqs = entryFrequencies(entry);
      if (!entry.isRest && freqs.length) {
        const t0 = startTime + entry.startSeconds;
        const t1 = t0 + entry.durationSeconds;
        // Clamp the envelope so very short notes keep their ramps in order: the
        // release never starts before the attack has finished.
        const attackEnd = t0 + ATTACK_SECONDS;
        const releaseStart = Math.max(attackEnd, t1 - RELEASE_SECONDS);
        const peak = PEAK_GAIN / freqs.length;

        for (let f = 0; f < freqs.length; f++) {
          const osc = ctx.createOscillator();
          const gain = ctx.createGain();
          osc.type = "sine";
          osc.frequency.value = freqs[f];
          osc.connect(gain);
          gain.connect(ctx.destination);

          gain.gain.setValueAtTime(0, t0);
          gain.gain.linearRampToValueAtTime(peak, attackEnd);
          gain.gain.setValueAtTime(peak, releaseStart);
          gain.gain.linearRampToValueAtTime(0, t1);

          osc.start(t0);
          osc.stop(t1 + RELEASE_SECONDS);
          state.oscillators.push(osc);
        }
      }
    }

    state.playing = true;
    setPlaybackState(true);
    // Mark the natural end of the piece. stop() has already cleared any earlier
    // timer, and stop() clears this one, so it only ever fires for a piece that
    // played all the way through.
    state.endTimer = setTimeout(handleNaturalEnd, scheduleEndSeconds(entries) * MS_PER_SECOND);
    // Tell any subscriber that playback has begun, so play-along can start its
    // audio-clock frame loop from a known instant.
    notifyPlaybackStart();
    logInfo("Playing " + entries.length + " scheduled entr" + (entries.length === 1 ? "y" : "ies"));
  }

  // Stop all in-flight playback: silence the oscillators. Keeps the AudioContext
  // open for replay. NEVER throws.
  function stop() {
    for (const osc of state.oscillators) {
      // Stopping an already-finished oscillator throws, so guard each call.
      try {
        osc.stop();
      } catch (err) {
        logDebug("Oscillator stop ignored", err);
      }
      try {
        osc.disconnect();
      } catch (err) {
        logDebug("Oscillator disconnect ignored", err);
      }
    }
    state.oscillators = [];

    // Drop the played schedule so getSchedule reads empty once idle.
    state.entries = [];

    state.playing = false;
    clearEndTimer();
    setPlaybackState(false);
    // Tell any subscriber that playback has ended, so play-along can stop its
    // audio-clock frame loop and clear the highlight.
    notifyPlaybackStop();
    logDebug("Stopped playback");
  }

  // Retained as an inert registration: play-along now reads the audio clock via
  // getElapsed/getSchedule rather than being pushed per-entry, so this callback
  // is registered but NEVER fired. Kept so current subscribers still register
  // without error until play-along is rewritten. Pass a function to subscribe,
  // or null to clear.
  function onNote(callback) {
    if (typeof callback === "function") {
      state.onNoteCallback = callback;
    } else if (callback === null) {
      state.onNoteCallback = null;
    }
  }

  // Register (or clear) the playback-started listener. Pass a function to
  // subscribe, or null to clear. Fired once from play() when playback begins.
  function onPlaybackStart(callback) {
    if (typeof callback === "function") {
      state.onPlaybackStartCallback = callback;
    } else if (callback === null) {
      state.onPlaybackStartCallback = null;
    }
  }

  // Register (or clear) the playback-stopped listener. Pass a function to
  // subscribe, or null to clear. Fired once from stop() when playback ends.
  function onPlaybackStop(callback) {
    if (typeof callback === "function") {
      state.onPlaybackStopCallback = callback;
    } else if (callback === null) {
      state.onPlaybackStopCallback = null;
    }
  }

  // Notify the playback-started subscriber, if one is registered. Wrapped so a
  // throwing subscriber can never break playback. NEVER throws.
  function notifyPlaybackStart() {
    if (typeof state.onPlaybackStartCallback === "function") {
      try {
        state.onPlaybackStartCallback();
      } catch (err) {
        logDebug("onPlaybackStart subscriber threw; ignored", err);
      }
    }
  }

  // Notify the playback-stopped subscriber, if one is registered. Wrapped so a
  // throwing subscriber can never break the stop path. NEVER throws.
  function notifyPlaybackStop() {
    if (typeof state.onPlaybackStopCallback === "function") {
      try {
        state.onPlaybackStopCallback();
      } catch (err) {
        logDebug("onPlaybackStop subscriber threw; ignored", err);
      }
    }
  }

  // getElapsed(): the seconds since playback began, read from the audio clock, or
  // null when idle. Play-along's frame loop reads this to place its highlight.
  function getElapsed() {
    return state.playing && state.ctx ? state.ctx.currentTime - state.playbackStart : null;
  }

  // getSchedule(): the schedule entries currently being played while playing,
  // else an empty array. Returns the live entries array; play-along only reads
  // it.
  function getSchedule() {
    return state.playing ? state.entries : [];
  }

  // Self-test: synchronous and self-contained. It MUST NOT call play(), so no
  // sound is produced. Builds into a DETACHED temp <div> (never attached) and
  // asserts the public surface, the control markup, and the safe guards.
  // console.table()s and returns the results object.
  function selfTest() {
    const MODEL = {
      workTitle: "Accessible Music PoC sample",
      divisions: 2,
      key: { fifths: 0 },
      time: { beats: 4, beatType: 4 },
      parts: [
        {
          id: "P1",
          name: "Melody",
          measures: [
            {
              number: "1",
              notes: [
                { rest: false, step: "C", octave: 4, duration: 2, type: "quarter" },
                { rest: false, step: "D", octave: 4, duration: 2, type: "quarter" },
              ],
            },
          ],
        },
      ],
    };

    // render() keeps references to the buttons it builds, so remember the live
    // page's and put them back at the end: otherwise this detached render would
    // leave the real Play and Stop buttons no longer reflecting playback.
    const priorPlayButton = state.playButton;
    const priorStopButton = state.stopButton;

    // A detached temp mount; never attached to the page.
    const temp = document.createElement("div");
    const renderReturnsTrue = render(MODEL, temp) === true;

    const buttons = temp.querySelectorAll("button");

    // Playback state on the buttons, driven WITHOUT play(): no sound. The initial
    // state is read first, then the state functions are applied directly.
    const tempPlay = buttons[0];
    const tempStop = buttons[1];
    const isUnavailable = function (b) { return !!b && b.getAttribute(ARIA_DISABLED) === "true"; };
    const initialStateIsStopped = isUnavailable(tempStop) && !isUnavailable(tempPlay);
    setPlaybackState(true);
    const playingState = isUnavailable(tempPlay) && !isUnavailable(tempStop);
    // A press on an unavailable Play must do nothing: were the guard missing,
    // play() would run, set state.playing and start the natural-end timer.
    const playingBeforePress = state.playing;
    if (tempPlay) tempPlay.click();
    const unavailablePlayPressIgnored =
      state.playing === playingBeforePress && state.endTimer === null;
    // The natural end flips the buttons back and leaves state.playing alone.
    handleNaturalEnd();
    const naturalEndState = isUnavailable(tempStop) && !isUnavailable(tempPlay);
    setPlaybackState(true);
    setPlaybackState(false);
    const stoppedStateAfterPlaying = isUnavailable(tempStop) && !isUnavailable(tempPlay);
    // Only attributes change: the same button elements are still in the mount,
    // and neither ever carries the native disabled attribute.
    const buttonsNeverRebuiltOrNativelyDisabled =
      temp.querySelectorAll("button")[0] === tempPlay &&
      temp.querySelectorAll("button")[1] === tempStop &&
      !tempPlay.disabled && !tempStop.disabled;
    // The end-of-piece time is the last entry's finish plus the release.
    const endSecondsIsLastFinish =
      Math.abs(scheduleEndSeconds([
        { startSeconds: 0, durationSeconds: 1 },
        { startSeconds: 1, durationSeconds: 0.5 },
      ]) - (1.5 + RELEASE_SECONDS)) < 1e-9 &&
      scheduleEndSeconds([]) === RELEASE_SECONDS;
    // clearEndTimer cancels a pending timer.
    state.endTimer = setTimeout(function () {}, 60000);
    clearEndTimer();
    const endTimerCleared = state.endTimer === null;

    state.playButton = priorPlayButton;
    state.stopButton = priorStopButton;
    const labels = Array.from(buttons).map(function (b) { return b.textContent.trim(); });

    // Construct a bare AudioContext to confirm Web Audio is available, then
    // close it to free the resource — play() is never called here.
    const Ctx = window.AudioContext || window.webkitAudioContext;
    let audioContextConstructs = false;
    if (typeof Ctx === "function") {
      const probe = new Ctx();
      audioContextConstructs = typeof probe === "object" && probe !== null;
      if (typeof probe.close === "function") probe.close();
    }

    // onNote must accept a function and null without throwing.
    let onNoteAcceptsFunction = true;
    try {
      onNote(function () {});
      onNote(null);
    } catch (err) {
      onNoteAcceptsFunction = false;
      logDebug("onNote threw during selfTest", err);
    }

    // The lifecycle registrations must accept a function and null without
    // throwing, mirroring onNote. play() is never called, so these only test the
    // registration surface, not firing.
    let onPlaybackStartAcceptsFunctionAndNull = true;
    try {
      onPlaybackStart(function () {});
      onPlaybackStart(null);
    } catch (err) {
      onPlaybackStartAcceptsFunctionAndNull = false;
      logDebug("onPlaybackStart threw during selfTest", err);
    }
    let onPlaybackStopAcceptsFunctionAndNull = true;
    try {
      onPlaybackStop(function () {});
      onPlaybackStop(null);
    } catch (err) {
      onPlaybackStopAcceptsFunctionAndNull = false;
      logDebug("onPlaybackStop threw during selfTest", err);
    }

    // Stage 5.5a guard proof WITHOUT calling play(): play() now delegates to
    // schedule.buildSchedule(state.model, state.model ? state.model.tempo : null).
    // Exercise that exact guarded call shape against the pure buildSchedule seam
    // with a null model — the guard must yield a null tempo (never touching
    // .tempo) and a valid array, so play()'s no-model path cannot throw.
    let tempoGuardSafe = true;
    let tempoGuardReturnsArray = false;
    try {
      const nullModel = null;
      const guardedTempo = nullModel ? nullModel.tempo : null;
      const out = schedule.buildSchedule(nullModel, guardedTempo);
      tempoGuardReturnsArray = Array.isArray(out);
    } catch (err) {
      tempoGuardSafe = false;
      logDebug("tempo guard call shape threw during selfTest", err);
    }

    const results = {
      hasRender: typeof render === "function",
      hasPlay: typeof play === "function",
      hasStop: typeof stop === "function",
      hasOnNote: typeof onNote === "function",
      hasSelfTest: typeof selfTest === "function",
      hasGetElapsed: typeof getElapsed === "function",
      hasGetSchedule: typeof getSchedule === "function",
      hasOnPlaybackStart: typeof onPlaybackStart === "function",
      hasOnPlaybackStop: typeof onPlaybackStop === "function",
      renderReturnsTrue: renderReturnsTrue,
      hasSetPlaybackState: typeof setPlaybackState === "function",
      initialStateIsStopped: initialStateIsStopped,
      playingStateMarksPlayUnavailable: playingState,
      unavailablePlayPressIgnored: unavailablePlayPressIgnored,
      naturalEndSwapsStateBack: naturalEndState,
      stoppedStateAfterPlaying: stoppedStateAfterPlaying,
      buttonsNeverRebuiltOrNativelyDisabled: buttonsNeverRebuiltOrNativelyDisabled,
      endSecondsIsLastFinish: endSecondsIsLastFinish,
      endTimerCleared: endTimerCleared,
      buildsTwoButtons: buttons.length === 2,
      buttonsAreTypeButton: buttons.length === 2 && buttons[0].type === "button" && buttons[1].type === "button",
      hasPlayLabel: labels.indexOf("Play") !== -1,
      hasStopLabel: labels.indexOf("Stop") !== -1,
      noTitleAttribute: buttons.length === 2 && !buttons[0].hasAttribute("title") && !buttons[1].hasAttribute("title"),
      audioContextConstructs: audioContextConstructs,
      onNoteAcceptsFunction: onNoteAcceptsFunction,
      onPlaybackStartAcceptsFunctionAndNull: onPlaybackStartAcceptsFunctionAndNull,
      onPlaybackStopAcceptsFunctionAndNull: onPlaybackStopAcceptsFunctionAndNull,
      // Idle-state reads: play() is never called in selfTest, so getElapsed must
      // report null and getSchedule an empty array.
      getElapsedNullWhenIdle: getElapsed() === null,
      getScheduleEmptyWhenIdle: Array.isArray(getSchedule()) && getSchedule().length === 0,
      guardNoMount: render(MODEL, null) === false,
      // play stays exposed, and its new no-model tempo guard is safe (proven via
      // the pure buildSchedule seam above, not by calling play()).
      playExposedAndTempoGuardSafe: typeof play === "function" && tempoGuardSafe && tempoGuardReturnsArray,
      hasEntryFrequencies: typeof entryFrequencies === "function",
      entryFreqsChord: (function () {
        const f = entryFrequencies({ isRest: false, frequency: 261.63, frequencies: [261.63, 329.63, 392.0] });
        return f.length === 3 && f[0] === 261.63 && f[2] === 392.0;
      })(),
      entryFreqsSingle: (function () {
        const f = entryFrequencies({ isRest: false, frequency: 440, frequencies: [440] });
        return f.length === 1 && f[0] === 440;
      })(),
      entryFreqsRest: entryFrequencies({ isRest: true, frequency: null, frequencies: [] }).length === 0,
      entryFreqsLegacyFallback: (function () {
        const f = entryFrequencies({ isRest: false, frequency: 440 });
        return f.length === 1 && f[0] === 440;
      })(),
      entryFreqsFiltersNonFinite: (function () {
        const f = entryFrequencies({ isRest: false, frequencies: [440, null, NaN, 880] });
        return f.length === 2 && f[0] === 440 && f[1] === 880;
      })(),
    };

    // Tidy up: remove the temp div. The no-mount guard does not notify, so no
    // #status save/restore is needed.
    temp.remove();

    console.table(results);
    return results;
  }

  return { render, play, stop, onNote, onPlaybackStart, onPlaybackStop, getElapsed, getSchedule, selfTest };
})();

window.MusicAudio = MusicAudio;
