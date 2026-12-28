import React from 'react';
import { useNavigate } from 'react-router-dom';
import SpotlightCard from './ui/SpotlightCard.jsx';
import HoldButton from './ui/HoldButton.jsx';
import { useThemeTokens } from './ui/theme-tokens.js';
import { Avatar } from './ui.jsx';
import { Icon } from './Icon.jsx';
import { cx } from '../lib/utils.js';
import { LINKEDIN_PROFILE_URL } from '../lib/site.js';

/**
 * The FlowTeams profile card, rebuilt as a React Bits SpotlightCard.
 * Used in the bottom-right profile menu, at the top of Settings > Profile
 * and in the About me sheet. Colours are the app's glass tokens.
 */
export default function ProfileCard({
  user,
  statusLine,
  actions = [],
  className = '',
  showActions = true,
}) {
  const tokens = useThemeTokens();
  const navigate = useNavigate();
  const defaultActions = [
    {
      key: 'feedback',
      icon: 'MessageSquareHeart',
      label: 'Give feedback',
      onClick: actions.find((item) => item.key === 'feedback')?.onClick,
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
      onClick: actions.find((item) => item.key === 'about')?.onClick,
    },
    {
      key: 'security',
      icon: 'ShieldCheck',
      label: 'Security',
      onClick: () => navigate('/app/settings/security'),
    },
    {
      key: 'privacy',
      icon: 'Lock',
      label: 'Privacy and data',
      onClick: () => navigate('/app/settings/privacy'),
    },
    {
      key: 'signout',
      icon: 'LogOut',
      label: 'Sign out',
      danger: true,
      hold: true,
      onHold: actions.find((item) => item.key === 'signout')?.onHold || actions.find((item) => item.key === 'signout')?.onClick,
    },
  ];
  const list = actions.length > 0 ? actions : defaultActions;
  const status = statusLine
    || (user?.role === 'admin' ? 'Signed in · Admin' : 'Signed in · Member');

  return (
    <SpotlightCard
      className={cx('profile-spotlight', className)}
      spotlightColor={tokens.accent}
      intensity={0.15}
      spotlightSize={240}
      softness={0.7}
      shape="circle"
      borderGlow={0.6}
      proximity={80}
      smoothing={0.3}
      flare
      grain={0}
      ambient={false}
      theme={tokens.mode}
      style={{
        '--spotlight-card-surface': 'var(--glass-strong)',
        '--spotlight-card-border': 'var(--stroke)',
        '--spotlight-card-shadow': 'var(--shadow)',
      }}
    >
      <div className="profile-spotlight-head">
        <Avatar name={user?.name || ''} size="lg" />
        <div className="profile-spotlight-id">
          <strong>{user?.name || 'Your account'}</strong>
          <span>{user?.email || ''}</span>
        </div>
      </div>
      <p className="profile-status-line">
        <span className="profile-status-dot" aria-hidden="true" />
        {status}
      </p>
      {showActions && (
        <div className="profile-card-actions" role="menu" aria-label="Profile actions">
          {list.map((action) => (
            action.href ? (
              <a
                key={action.key || action.label}
                role="menuitem"
                className="menu-item profile-menu-link"
                href={action.href}
                target={action.external ? '_blank' : undefined}
                rel={action.external ? 'noopener noreferrer' : undefined}
                onClick={action.onClick}
              >
                <Icon name={action.icon} size="sm" />
                <span className="menu-item-label">{action.label}</span>
              </a>
            ) : action.hold ? (
              <HoldButton
                key={action.key || action.label}
                size="md"
                holdTime={700}
                doneLabel={action.doneLabel || 'Signed out'}
                icon={action.icon ? <Icon name={action.icon} size="sm" /> : null}
                backgroundColor="var(--glass-inset)"
                fillColor="var(--red)"
                textColor="var(--red-text)"
                fillTextColor="var(--white)"
                disabled={action.disabled}
                onHold={action.onHold}
                className="profile-hold-action"
              >
                {action.label}
              </HoldButton>
            ) : (
              <button
                key={action.key || action.label}
                type="button"
                role="menuitem"
                className={cx('menu-item', action.danger && 'is-danger')}
                disabled={action.disabled}
                onClick={action.onClick}
              >
                {action.icon && <Icon name={action.icon} size="sm" />}
                <span className="menu-item-label">{action.label}</span>
              </button>
            )
          ))}
        </div>
      )}
    </SpotlightCard>
  );
}
