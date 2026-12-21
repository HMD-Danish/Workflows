import React, { useCallback, useEffect, useId, useRef, useState } from 'react';
import { createPortal } from 'react-dom';
import { AlertCircle, Check, Star, X } from 'lucide-react';
import { api } from '../lib/api.js';
import { useToast } from '../lib/context.jsx';
import { cx, errorText, prefersReducedMotion } from '../lib/utils.js';

const EMAIL_PATTERN = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;
const MAX_COMMENT = 500;

/**
 * Apple-style feedback sheet: spring rise, blurred backdrop, starred rating,
 * e-mail, optional comment, honeypot field and a Send button that morphs into a checkmark.
 */
export default function FeedbackSheet({ open, onClose, defaultEmail = '' }) {
  const { toast } = useToast();
  const titleId = useId();
  const panelRef = useRef(null);
  const formRef = useRef(null);
  const previousFocus = useRef(null);
  const timers = useRef(new Set());

  const [rating, setRating] = useState(0);
  const [hover, setHover] = useState(0);
  const [email, setEmail] = useState(defaultEmail);
  const [comment, setComment] = useState('');
  const [website, setWebsite] = useState(''); // honeypot
  const [startedAt, setStartedAt] = useState(0);
  const [phase, setPhase] = useState('idle'); // idle | sending | sent
  const [doneView, setDoneView] = useState(false);
  const [error, setError] = useState('');
  const [shakeKey, setShakeKey] = useState(0);
  const [popTick, setPopTick] = useState(0);
  const [ripples, setRipples] = useState([]);
  const onCloseRef = useRef(onClose);
  onCloseRef.current = onClose;

  const clearTimers = useCallback(() => {
    for (const timer of timers.current) clearTimeout(timer);
    timers.current.clear();
  }, []);

  // Reset the form each time the sheet opens.
  useEffect(() => {
    if (!open) return undefined;
    setRating(0);
    setHover(0);
    setEmail(defaultEmail || '');
    setComment('');
    setWebsite('');
    setStartedAt(Date.now());
    setPhase('idle');
    setDoneView(false);
    setError('');
    setPopTick(0);
    setRipples([]);
    previousFocus.current = document.activeElement;
    const focusTimer = setTimeout(() => {
      const target = panelRef.current?.querySelector('.fb-star');
      (target || panelRef.current)?.focus?.({ preventScroll: true });
    }, 80);
    return () => {
      clearTimeout(focusTimer);
      clearTimers();
      if (previousFocus.current && typeof previousFocus.current.focus === 'function') {
        try { previousFocus.current.focus({ preventScroll: true }); } catch { /* ignore */ }
      }
    };
  }, [open, defaultEmail, clearTimers]);

  // Scroll lock and keyboard handling while the sheet is open.
  useEffect(() => {
    if (!open) return undefined;
    const onKeyDown = (event) => {
      if (event.key === 'Escape') {
        if (phase === 'sending') return;
        event.preventDefault();
        onCloseRef.current?.();
        return;
      }
      if (event.key === 'Tab' && panelRef.current) {
        const focusable = [...panelRef.current.querySelectorAll(
          'a[href], button:not([disabled]), textarea, input:not([tabindex="-1"]), [tabindex]:not([tabindex="-1"])',
        )].filter((node) => node.offsetParent !== null || node === document.activeElement);
        if (focusable.length === 0) return;
        const first = focusable[0];
        const last = focusable[focusable.length - 1];
        if (event.shiftKey && document.activeElement === first) {
          event.preventDefault();
          last.focus();
        } else if (!event.shiftKey && document.activeElement === last) {
          event.preventDefault();
          first.focus();
        }
      }
    };
    document.addEventListener('keydown', onKeyDown);
    return () => document.removeEventListener('keydown', onKeyDown);
  }, [open, phase]);

  useEffect(() => {
    if (!open || !shakeKey) return undefined;
    const form = formRef.current;
    if (!form) return undefined;
    form.classList.remove('is-shaking');
    void form.offsetWidth;
    form.classList.add('is-shaking');
    const timer = setTimeout(() => form.classList.remove('is-shaking'), 520);
    return () => clearTimeout(timer);
  }, [open, shakeKey]);

  if (!open) return null;

  const fail = (message) => {
    setError(message);
    setShakeKey((value) => value + 1);
  };

  const handleBackdrop = () => {
    if (phase !== 'sending') onCloseRef.current?.();
  };

  const handleSend = async (event) => {
    event?.preventDefault?.();
    if (phase === 'sending' || phase === 'sent') return;
    setError('');
    if (!rating) {
      fail('Choose a rating from 1 to 5.');
      return;
    }
    const cleanEmail = email.trim();
    if (!cleanEmail) {
      fail('Enter your email address so we can follow up.');
      return;
    }
    if (cleanEmail.length > 254 || !EMAIL_PATTERN.test(cleanEmail)) {
      fail('Enter a valid email address, like name@company.com.');
      return;
    }
    if (comment.length > MAX_COMMENT) {
      fail(`Your comment can be at most ${MAX_COMMENT} characters.`);
      return;
    }

    // Ripple effect (skipped when the user prefers reduced motion).
    if (!prefersReducedMotion()) {
      const id = `${Date.now()}-${Math.random()}`;
      setRipples((items) => [...items.slice(-2), id]);
      const timer = setTimeout(() => {
        timers.current.delete(timer);
        setRipples((items) => items.filter((item) => item !== id));
      }, 650);
      timers.current.add(timer);
    }

    setPhase('sending');
    try {
      await api('/feedback', {
        method: 'POST',
        body: {
          rating,
          email: cleanEmail,
          comment: comment.trim(),
          website,
          startedAt,
        },
      });
      setPhase('sent');
      setError('');
      toast('Thank you. Your feedback was sent.', 'success');
      // Keep the morphing Send button on screen for a moment before the success view.
      const doneTimer = setTimeout(() => {
        timers.current.delete(doneTimer);
        setDoneView(true);
      }, prefersReducedMotion() ? 250 : 1050);
      timers.current.add(doneTimer);
    } catch (failure) {
      setPhase('idle');
      fail(errorText(failure, 'Your feedback could not be sent. Please try again.'));
    }
  };

  const activeStar = hover || rating;
  const sheet = (
    <div className="fb-layer" role="presentation">
      <div className="fb-backdrop" onMouseDown={(event) => { if (event.target === event.currentTarget) handleBackdrop(); }} />
      <section
        ref={panelRef}
        className={cx('fb-sheet', phase === 'sent' && 'is-sent')}
        role="dialog"
        aria-modal="true"
        aria-labelledby={titleId}
        tabIndex={-1}
      >
        <span className="fb-grabber" aria-hidden="true" />
        <button
          type="button"
          className="fb-close"
          onClick={() => { if (phase !== 'sending') onCloseRef.current?.(); }}
          aria-label="Close feedback"
          disabled={phase === 'sending'}
        >
          <X size={17} aria-hidden="true" />
        </button>

        {phase === 'sent' && doneView ? (
          <div className="fb-done" role="status">
            <span className="fb-done-mark" aria-hidden="true"><Check size={28} strokeWidth={3} /></span>
            <h2 id={titleId}>Thank you for your feedback</h2>
            <p>Your note is on its way to the FlowTeams team.</p>
            <button type="button" className="fb-done-btn" onClick={() => onCloseRef.current?.()}>Done</button>
          </div>
        ) : (
          <form ref={formRef} className="fb-form" onSubmit={handleSend} noValidate>
            <header className="fb-head">
              <p className="fb-eyebrow">FlowTeams</p>
              <h2 id={titleId}>Give feedback</h2>
              <p className="fb-lede">How is FlowTeams working for you?</p>
            </header>

            <fieldset className="fb-stars-field" aria-describedby="fb-rating-hint">
              <legend className="fb-label">Your rating <span className="fb-required">Required</span></legend>
              <div
                className="fb-stars"
                role="radiogroup"
                aria-label="Star rating, 1 to 5"
                onMouseLeave={() => setHover(0)}
              >
                {[1, 2, 3, 4, 5].map((star) => {
                  const filled = star <= rating;
                  const preview = star <= activeStar && star > rating;
                  return (
                    <button
                      key={star}
                      type="button"
                      role="radio"
                      aria-checked={rating === star}
                      aria-label={`${star} star${star === 1 ? '' : 's'}`}
                      className={cx('fb-star', filled && 'is-filled', preview && 'is-preview', star === activeStar && 'is-current')}
                      style={{ '--i': star - 1 }}
                      disabled={phase !== 'idle'}
                      onMouseEnter={() => setHover(star)}
                      onFocus={() => setHover(star)}
                      onBlur={() => setHover(0)}
                      onClick={() => {
                        setRating(star);
                        setHover(0);
                        setPopTick((value) => value + 1);
                        if (error) setError('');
                      }}
                    >
                      <Star key={`${star}-${popTick}`} size={32} className="fb-star-svg" strokeWidth={1.8} fill="currentColor" aria-hidden="true" />
                    </button>
                  );
                })}
              </div>
              <span id="fb-rating-hint" className="fb-rating-hint">
                {rating ? `${rating} of 5 stars` : 'Tap a star to rate'}
              </span>
            </fieldset>

            <div className="fb-field">
              <label className="fb-label" htmlFor="fb-email">Email <span className="fb-required">Required</span></label>
              <input
                id="fb-email"
                name="email"
                type="email"
                inputMode="email"
                autoComplete="email"
                autoCapitalize="none"
                spellCheck="false"
                placeholder="name@company.com"
                maxLength={254}
                value={email}
                disabled={phase !== 'idle'}
                onChange={(event) => { setEmail(event.target.value); if (error) setError(''); }}
              />
            </div>

            <div className="fb-field">
              <div className="fb-label-row">
                <label className="fb-label" htmlFor="fb-comment">Comment <span className="fb-optional">Optional</span></label>
                <span className={cx('fb-count', comment.length > MAX_COMMENT && 'is-over')} aria-live="polite">{comment.length}/{MAX_COMMENT}</span>
              </div>
              <textarea
                id="fb-comment"
                name="comment"
                rows={3}
                maxLength={MAX_COMMENT}
                placeholder="Tell us what worked well or what we can improve"
                value={comment}
                disabled={phase !== 'idle'}
                onChange={(event) => { setComment(event.target.value.slice(0, MAX_COMMENT)); if (error) setError(''); }}
              />
            </div>

            {/* Honeypot: hidden from people, tempting for bots. */}
            <div className="fb-hp" aria-hidden="true">
              <label htmlFor="fb-website">Website</label>
              <input
                id="fb-website"
                name="website"
                type="text"
                tabIndex={-1}
                autoComplete="off"
                value={website}
                onChange={(event) => setWebsite(event.target.value)}
              />
            </div>

            <div className="fb-error-slot" aria-live="assertive">
              {error && (
                <div key={shakeKey} className="fb-error" role="alert">
                  <AlertCircle size={16} aria-hidden="true" />
                  <span>{error}</span>
                </div>
              )}
            </div>

            <button
              type="button"
              className={cx(
                'fb-send',
                phase === 'sending' && 'is-sending',
                phase === 'sent' && 'is-sent',
                !rating && phase === 'idle' && 'is-waiting',
              )}
              onClick={handleSend}
              disabled={phase !== 'idle'}
              aria-busy={phase === 'sending' || undefined}
              aria-label={phase === 'sent' ? 'Feedback sent' : undefined}
            >
              {ripples.map((id) => <span key={id} className="fb-ripple" aria-hidden="true" />)}
              <span className="fb-send-label">{phase === 'sending' ? 'Sending…' : 'Send'}</span>
              <span className="fb-check" aria-hidden="true">
                <svg viewBox="0 0 24 24" width="24" height="24" fill="none" stroke="currentColor" strokeWidth="3" strokeLinecap="round" strokeLinejoin="round">
                  <path pathLength="1" d="M5 12.5l4.6 4.6L19 7.5" />
                </svg>
              </span>
            </button>

            {phase === 'sent' && (
              <p className="fb-sent-note" role="status">Thank you. Your feedback was sent.</p>
            )}

            <p className="fb-privacy">Your email is used only to follow up on your feedback.</p>
          </form>
        )}
      </section>
    </div>
  );

  return createPortal(sheet, document.body);
}
