import React, { useEffect, useRef, useState } from 'react';
import { useNavigate } from 'react-router-dom';
import { cx } from '../lib/utils.js';
import { Avatar, PopMenu } from './ui.jsx';
import ProfileCard from './ProfileCard.jsx';
import { LINKEDIN_PROFILE_URL } from '../lib/site.js';

/**
 * Fixed bottom-right profile button (44 px avatar) with an upward, frosted
 * Apple-style card. The card itself is a React Bits SpotlightCard.
 * It hides while any sheet or modal is open and returns focus to the button
 * when a sheet opened from the card closes.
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
        aria-label={`Open profile card for ${user?.name || 'your account'}`}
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
        width={300}
        label="Profile and account"
      >
        {() => (
          <ProfileCard
            user={user}
            actions={[
              {
                key: 'whatsnew',
                icon: 'Megaphone',
                label: "What's new",
                onClick: () => select(() => onWhatsNew?.()),
              },
              {
                key: 'feedback',
                icon: 'MessageSquareHeart',
                label: 'Give feedback',
                onClick: () => { returnFocus.current = true; setOpen(false); onFeedback?.(); },
              },
              {
                key: 'linkedin',
                icon: 'Linkedin',
                label: 'Connect on LinkedIn',
                href: LINKEDIN_PROFILE_URL,
                external: true,
              },
              {
                key: 'about',
                icon: 'Info',
                label: 'About me',
                onClick: () => { returnFocus.current = true; setOpen(false); onAbout?.(); },
              },
              {
                key: 'security',
                icon: 'ShieldCheck',
                label: 'Security',
                onClick: () => select(() => navigate('/app/settings/security')),
              },
              {
                key: 'privacy',
                icon: 'Lock',
                label: 'Privacy and data',
                onClick: () => select(() => navigate('/app/settings/privacy')),
              },
              {
                key: 'signout',
                icon: 'LogOut',
                label: 'Sign out',
                doneLabel: 'Signed out',
                hold: true,
                danger: true,
                disabled: signingOut,
                onHold: () => {
                  returnFocus.current = true;
                  setOpen(false);
                  onSignOut?.();
                },
              },
            ]}
          />
        )}
      </PopMenu>
    </>
  );
}
