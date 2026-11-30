// SPDX-License-Identifier: AGPL-3.0-only
// Copyright (C) 2026 Flexion Tech Pty Ltd
/**
 * Run Batch: walking forward to a step clicked in the step bar (GitHub Issue #247).
 *
 * Clicking a later step in the step bar (batch-stepper.js) presses Next for the user on each
 * step on the way (walkTo). It only ever calls the same goToNextStep the Next button calls, so
 * every step's own checks still run, and anything they find stops the walk on that step. Each
 * step it passes stays on screen for a moment (dwell), so the step bar shows it tick off.
 * Any click hands control back.
 *
 * Nothing walks by itself: after Import Data the user is on Map, and presses Next there and on
 * Validate. (Until dobermann#28 Import Data walked on to Review when nothing needed the user;
 * steps going by unasked were jarring, so that was taken out.)
 *
 * Hooks: data-transformer.js (goToStep → walkTo, showCSVStep → onStep) and
 * dt-data-ingestion.js (mapping table ready → afterMapping).
 */
(function () {
    'use strict';

    let active = false;
    let target = 4;               // the step the walk stops on
    let awaitingNext = false;     // a step's Next was pressed; its checks may still warn
    let dwellStep = null;         // the step on screen while the walk pauses on it
    let timer = null;
    let dwellMs = 1100;   // long enough to read "Checking…" once the step bar has slid there (#397)

    function handler() { return window.CSVHandler; }
    function state() { return handler() && (handler().csvState || (handler().getState && handler().getState())); }
    function refresh() { if (window.BatchStepper && window.BatchStepper.refresh) window.BatchStepper.refresh(); }

    function needsAttention(s) {
        const n = s.activeNotification;
        return !!(n && (n.blocking || n.type === 'warning' || n.type === 'error'));
    }

    function stop() {
        active = false;
        awaitingNext = false;
        dwellStep = null;
        clearTimeout(timer);
        refresh();
    }

    /** Leave `step` on screen for a moment, then press its Next. */
    function pressNextAfterDwell(step) {
        clearTimeout(timer);
        dwellStep = step;
        refresh();
        timer = setTimeout(function () {
            const s = state();
            if (!active || !s || s.modalStep !== step) { dwellStep = null; refresh(); return; }
            // Validate: wait for the grid to finish loading; if its full check found rows to
            // fix, stop here — the grid and the step bar already show them
            const nextBtn = document.getElementById('csvNextBtn');
            if (step === 3 && nextBtn && nextBtn.dataset.loadingProgress === 'true') {
                pressNextAfterDwell(step);
                return;
            }
            dwellStep = null;
            if (step === 3 && s.gridErrorRows && s.gridErrorRows.size > 0) { stop(); return; }
            awaitingNext = true;
            refresh();
            handler().goToNextStep();
        }, dwellMs);
    }

    /** A later step clicked in the step bar: walk there, running each step's checks on the way. */
    function walkTo(step) {
        const s = state();
        if (!s || step <= s.modalStep) return;
        active = true;
        target = step;
        awaitingNext = false;
        pressNextAfterDwell(s.modalStep);
    }

    /** The mapping table is built and the compatibility check passed: a walk through Map goes on. */
    function afterMapping() {
        const s = state();
        if (!active || !s || s.modalStep !== 2 || dwellStep === 2 || awaitingNext) return;
        pressNextAfterDwell(2);
    }

    /** A warning or error was shown. Only a check the walk started (a step's Next) ends it here. */
    function onWarning() {
        if (awaitingNext) stop();
    }

    /** Every step change (showCSVStep). */
    function onStep(stepNumber) {
        if (document.body) document.body.dataset.csvStep = String(stepNumber);
        if (!active) { refresh(); return; }
        awaitingNext = false;
        if (stepNumber === 1) { stop(); return; }
        if (stepNumber >= target) { stop(); return; }
        if (stepNumber === 2) { refresh(); return; }   // afterMapping presses on, once the table is ready
        if (needsAttention(state())) { stop(); return; }
        pressNextAfterDwell(stepNumber);
    }

    /** For the step bar: is a walk running, and which step is it checking? */
    function status() {
        const s = state();
        return {
            walking: active,
            checkingStep: active ? (dwellStep || (awaitingNext && s ? s.modalStep : null)) : null
        };
    }

    // Any click is the user taking over: Next, Back, or answering a step's own question (the
    // blank-cells warning, a sort prompt). Capture phase, so it runs before the button's own
    // onclick — a step bar walkTo() still follows it.
    document.addEventListener('click', function () { if (active) stop(); }, true);

    window.DTAutoAdvance = {
        walkTo, afterMapping, onStep, onWarning, cancel: stop, status,
        setDwell: function (ms) { dwellMs = ms; }
    };
})();
