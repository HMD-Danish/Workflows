import { useEffect, useId, useRef, useState } from 'react';
import './HoldButton.css';

// Adapted from React Bits HoldButton (MIT + Commons Clause, see docs/THIRD_PARTY.md).
// Adapted so one click (or Enter / Space) starts the liquid fill. A second click
// or Esc cancels and rolls the fill back. onHold fires only when the fill ends.
const LINEAR = (t) => t;
const EASE_OUT = (t) => 1 - Math.pow(1 - t, 3);

export default function HoldButton({
  children = 'Confirm',
  doneLabel = 'Done',
  icon = null,
  doneIcon = null,
  backgroundColor = 'var(--glass-strong)',
  fillColor = 'var(--teal)',
  textColor = 'var(--text)',
  fillTextColor = 'var(--white)',
  size = 'md',
  radius = 12,
  fillDirection = 'right',
  holdTime = 1000,
  releaseTime = 200,
  pressScale = 0.97,
  wave = true,
  waveAmplitude = 6,
  glow = true,
  resetAfter = 0,
  disabled = false,
  onHold,
  className = '',
  ...rest
}) {
  const [phase, setPhase] = useState('idle');
  const phaseRef = useRef('idle');
  const buttonRef = useRef(null);
  const timers = useRef({ complete: 0, reset: 0 });
  const hintId = useId();

  const go = (next) => {
    phaseRef.current = next;
    setPhase(next);
  };

  const clearTimers = () => {
    clearTimeout(timers.current.complete);
    clearTimeout(timers.current.reset);
    timers.current.complete = 0;
    timers.current.reset = 0;
  };

  const motion = useRef({ raf: 0, p: 0, from: 0, to: 0, start: 0, duration: 0, ease: LINEAR });

  const drive = (to, duration, ease) => {
    const m = motion.current;
    cancelAnimationFrame(m.raf);
    m.from = m.p;
    m.to = to;
    m.start = performance.now();
    m.duration = duration;
    m.ease = ease;
    const step = (now) => {
      const t = duration > 0 ? Math.min(1, (now - m.start) / duration) : 1;
      m.p = m.from + (m.to - m.from) * ease(t);
      buttonRef.current?.style.setProperty('--hb-p', m.p.toFixed(4));
      if (t < 1) {
        m.raf = requestAnimationFrame(step);
        return;
      }
      m.raf = 0;
      m.p = m.to;
      buttonRef.current?.style.setProperty('--hb-p', m.to.toFixed(4));
      if (m.to === 1) completeRef.current?.();
    };
    m.raf = requestAnimationFrame(step);
  };

  const complete = () => {
    if (phaseRef.current !== 'running') return;
    const m = motion.current;
    if (m.p < 1 - 0.001 && performance.now() - m.start < m.duration - 50) return;
    clearTimers();
    go('done');
    onHold?.();
    if (resetAfter > 0) {
      timers.current.reset = setTimeout(() => {
        if (phaseRef.current !== 'done') return;
        go('idle');
        drive(0, releaseTime, EASE_OUT);
      }, resetAfter);
    }
  };
  const completeRef = useRef(complete);
  completeRef.current = complete;

  const start = () => {
    if (disabled || phaseRef.current !== 'idle') return;
    go('running');
    drive(1, holdTime, LINEAR);
    timers.current.complete = setTimeout(() => completeRef.current?.(), holdTime + 30);
  };

  const cancel = ({ silent = false } = {}) => {
    if (phaseRef.current !== 'running') return;
    clearTimers();
    go('idle');
    drive(0, releaseTime, EASE_OUT);
    if (silent) buttonRef.current?.style.setProperty('--hb-p', '0');
  };
  const cancelRef = useRef(cancel);
  cancelRef.current = cancel;

  useEffect(() => {
    if (disabled && phaseRef.current === 'running') cancelRef.current({ silent: true });
  }, [disabled]);

  useEffect(() => {
    if (phase !== 'running') return undefined;
    const onKeyDown = (event) => {
      if (event.key === 'Escape') {
        event.preventDefault();
        cancelRef.current();
      }
    };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, [phase]);

  useEffect(() => {
    const t = timers.current;
    const m = motion.current;
    return () => {
      clearTimeout(t.complete);
      clearTimeout(t.reset);
      cancelAnimationFrame(m.raf);
    };
  }, []);

  const handleClick = () => {
    if (disabled) return;
    if (phaseRef.current === 'running') {
      cancel();
      return;
    }
    if (phaseRef.current === 'done') return;
    start();
  };

  const direction = fillDirection === 'up' ? 'up' : 'right';
  const labels = (
    <>
      <span className="hold-button__idle" aria-hidden={phase === 'done'}>
        {icon ? <span className="hold-button__icon">{icon}</span> : null}
        {children}
      </span>
      <span className="hold-button__done" aria-hidden={phase !== 'done'}>
        {doneIcon ? <span className="hold-button__icon">{doneIcon}</span> : null}
        {doneLabel}
      </span>
    </>
  );

  return (
    <button
      {...rest}
      ref={buttonRef}
      type="button"
      disabled={disabled}
      className={`hold-button hold-button--${size}${className ? ` ${className}` : ''}`}
      data-phase={phase}
      data-direction={direction}
      data-glow={glow ? 'true' : undefined}
      aria-describedby={hintId}
      aria-live="polite"
      style={{
        '--hb-radius': `${radius}px`,
        '--hb-bg': backgroundColor,
        '--hb-fill': fillColor,
        '--hb-text': textColor,
        '--hb-fill-text': fillTextColor,
        '--hb-hold': `${holdTime}ms`,
        '--hb-cycles': Math.max(0.2, holdTime / 1100),
        '--hb-release': `${releaseTime}ms`,
        '--hb-press': pressScale,
        '--hb-wave': `${wave ? waveAmplitude : 0}px`,
      }}
      onClick={handleClick}
    >
      <span className="hold-button__pulse" aria-hidden="true" />
      <span className="hold-button__label">{labels}</span>
      <span className="hold-button__clip" aria-hidden="true">
        <span className="hold-button__fill">
          <span className="hold-button__label hold-button__label--fill">{labels}</span>
        </span>
        <span className="hold-button__crest" aria-hidden="true">
          <span className="hold-button__label hold-button__label--fill">{labels}</span>
        </span>
      </span>
      <span id={hintId} className="hold-button__sr">
        Press to confirm, it completes in under a second. Press again or Escape to cancel.
      </span>
    </button>
  );
}
