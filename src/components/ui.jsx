import React, {
  useCallback, useEffect, useId, useLayoutEffect, useMemo, useRef, useState,
} from 'react';
import { createPortal } from 'react-dom';
import {
  Check, ChevronDown, ChevronUp, Copy, Loader2, Moon, Search, Sun, X,
} from 'lucide-react';
import { useTheme, useToast } from '../lib/context.jsx';
import { copyText, cx, hueForName, initials, prefersReducedMotion } from '../lib/utils.js';

export function LogoMark({ size = 36 }) {
  const id = useId().replace(/:/g, '');
  return (
    <svg width={size} height={size} viewBox="0 0 48 48" aria-hidden="true" className="logo-mark">
      <defs>
        <linearGradient id={`flow-${id}`} x1="0" y1="0" x2="1" y2="1">
          <stop offset="0" stopColor="#5AC8FA" />
          <stop offset="1" stopColor="#0071E3" />
        </linearGradient>
      </defs>
      <rect width="48" height="48" rx="14" fill={`url(#flow-${id})`} />
      <path d="M10 18c6-6 10.5 6 16.5 0S35 13.5 38 15" fill="none" stroke="#fff" strokeWidth="4.2" strokeLinecap="round" />
      <path d="M10 30c6-6 10.5 6 16.5 0S35 25.5 38 27" fill="none" stroke="#fff" strokeOpacity=".72" strokeWidth="4.2" strokeLinecap="round" />
    </svg>
  );
}

export function Logo({ compact = false }) {
  return (
    <span className={cx('logo', compact && 'logo-compact')}>
      <LogoMark size={compact ? 32 : 36} />
      {!compact && (
        <span className="logo-word" aria-label="FlowTeams">
          Flow<span>Teams</span>
        </span>
      )}
    </span>
  );
}

export function Spinner({ size = 16, className = '' }) {
  return <Loader2 size={size} className={cx('spinner', className)} aria-hidden="true" />;
}

export function Button({
  children, variant = 'primary', size = 'md', className = '', loading = false, disabled = false,
  icon: Icon = null, iconRight: IconRight = null, onClick, type = 'button', raw = false, ...rest
}) {
  const [ripples, setRipples] = useState([]);
  const timers = useRef(new Set());

  useEffect(() => () => {
    for (const timer of timers.current) clearTimeout(timer);
    timers.current.clear();
  }, []);

  const handlePointerDown = (event) => {
    if (disabled || loading || prefersReducedMotion()) return;
    const rect = event.currentTarget.getBoundingClientRect();
    const size = Math.max(rect.width, rect.height) * 2.1;
    const id = `${Date.now()}-${Math.random()}`;
    setRipples((items) => [...items.slice(-2), {
      id, x: event.clientX - rect.left, y: event.clientY - rect.top, size,
    }]);
    const timer = setTimeout(() => {
      timers.current.delete(timer);
      setRipples((items) => items.filter((item) => item.id !== id));
    }, 620);
    timers.current.add(timer);
  };

  return (
    <button
      type={type}
      className={cx('btn', `btn-${variant}`, `btn-${size}`, loading && 'is-loading', className)}
      disabled={disabled || loading}
      onClick={onClick}
      onPointerDown={handlePointerDown}
      aria-busy={loading || undefined}
      {...rest}
    >
      {ripples.map((ripple) => (
        <span key={ripple.id} className="ripple" style={{ left: ripple.x, top: ripple.y, width: ripple.size, height: ripple.size }} aria-hidden="true" />
      ))}
      {loading ? <Spinner size={16} /> : Icon ? <Icon size={size === 'sm' ? 15 : 17} aria-hidden="true" /> : null}
      {raw
        ? children
        : (children !== undefined && children !== null && <span className="btn-label">{children}</span>)}
      {IconRight && !loading ? <IconRight size={size === 'sm' ? 15 : 17} aria-hidden="true" /> : null}
    </button>
  );
}

export function IconButton({ label, children, className = '', variant = 'ghost', size = 'icon', ...rest }) {
  return (
    <Button aria-label={label} title={label} size={size} variant={variant} className={cx('icon-btn', className)} {...rest}>
      {children}
    </Button>
  );
}

export function Avatar({ name, size = 'md', className = '' }) {
  return (
    <span
      className={cx('avatar', `avatar-${size}`, className)}
      style={{ '--avatar-h': `${hueForName(name)}deg` }}
      aria-hidden="true"
    >
      {initials(name)}
    </span>
  );
}

export function AmbientBlobs({ className = '' }) {
  return (
    <div className={cx('auth-blobs', 'ambient-blobs', className)} aria-hidden="true">
      <span className="auth-blob blob-one" />
      <span className="auth-blob blob-two" />
      <span className="auth-blob blob-three" />
      <span className="auth-blob blob-four" />
    </div>
  );
}

export function RunSteps({ steps = [], className = '', label = 'Run steps' }) {
  return (
    <ol className={cx('run-steps', className)} aria-label={label}>
      {steps.map((step) => (
        <li key={step.key || step.label} className={cx('step', `is-${step.state || 'wait'}`)}>
          <span className="step-dot" aria-hidden="true">
            <svg viewBox="0 0 24 24">
              <path pathLength="1" d="M5 12.5l4.5 4.5L19 7.5" />
            </svg>
          </span>
          <span className="step-copy">
            <span className="step-label">{step.label}</span>
            {step.detail && <span className="step-detail">{step.detail}</span>}
          </span>
        </li>
      ))}
    </ol>
  );
}

export function ThemeToggle({ className = '' }) {
  const { mode, themePref, toggleTheme } = useTheme();
  const next = themePref === 'auto' ? 'light' : themePref === 'light' ? 'dark' : 'auto';
  const prefLabel = themePref.charAt(0).toUpperCase() + themePref.slice(1);
  return (
    <IconButton
      label={`Theme: ${prefLabel}. Switch to ${next}`}
      className={cx('theme-toggle', className)}
      onClick={toggleTheme}
    >
      {mode === 'dark' ? <Sun size={18} /> : <Moon size={18} />}
    </IconButton>
  );
}

export function Modal({
  open, onClose, title, subtitle, children, footer, size = 'md', origin = null, className = '', bodyClassName = '',
}) {
  const panelRef = useRef(null);
  const titleId = useId();
  const [rise, setRise] = useState({ x: 0, y: 0 });
  const onCloseRef = useRef(onClose);
  const originRef = useRef(origin);
  onCloseRef.current = onClose;
  originRef.current = origin;

  useEffect(() => {
    if (!open) return undefined;
    const previous = document.activeElement;
    const start = originRef.current;
    if (start && Number.isFinite(start.x) && Number.isFinite(start.y)) {
      setRise({
        x: Math.max(-320, Math.min(320, start.x - window.innerWidth / 2)),
        y: Math.max(-260, Math.min(260, start.y - window.innerHeight / 2)),
      });
    } else {
      setRise({ x: 0, y: 36 });
    }
    const timer = setTimeout(() => panelRef.current?.focus({ preventScroll: true }), 0);
    const onKeyDown = (event) => {
      if (event.key === 'Escape' && onCloseRef.current) {
        event.preventDefault();
        onCloseRef.current();
      }
      if (event.key === 'Tab' && panelRef.current) {
        const focusable = [...panelRef.current.querySelectorAll(
          'a[href], button:not([disabled]), textarea:not([disabled]), input:not([disabled]), select:not([disabled]), [tabindex]:not([tabindex="-1"])',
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
    return () => {
      clearTimeout(timer);
      document.removeEventListener('keydown', onKeyDown);
      if (previous && typeof previous.focus === 'function') {
        try { previous.focus({ preventScroll: true }); } catch { /* ignore */ }
      }
    };
  }, [open]);

  if (!open) return null;

  return createPortal(
    <div className="modal-layer" role="presentation">
      <div className="modal-backdrop" onMouseDown={(event) => { if (event.target === event.currentTarget && onCloseRef.current) onCloseRef.current(); }} />
      <section
        ref={panelRef}
        className={cx('modal-panel glass', `modal-${size}`, className)}
        role="dialog"
        aria-modal="true"
        aria-labelledby={title ? titleId : undefined}
        tabIndex={-1}
        style={{ '--rise-x': `${rise.x}px`, '--rise-y': `${rise.y}px` }}
      >
        <span className="modal-grab" aria-hidden="true" />
        <header className="modal-head">
          <div className="modal-heading">
            {title && <h2 id={titleId}>{title}</h2>}
            {subtitle && <p>{subtitle}</p>}
          </div>
          {onClose && (
            <IconButton label="Close dialog" onClick={onClose} className="modal-close">
              <X size={18} />
            </IconButton>
          )}
        </header>
        <div className={cx('modal-body', bodyClassName)}>{children}</div>
        {footer && <footer className="modal-foot">{footer}</footer>}
      </section>
    </div>,
    document.body,
  );
}

export function ConfirmDialog({
  open, title, message, confirmLabel = 'Delete', cancelLabel = 'Cancel', tone = 'danger',
  onConfirm, onCancel, loading = false, origin = null,
}) {
  return (
    <Modal
      open={open}
      onClose={loading ? undefined : onCancel}
      title={title}
      size="sm"
      origin={origin}
      footer={(
        <>
          <Button variant="secondary" onClick={onCancel} disabled={loading}>{cancelLabel}</Button>
          <Button variant={tone === 'danger' ? 'danger' : 'primary'} onClick={onConfirm} loading={loading}>{confirmLabel}</Button>
        </>
      )}
    >
      <p className="confirm-text">{message}</p>
    </Modal>
  );
}

export function PopMenu({ open, anchorEl, onClose, children, align = 'end', width = 228, label = 'Menu' }) {
  const menuRef = useRef(null);
  const [pos, setPos] = useState(null);

  useLayoutEffect(() => {
    if (!open || !anchorEl) {
      setPos(null);
      return undefined;
    }
    const update = () => {
      const anchor = anchorEl.getBoundingClientRect();
      const menu = menuRef.current;
      const menuWidth = menu?.offsetWidth || width || 220;
      const menuHeight = menu?.offsetHeight || 240;
      let left = align === 'end' ? anchor.right - menuWidth : anchor.left;
      left = Math.max(8, Math.min(window.innerWidth - menuWidth - 8, left));
      let top = anchor.bottom + 8;
      let originEdge = 'top';
      if (top + menuHeight > window.innerHeight - 8) {
        top = Math.max(8, anchor.top - menuHeight - 8);
        originEdge = 'bottom';
      }
      const originX = Math.max(0, Math.min(menuWidth, anchor.left + anchor.width / 2 - left));
      const originY = originEdge === 'top'
        ? Math.max(0, Math.min(menuHeight, anchor.bottom - top))
        : Math.max(0, Math.min(menuHeight, anchor.top - top));
      setPos((current) => {
        if (current && current.left === left && current.top === top
          && current.originX === originX && current.originY === originY) return current;
        return { left, top, originX, originY };
      });
    };
    update();
    const raf = requestAnimationFrame(update);
    window.addEventListener('resize', update);
    window.addEventListener('scroll', update, true);
    return () => {
      cancelAnimationFrame(raf);
      window.removeEventListener('resize', update);
      window.removeEventListener('scroll', update, true);
    };
  }, [open, anchorEl, align, width]);

  useEffect(() => {
    if (!open) return undefined;
    const onPointerDown = (event) => {
      if (menuRef.current?.contains(event.target)) return;
      if (anchorEl?.contains?.(event.target)) return;
      onClose?.();
    };
    const onKeyDown = (event) => {
      if (event.key === 'Escape') {
        event.preventDefault();
        onClose?.();
        anchorEl?.focus?.();
        return;
      }
      if (!['ArrowDown', 'ArrowUp', 'Home', 'End'].includes(event.key)) return;
      const items = [...(menuRef.current?.querySelectorAll('[role="menuitem"]:not([disabled])') || [])];
      if (items.length === 0) return;
      event.preventDefault();
      const index = items.indexOf(document.activeElement);
      let nextIndex = 0;
      if (event.key === 'End') nextIndex = items.length - 1;
      else if (event.key === 'ArrowDown') nextIndex = index < 0 ? 0 : (index + 1) % items.length;
      else if (event.key === 'ArrowUp') nextIndex = index <= 0 ? items.length - 1 : index - 1;
      items[nextIndex]?.focus();
    };
    document.addEventListener('pointerdown', onPointerDown, true);
    document.addEventListener('keydown', onKeyDown);
    return () => {
      document.removeEventListener('pointerdown', onPointerDown, true);
      document.removeEventListener('keydown', onKeyDown);
    };
  }, [open, anchorEl, onClose]);

  useLayoutEffect(() => {
    if (!open || !pos) return undefined;
    const menu = menuRef.current;
    if (!menu) return undefined;
    const items = [...menu.querySelectorAll('[role="menuitem"]')];
    items.forEach((item, index) => item.style.setProperty('--i', String(index)));
    const first = items.find((item) => !item.disabled);
    const timer = setTimeout(() => first?.focus({ preventScroll: true }), 0);
    return () => clearTimeout(timer);
  }, [open, pos]);

  if (!open) return null;

  return createPortal(
    <div
      ref={menuRef}
      className={cx('popmenu glass', pos && 'is-positioned')}
      role="menu"
      aria-label={label}
      style={{
        left: pos?.left ?? -9999,
        top: pos?.top ?? -9999,
        width,
        '--menu-origin-x': pos ? `${pos.originX}px` : 'right',
        '--menu-origin-y': pos ? `${pos.originY}px` : 'top',
      }}
    >
      {typeof children === 'function' ? children({ close: onClose }) : children}
    </div>,
    document.body,
  );
}

export function MenuItem({ icon: Icon, children, onClick, danger = false, disabled = false, hint = '' }) {
  return (
    <button type="button" role="menuitem" className={cx('menu-item', danger && 'is-danger')} disabled={disabled} onClick={onClick}>
      {Icon && <Icon size={16} aria-hidden="true" />}
      <span className="menu-item-label">{children}</span>
      {hint && <span className="menu-hint">{hint}</span>}
    </button>
  );
}

export function CopyButton({
  value, label = 'Copy', copiedLabel = 'Copied to clipboard', variant = 'secondary', size = 'sm',
  iconOnly = false, className = '', tooltip = true, onCopied, disabled = false, ariaLabel,
}) {
  const [copied, setCopied] = useState(false);
  const timer = useRef(null);
  const { toast } = useToast();

  useEffect(() => () => clearTimeout(timer.current), []);

  const handleCopy = async (event) => {
    event?.stopPropagation?.();
    const ok = await copyText(value);
    if (!ok) {
      toast('Could not copy automatically. Select the text and copy it manually.', 'error');
      return;
    }
    setCopied(true);
    onCopied?.();
    clearTimeout(timer.current);
    timer.current = setTimeout(() => setCopied(false), 1900);
  };

  return (
    <span className={cx('copy-wrap', className)}>
      <Button
        type="button"
        raw
        variant={variant}
        size={iconOnly ? 'icon' : size}
        onClick={handleCopy}
        disabled={disabled}
        className={cx('copy-btn', copied && 'is-copied', iconOnly && 'icon-btn')}
        aria-label={ariaLabel || (copied ? copiedLabel : label)}
        title={iconOnly ? label : undefined}
      >
        <span className="copy-label" aria-hidden="true">
          <Copy size={size === 'sm' ? 14 : 16} className="copy-glyph" />
          {!iconOnly && <span className="copy-text">{label}</span>}
        </span>
        <svg className="copy-chk" viewBox="0 0 24 24" aria-hidden="true">
          <path pathLength="1" d="M5 12.5l4.5 4.5L19 7.5" />
        </svg>
      </Button>
      {tooltip && copied && (
        <span className="copy-tooltip" role="status">{copiedLabel}</span>
      )}
    </span>
  );
}

export function SearchSelect({
  label, value, onChange, options = [], placeholder = 'Select an option', searchPlaceholder = 'Type to search…',
  disabled = false, emptyText = 'No matches.', id: providedId, note = '',
}) {
  const autoId = useId();
  const id = providedId || autoId;
  const listId = `${id}-listbox`;
  const rootRef = useRef(null);
  const inputRef = useRef(null);
  const [open, setOpen] = useState(false);
  const [query, setQuery] = useState('');
  const [activeIndex, setActiveIndex] = useState(0);

  const selected = options.find((option) => option.value === value) || null;
  const filtered = useMemo(() => {
    const q = query.trim().toLowerCase();
    if (!q) return options;
    return options.filter((option) => `${option.label} ${option.sublabel || ''}`.toLowerCase().includes(q));
  }, [options, query]);

  useEffect(() => {
    if (!open) return undefined;
    const onPointerDown = (event) => {
      if (!rootRef.current?.contains(event.target)) {
        setOpen(false);
        setQuery('');
      }
    };
    document.addEventListener('pointerdown', onPointerDown, true);
    return () => document.removeEventListener('pointerdown', onPointerDown, true);
  }, [open]);

  useEffect(() => {
    if (open) {
      const index = filtered.findIndex((option) => option.value === value);
      setActiveIndex(index >= 0 ? index : 0);
      const timer = setTimeout(() => inputRef.current?.focus(), 20);
      return () => clearTimeout(timer);
    }
    return undefined;
  }, [open]); // eslint-disable-line react-hooks/exhaustive-deps

  const openMenu = () => {
    if (disabled) return;
    setQuery('');
    setOpen(true);
  };

  const choose = (option) => {
    onChange?.(option.value, option);
    setOpen(false);
    setQuery('');
  };

  const onInputKeyDown = (event) => {
    if (event.key === 'ArrowDown') {
      event.preventDefault();
      setActiveIndex((index) => Math.min(filtered.length - 1, index + 1));
    } else if (event.key === 'ArrowUp') {
      event.preventDefault();
      setActiveIndex((index) => Math.max(0, index - 1));
    } else if (event.key === 'Enter') {
      event.preventDefault();
      if (filtered[activeIndex]) choose(filtered[activeIndex]);
    } else if (event.key === 'Escape') {
      event.preventDefault();
      setOpen(false);
      setQuery('');
    } else if (event.key === 'Tab') {
      setOpen(false);
      setQuery('');
    }
  };

  return (
    <div className={cx('search-select', open && 'is-open', disabled && 'is-disabled', !selected && 'is-empty')} ref={rootRef}>
      {label && <label className="field-label" htmlFor={id}>{label}</label>}
      {!open ? (
        <button
          id={id}
          type="button"
          className="select-trigger"
          onClick={openMenu}
          disabled={disabled}
          aria-haspopup="listbox"
          aria-expanded="false"
          aria-controls={listId}
        >
          <span className="select-value">{selected ? selected.label : <span className="select-placeholder">{placeholder}</span>}</span>
          <ChevronDown size={17} aria-hidden="true" />
        </button>
      ) : (
        <div className="select-search-row">
          <Search size={16} aria-hidden="true" />
          <input
            ref={inputRef}
            id={id}
            type="text"
            role="combobox"
            aria-expanded="true"
            aria-controls={listId}
            aria-autocomplete="list"
            aria-activedescendant={filtered[activeIndex] ? `${id}-opt-${activeIndex}` : undefined}
            value={query}
            onChange={(event) => { setQuery(event.target.value); setActiveIndex(0); }}
            onKeyDown={onInputKeyDown}
            placeholder={searchPlaceholder}
            autoComplete="off"
            spellCheck="false"
          />
          <ChevronUp size={17} aria-hidden="true" />
        </div>
      )}
      {open && (
        <div className="select-menu glass" id={listId} role="listbox" aria-label={label || placeholder}>
          {filtered.length === 0 && <div className="select-empty">{emptyText}</div>}
          {filtered.map((option, index) => (
            <button
              key={option.value}
              id={`${id}-opt-${index}`}
              type="button"
              role="option"
              aria-selected={option.value === value}
              className={cx('select-option', index === activeIndex && 'is-active', option.value === value && 'is-selected')}
              onMouseEnter={() => setActiveIndex(index)}
              onClick={() => choose(option)}
            >
              <span className="select-option-text">
                <span className="select-option-label">{option.label}</span>
                {option.sublabel && <span className="select-option-sub">{option.sublabel}</span>}
              </span>
              {option.value === value && <Check size={15} aria-hidden="true" />}
            </button>
          ))}
        </div>
      )}
      {note && <p className="field-note">{note}</p>}
    </div>
  );
}

export function Segmented({ options, value, onChange, label, className = '' }) {
  const wrapRef = useRef(null);
  const indicatorRef = useRef(null);
  const prevRef = useRef(null);
  const [indicator, setIndicator] = useState({ left: 0, width: 0 });

  const measure = useCallback((animate = true) => {
    const wrap = wrapRef.current;
    if (!wrap) return;
    const active = wrap.querySelector('[aria-pressed="true"]');
    if (!active) return;
    const next = { left: active.offsetLeft, width: active.offsetWidth };
    const prev = prevRef.current;
    if (animate && prev && !prefersReducedMotion() && (prev.left !== next.left || prev.width !== next.width)) {
      const left = Math.min(prev.left, next.left);
      const right = Math.max(prev.left + prev.width, next.left + next.width);
      indicatorRef.current?.getAnimations?.().forEach((animation) => animation.cancel());
      indicatorRef.current?.animate([
        { left: `${prev.left}px`, width: `${prev.width}px` },
        { left: `${left}px`, width: `${right - left}px`, offset: 0.45 },
        { left: `${next.left}px`, width: `${next.width}px` },
      ], { duration: 560, easing: 'cubic-bezier(.3,.9,.3,1)' });
    }
    prevRef.current = next;
    setIndicator(next);
  }, []);

  useLayoutEffect(() => {
    measure(true);
    const onResize = () => measure(false);
    const observer = new ResizeObserver(onResize);
    if (wrapRef.current) observer.observe(wrapRef.current);
    window.addEventListener('resize', onResize);
    return () => {
      observer.disconnect();
      window.removeEventListener('resize', onResize);
    };
  }, [measure, value, options.length]);

  return (
    <div className={cx('segmented', className)} ref={wrapRef} role="group" aria-label={label}>
      <span ref={indicatorRef} className="segmented-indicator" style={{ left: indicator.left, width: indicator.width }} aria-hidden="true" />
      {options.map((option) => (
        <button
          key={option.value}
          type="button"
          className={cx('segmented-btn', value === option.value && 'is-active')}
          aria-pressed={value === option.value}
          onClick={() => onChange?.(option.value)}
        >
          {option.icon && <option.icon size={15} aria-hidden="true" />}
          {option.label}
        </button>
      ))}
    </div>
  );
}
