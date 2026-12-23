import React, { useCallback, useEffect, useRef, useState } from 'react';
import { Button, IconButton, RunSteps } from './ui.jsx';
import { Icon } from './Icon.jsx';
import { cx, errorText, prefersReducedMotion } from '../lib/utils.js';

const DEFAULT_STEP_TIMEOUT = 12000;
const DEFAULT_HOLD_MS = 1200;

function shortMessage(value) {
  const text = String(value || '').replace(/\s+/g, ' ').trim();
  if (!text) return 'This step failed.';
  return text.length > 150 ? `${text.slice(0, 149)}…` : text;
}

function runStage(run, signal, timeoutMs) {
  return new Promise((resolve, reject) => {
    let settled = false;
    const timer = setTimeout(() => {
      if (settled) return;
      settled = true;
      const error = new Error('This step took too long. Try again.');
      error.timeout = true;
      reject(error);
    }, timeoutMs);
    Promise.resolve()
      .then(() => run(signal))
      .then((value) => {
        if (settled) return;
        settled = true;
        clearTimeout(timer);
        resolve(value);
      }, (error) => {
        if (settled) return;
        settled = true;
        clearTimeout(timer);
        reject(error);
      });
  });
}

/**
 * One shared step-by-step progress panel.
 *
 * Stages run one after another and each stage only ticks after its own promise
 * resolves. After the last stage ticks, the panel holds for ~1.2s (paused while
 * the pointer or keyboard focus is inside), then closes with a shrink/fade
 * toward its trigger. A failed stage stops the run, stays open and offers Retry.
 */
export default function StepFlowPanel({
  title,
  subtitle = '',
  steps = [],
  onClose,
  triggerEl = null,
  originPoint = null,
  className = '',
  closeLabel = 'Close results',
  autoCloseMs = DEFAULT_HOLD_MS,
}) {
  const [attempt, setAttempt] = useState(0);
  const [states, setStates] = useState(() => steps.map(() => ({ state: 'wait', detail: '' })));
  const [phase, setPhase] = useState('running');
  const [errorInfo, setErrorInfo] = useState(null);
  const [announcement, setAnnouncement] = useState('');
  const [paused, setPaused] = useState(false);
  const [closingStyle, setClosingStyle] = useState({});

  const panelRef = useRef(null);
  const stepsRef = useRef(steps);
  const onCloseRef = useRef(onClose);
  const titleRef = useRef(title);
  const attemptRef = useRef(attempt);
  const hoverRef = useRef(false);
  const focusRef = useRef(false);
  const sequenceRef = useRef(0);
  const abortRef = useRef(null);
  const remainingRef = useRef(autoCloseMs);
  const startedAtRef = useRef(0);
  const holdTimerRef = useRef(null);
  const closingTimerRef = useRef(null);
  const closedRef = useRef(false);
  const errorInfoRef = useRef(null);
  const beginCloseRef = useRef(null);

  stepsRef.current = steps;
  onCloseRef.current = onClose;
  titleRef.current = title;
  attemptRef.current = attempt;
  errorInfoRef.current = errorInfo;

  const updatePaused = useCallback(() => {
    setPaused(Boolean(hoverRef.current || focusRef.current));
  }, []);

  const beginClose = useCallback((auto = false) => {
    if (closedRef.current) return;
    closedRef.current = true;
    sequenceRef.current += 1;
    abortRef.current?.abort();
    clearTimeout(holdTimerRef.current);
    holdTimerRef.current = null;
    startedAtRef.current = 0;

    const panel = panelRef.current;
    let style = { '--close-x': '0px', '--close-y': '-12px', '--close-scale': '0.9' };
    if (panel && typeof panel.getBoundingClientRect === 'function') {
      const rect = panel.getBoundingClientRect();
      let target = null;
      if (originPoint && Number.isFinite(originPoint.x) && Number.isFinite(originPoint.y)) {
        target = originPoint;
      } else if (triggerEl && typeof triggerEl.getBoundingClientRect === 'function' && triggerEl.isConnected) {
        const triggerRect = triggerEl.getBoundingClientRect();
        if (triggerRect.width || triggerRect.height || triggerRect.left || triggerRect.top) {
          target = { x: triggerRect.left + triggerRect.width / 2, y: triggerRect.top + triggerRect.height / 2 };
        }
      }
      if (target) {
        const centerX = rect.left + rect.width / 2;
        const centerY = rect.top + rect.height / 2;
        style = {
          '--close-x': `${Math.round(target.x - centerX)}px`,
          '--close-y': `${Math.round(target.y - centerY)}px`,
          '--close-scale': '0.12',
        };
      }
    }
    setClosingStyle(style);
    setPhase('closing');

    const duration = prefersReducedMotion() ? 180 : 320;
    closingTimerRef.current = window.setTimeout(() => {
      closingTimerRef.current = null;
      const focusTarget = triggerEl && triggerEl.isConnected ? triggerEl : null;
      try { focusTarget?.focus?.({ preventScroll: true }); } catch { /* focus is best effort */ }
      onCloseRef.current?.({ auto, errorInfo: errorInfoRef.current });
    }, duration);
  }, [originPoint, triggerEl]);

  beginCloseRef.current = beginClose;

  // Run the stages one after another. A new attempt aborts any previous request.
  useEffect(() => {
    const sequence = ++sequenceRef.current;
    closedRef.current = false;
    clearTimeout(holdTimerRef.current);
    holdTimerRef.current = null;
    clearTimeout(closingTimerRef.current);
    closingTimerRef.current = null;
    abortRef.current?.abort();
    const controller = new AbortController();
    abortRef.current = controller;

    const runSteps = stepsRef.current || [];
    remainingRef.current = autoCloseMs;
    startedAtRef.current = 0;
    hoverRef.current = false;
    focusRef.current = false;
    setPaused(false);
    setErrorInfo(null);
    setAnnouncement('');
    setClosingStyle({});
    setPhase('running');
    setStates(runSteps.map(() => ({ state: 'wait', detail: '' })));

    const context = {};
    let cancelled = false;

    const execute = async () => {
      for (let index = 0; index < runSteps.length; index += 1) {
        if (cancelled || sequence !== sequenceRef.current || controller.signal.aborted) return;
        const step = runSteps[index];
        setStates((current) => current.map((item, itemIndex) => (
          itemIndex === index ? { state: 'run', detail: '' } : item
        )));
        try {
          const result = await runStage(
            (signal) => step.run(signal, context),
            controller.signal,
            step.timeoutMs || DEFAULT_STEP_TIMEOUT,
          );
          if (cancelled || sequence !== sequenceRef.current || controller.signal.aborted) return;
          if (result && result.ok === false) {
            throw new Error(result.error || step.errorMessage || 'This step did not succeed.');
          }
          context[index] = result;
          setStates((current) => current.map((item, itemIndex) => (
            itemIndex === index
              ? { state: 'ok', detail: result?.detail || step.doneDetail || '' }
              : item
          )));
        } catch (failure) {
          if (cancelled || sequence !== sequenceRef.current || controller.signal.aborted) return;
          if (failure?.name === 'AbortError') return;
          if (failure?.timeout) controller.abort();
          const message = shortMessage(errorText(failure, step.errorMessage || 'This step failed.'));
          setStates((current) => current.map((item, itemIndex) => (
            itemIndex === index
              ? { state: 'fail', detail: message }
              : itemIndex > index ? { state: 'wait', detail: '' } : item
          )));
          setErrorInfo({ index, message });
          setPhase('error');
          setAnnouncement(`${titleRef.current}: ${step.label} failed. ${message}`);
          return;
        }
      }
      if (cancelled || sequence !== sequenceRef.current || controller.signal.aborted) return;
      remainingRef.current = autoCloseMs;
      setPhase('complete');
      setAnnouncement(`${titleRef.current} complete.`);
    };

    execute();

    return () => {
      cancelled = true;
      controller.abort();
      clearTimeout(holdTimerRef.current);
      holdTimerRef.current = null;
      clearTimeout(closingTimerRef.current);
      closingTimerRef.current = null;
    };
  }, [attempt, autoCloseMs]);

  // Final hold: pauses on hover or focus inside, then drains and closes.
  useEffect(() => {
    if (phase !== 'complete') return undefined;
    if (paused) {
      if (startedAtRef.current) {
        remainingRef.current = Math.max(0, remainingRef.current - (Date.now() - startedAtRef.current));
        startedAtRef.current = 0;
      }
      return undefined;
    }
    if (remainingRef.current <= 0) {
      beginCloseRef.current?.(true);
      return undefined;
    }
    startedAtRef.current = Date.now();
    const timer = window.setTimeout(() => {
      holdTimerRef.current = null;
      startedAtRef.current = 0;
      remainingRef.current = 0;
      beginCloseRef.current?.(true);
    }, remainingRef.current);
    holdTimerRef.current = timer;
    return () => {
      clearTimeout(timer);
      holdTimerRef.current = null;
      if (startedAtRef.current) {
        remainingRef.current = Math.max(0, remainingRef.current - (Date.now() - startedAtRef.current));
        startedAtRef.current = 0;
      }
    };
  }, [phase, paused]);

  // Escape closes the panel; stop it before a surrounding dialog handles it.
  useEffect(() => {
    const onKeyDown = (event) => {
      if (event.key !== 'Escape') return;
      event.preventDefault();
      event.stopPropagation();
      event.stopImmediatePropagation?.();
      beginCloseRef.current?.(false);
    };
    window.addEventListener('keydown', onKeyDown, true);
    return () => window.removeEventListener('keydown', onKeyDown, true);
  }, []);

  const retry = () => {
    if (phase !== 'error') return;
    setAttempt((value) => value + 1);
  };

  const displaySteps = (stepsRef.current || []).map((step, index) => ({
    key: step.key || step.label,
    label: step.label,
    state: states[index]?.state || 'wait',
    detail: states[index]?.detail || '',
  }));

  return (
    <section
      ref={panelRef}
      className={cx(
        'run-report',
        'step-flow-panel',
        'glass',
        phase === 'closing' && 'is-closing',
        phase === 'complete' && paused && 'is-paused',
        className,
      )}
      style={closingStyle}
      aria-label={title}
      data-testid="step-flow-panel"
      data-phase={phase}
      onMouseMove={() => { if (!hoverRef.current) { hoverRef.current = true; updatePaused(); } }}
      onMouseLeave={() => { hoverRef.current = false; updatePaused(); }}
      onFocusCapture={() => { focusRef.current = true; updatePaused(); }}
      onBlurCapture={(event) => {
        if (!event.currentTarget.contains(event.relatedTarget)) {
          focusRef.current = false;
          updatePaused();
        }
      }}
    >
      <div className="run-report-head">
        <div>
          <p className="run-report-title">{title}</p>
          {subtitle && <p className="run-report-sub">{subtitle}</p>}
        </div>
        <IconButton label={closeLabel} className="run-report-close" onClick={() => beginClose(false)}>
          <Icon name="X" size={16} />
        </IconButton>
      </div>
      <RunSteps label={`${title} steps`} steps={displaySteps} />
      {phase === 'error' && (
        <div className="run-report-actions">
          <Button type="button" variant="secondary" icon="RotateCw" onClick={retry}>Retry</Button>
        </div>
      )}
      {(phase === 'complete' || phase === 'closing') && (
        <div className="run-drain" aria-hidden="true">
          <span style={{ animationDuration: `${autoCloseMs}ms` }} />
        </div>
      )}
      <div className="sr-only" role="status" aria-live="polite" aria-atomic="true">{announcement}</div>
    </section>
  );
}
