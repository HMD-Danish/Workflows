import React, { useEffect, useRef, useState } from 'react';
import { useNavigate } from 'react-router-dom';
import { cx } from '../lib/utils.js';
import { Avatar, MenuItem, PopMenu } from './ui.jsx';
import { Icon } from './Icon.jsx';
import { LINKEDIN_PROFILE_URL } from '../lib/site.js';

/**
 * Fixed bottom-right profile button (44 px avatar) with an upward, frosted
 * Apple-style menu. It hides while any sheet or modal is open and returns focus
 * to the button when a sheet opened from the menu closes.
 */
export default function ProfileMenu({ user, onFeedback, onAbout, onSignOut, signingOut = false, onWhatsNew, hasUnseenNews = false }) {
  const navigate = useNavigate();
  const buttonRef = useRef(null);
  const [open, setOpen] = useState(false);
  const [hidden, setHidden] = useState(false);
  const sheetWasOpen = useRef(false);
  const returnFocus = useRef(false);

  useEffect(() => {
    const anySheetOpen = () => Boolean(document.querySelector('.modal-layer, .fb-layer, .admin-sheet-backdrop'));
    const check = () => {
      const isOpen = anySheetOpen();
      if (isOpen) {
        if (!sheetWasOpen.current) {
          sheetWasOpen.current = true;
          setOpen(false);
        }
        setHidden(true);
      } else if (sheetWasOpen.current) {
        sheetWasOpen.current = false;
        setHidden(false);
        if (returnFocus.current) {
          returnFocus.current = false;
          requestAnimationFrame(() => {
            try { buttonRef.current?.focus({ preventScroll: true }); } catch { /* ignore */ }
          });
        }
      } else if (hidden) {
        setHidden(false);
      }
    };
    check();
    const observer = new MutationObserver(check);
    observer.observe(document.body, { childList: true, subtree: true, attributes: true, attributeFilter: ['class', 'style'] });
    return () => observer.disconnect();
  }, [hidden]);

  if (hidden) return null;

  const select = (action) => {
    returnFocus.current = true;
    setOpen(false);
    action?.();
  };

  return (
    <>
      <button
        ref={buttonRef}
        type="button"
        className={cx('profile-fab', open && 'is-open')}
        aria-label={`Open profile menu for ${user?.name || 'your account'}`}
        aria-haspopup="menu"
        aria-expanded={open}
        title="Profile and account"
        onClick={() => setOpen((value) => !value)}
      >
        <Avatar name={user?.name || ''} size="md" />
      </button>
      <PopMenu
        open={open}
        anchorEl={buttonRef.current}
        onClose={() => setOpen(false)}
        align="end"
        width={286}
        label="Profile and account"
      >
        {({ close }) => (
          <>
            <div className="profile-menu-head" role="presentation">
              <Avatar name={user?.name || ''} size="lg" />
              <div className="profile-menu-id">
                <strong>{user?.name}</strong>
                <span>{user?.email}</span>
              </div>
            </div>
            <MenuItem icon="Megaphone" className={hasUnseenNews ? 'has-news' : ''} onClick={() => select(() => onWhatsNew?.())}>
              What&apos;s new
              {hasUnseenNews && <span className="profile-news-dot" aria-label="New release" role="status" />}
            </MenuItem>
            <MenuItem icon="Settings" onClick={() => select(() => navigate('/app/settings'))}>Settings</MenuItem>
            <MenuItem icon="ShieldCheck" onClick={() => select(() => navigate('/app/settings/security'))}>Security</MenuItem>
            <MenuItem icon="Lock" onClick={() => select(() => navigate('/app/settings/privacy'))}>Privacy and data</MenuItem>
            <div className="menu-sep" role="separator" />
            <MenuItem icon="MessageSquareHeart" onClick={() => { returnFocus.current = true; close(); onFeedback?.(); }}>Give feedback</MenuItem>
            <a
              role="menuitem"
              className="menu-item profile-menu-link"
              href={LINKEDIN_PROFILE_URL}
              target="_blank"
              rel="noopener noreferrer"
              onClick={() => close()}
            >
              <Icon name="Linkedin" size="sm" />
              <span className="menu-item-label">Connect on LinkedIn</span>
            </a>
            <MenuItem icon="Info" onClick={() => { returnFocus.current = true; close(); onAbout?.(); }}>About me</MenuItem>
            <div className="menu-sep" role="separator" />
            <MenuItem icon="LogOut" danger disabled={signingOut} onClick={() => select(onSignOut)}>
              {signingOut ? 'Signing out…' : 'Sign out'}
            </MenuItem>
          </>
        )}
      </PopMenu>
    </>
  );
}
