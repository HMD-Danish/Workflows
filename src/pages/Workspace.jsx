import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { Navigate, Route, Routes, useLocation, useMatch, useNavigate, useNavigationType } from 'react-router-dom';
import {
  Bell, BellOff, Check, ChevronDown, ChevronLeft, ChevronRight, Eye, EyeOff, Hash, Lock, LogOut, Menu, Plus,
  Settings, UserPlus, Users, Workflow as WorkflowIcon, X,
} from 'lucide-react';
import { api } from '../lib/api.js';
import { connectRealtime } from '../../freebuff-realtime/browser.js';
import { on, emit } from '../lib/bus.js';
import { useApp } from '../lib/auth.jsx';
import { useToast } from '../lib/context.jsx';
import { cx, errorText, plural, pointerOrigin, prefersReducedMotion } from '../lib/utils.js';
import {
  AmbientBlobs, Avatar, Button, IconButton, LogoMark, Modal, PopMenu, Spinner, ThemeToggle,
} from '../components/ui.jsx';
import { Logo } from '../components/Logo.jsx';
import { CreateChannelDialog, CreateTeamDialog } from '../components/ChannelDialogs.jsx';
import AboutSheet from '../components/AboutSheet.jsx';
import FeedbackSheet from '../components/FeedbackSheet.jsx';
import MoreSection from '../components/MoreSection.jsx';
import ChannelPage from './ChannelPage.jsx';
import WorkflowsPage from './WorkflowsPage.jsx';
import SettingsPage from './SettingsPage.jsx';
import AdminPage from './AdminPage.jsx';


// Admins without 2FA see a strong prompt after sign-in (once per browser session).
function AdminTwoFactorPrompt() {
  const { user } = useApp();
  const navigate = useNavigate();
  const [dismissed, setDismissed] = useState(() => {
    try { return sessionStorage.getItem('ft_admin_2fa_prompt') === '1'; } catch { return false; }
  });
  const visible = user?.role === 'admin' && !user.twoFactorEnabled && !dismissed;
  if (!visible) return null;
  const dismiss = () => {
    try { sessionStorage.setItem('ft_admin_2fa_prompt', '1'); } catch { /* private mode */ }
    setDismissed(true);
  };
  const setup = () => {
    try { sessionStorage.setItem('ft_admin_2fa_prompt', '1'); } catch { /* private mode */ }
    setDismissed(true);
    navigate('/app/settings/admin?tab=security');
  };
  return (
    <Modal
      open
      onClose={dismiss}
      title="Protect your admin account"
      subtitle="Two-factor authentication is strongly recommended for admins."
      size="sm"
      footer={(
        <>
          <Button variant="secondary" onClick={dismiss}>Not now</Button>
          <Button variant="primary" onClick={setup}>Set up 2FA</Button>
        </>
      )}
    >
      <p className="admin-2fa-prompt-text">Add a 6-digit code from an authenticator app when you sign in. This keeps the Admin area safe even if your password is exposed.</p>
    </Modal>
  );
}

// ---------------------------------------------------------------------------
// Gliding nav indicator (rail + mobile tabs)
// ---------------------------------------------------------------------------

function GlideNav({ items, orientation = 'vertical', className = '', label }) {
  const ref = useRef(null);
  const indicatorRef = useRef(null);
  const prevRef = useRef(null);
  const [indicator, setIndicator] = useState({ left: 0, top: 0, width: 0, height: 0 });
  const activeKey = items.find((item) => item.active)?.key || '';

  const measure = useCallback(() => {
    const nav = ref.current;
    if (!nav) return;
    const active = nav.querySelector('.glide-item.is-active');
    if (!active) return;
    const next = { left: active.offsetLeft, top: active.offsetTop, width: active.offsetWidth, height: active.offsetHeight };
    const prev = prevRef.current;
    const moved = prev && (prev.left !== next.left || prev.top !== next.top
      || prev.width !== next.width || prev.height !== next.height);
    const el = indicatorRef.current;
    if (moved && el && !prefersReducedMotion()) {
      el.getAnimations?.().forEach((animation) => animation.cancel());
      if (orientation === 'horizontal') {
        const left = Math.min(prev.left, next.left);
        const right = Math.max(prev.left + prev.width, next.left + next.width);
        el.animate([
          { transform: `translateX(${prev.left}px)`, width: `${prev.width}px` },
          { transform: `translateX(${left}px)`, width: `${right - left}px`, offset: 0.45 },
          { transform: `translateX(${next.left}px)`, width: `${next.width}px` },
        ], { duration: 560, easing: 'cubic-bezier(.3,.9,.3,1)' });
      } else {
        const top = Math.min(prev.top, next.top);
        const bottom = Math.max(prev.top + prev.height, next.top + next.height);
        el.animate([
          { transform: `translateY(${prev.top}px)`, height: `${prev.height}px` },
          { transform: `translateY(${top}px)`, height: `${bottom - top}px`, offset: 0.45 },
          { transform: `translateY(${next.top}px)`, height: `${next.height}px` },
        ], { duration: 560, easing: 'cubic-bezier(.3,.9,.3,1)' });
      }
    }
    prevRef.current = next;
    setIndicator((current) => {
      if (current.left === next.left && current.top === next.top && current.width === next.width && current.height === next.height) return current;
      return next;
    });
  }, [orientation]);

  useEffect(() => {
    measure();
    const observer = new ResizeObserver(measure);
    if (ref.current) observer.observe(ref.current);
    window.addEventListener('resize', measure);
    return () => {
      observer.disconnect();
      window.removeEventListener('resize', measure);
    };
  }, [measure, activeKey, items.length]);

  return (
    <nav ref={ref} className={cx('glide-nav', `is-${orientation}`, className)} aria-label={label}>
      <span
        ref={indicatorRef}
        className="glide-indicator"
        style={{
          '--ind-left': `${indicator.left}px`,
          '--ind-top': `${indicator.top}px`,
          '--ind-width': `${indicator.width}px`,
          '--ind-height': `${indicator.height}px`,
        }}
        aria-hidden="true"
      />
      {items.map((item) => {
        const Icon = item.icon;
        return (
          <button
            key={item.key}
            type="button"
            className={cx('glide-item', item.active && 'is-active', item.className)}
            aria-current={item.active ? 'page' : undefined}
            aria-label={item.ariaLabel || item.label}
            onClick={item.onClick}
            title={item.title || item.label}
          >
            {Icon && <Icon size={orientation === 'vertical' ? 19 : 20} aria-hidden="true" />}
            <span className="glide-label">{item.label}</span>
            {item.badge > 0 && <span className="glide-badge" aria-label={`${item.badge} unread`}>{item.badge > 99 ? '99+' : item.badge}</span>}
          </button>
        );
      })}
    </nav>
  );
}

// ---------------------------------------------------------------------------
// Shared empty states
// ---------------------------------------------------------------------------

function NoTeamsState({ onCreateTeam, title = 'Create your first team' }) {
  return (
    <div className="page-center">
      <section className="empty-hero glass">
        <span className="empty-hero-art" aria-hidden="true">
          <span className="orb orb-a" /><span className="orb orb-b" /><span className="orb orb-c" />
          <LogoMark size={54} variant="color" />
        </span>
        <p className="eyebrow">FlowTeams</p>
        <h1>{title}</h1>
        <p className="empty-hero-copy">
          A team holds your channels, webhook workflows and alerts. Create one now. You will be its Owner, and you can invite people later.
        </p>
        <div className="empty-hero-actions">
          <Button variant="primary" size="lg" icon={Plus} onClick={onCreateTeam}>Create a team</Button>
        </div>
        <p className="empty-hero-note">
          <UserPlus size={14} aria-hidden="true" /> Got an invite link? Open it in this browser to join someone else&apos;s team.
        </p>
      </section>
    </div>
  );
}

function NoChannelsState({ team, onCreateChannel }) {
  const hiddenCount = team.channels.filter((channel) => channel.hidden).length;
  return (
    <div className="page-center">
      <section className="empty-hero glass">
        <span className="empty-hero-art" aria-hidden="true">
          <span className="orb orb-a" /><span className="orb orb-b" /><span className="orb orb-c" />
          <LogoMark size={54} variant="color" />
        </span>
        <p className="eyebrow">{team.name}</p>
        <h1>{hiddenCount ? 'All channels are hidden' : 'Create your first channel'}</h1>
        <p className="empty-hero-copy">
          {hiddenCount
            ? 'You hid every channel in this team. Show one from the Hidden channels list, or create a new channel.'
            : 'Channels hold your alerts. Make one, then set up a workflow to give it a private webhook URL.'}
        </p>
        <div className="empty-hero-actions">
          <Button variant="primary" size="lg" icon={Plus} onClick={onCreateChannel}>Create a channel</Button>
        </div>
      </section>
    </div>
  );
}

function AlertsHome({ teams, activeTeam, lastChannelByTeam, onCreateTeam, onCreateChannel }) {
  const navigate = useNavigate();
  if (teams.length === 0) return <NoTeamsState onCreateTeam={onCreateTeam} />;
  if (!activeTeam) return null;
  const visible = activeTeam.channels.filter((channel) => !channel.hidden);
  const lastId = lastChannelByTeam[activeTeam.id];
  const target = visible.find((channel) => channel.id === lastId) || visible[0];

  if (!target) {
    return <NoChannelsState team={activeTeam} onCreateChannel={onCreateChannel} />;
  }
  return <ChannelRedirect target={target} navigate={navigate} />;
}

function ChannelRedirect({ target, navigate }) {
  useEffect(() => {
    navigate(`/app/channels/${target.id}`, { replace: true });
  }, [target.id, navigate]);
  return (
    <div className="page-center">
      <div className="route-loading glass" role="status"><Spinner size={18} /> Opening #{target.name}…</div>
    </div>
  );
}

function ChannelUnavailable() {
  const navigate = useNavigate();
  return (
    <div className="page-center">
      <section className="empty-hero glass">
        <span className="empty-hero-art" aria-hidden="true">
          <span className="orb orb-a" /><span className="orb orb-b" /><span className="orb orb-c" />
          <LogoMark size={54} variant="color" />
        </span>
        <p className="eyebrow">Channel unavailable</p>
        <h1>We cannot open that channel</h1>
        <p className="empty-hero-copy">It may have been deleted, or you may not have access to it anymore.</p>
        <div className="empty-hero-actions">
          <Button variant="primary" icon={Bell} onClick={() => navigate('/app/alerts')}>Back to Alerts</Button>
        </div>
      </section>
    </div>
  );
}

// ---------------------------------------------------------------------------
// Mobile teams and channels sheet
// ---------------------------------------------------------------------------

function MobileChannelsSheet({
  open, onClose, teams, activeTeam, activeChannelId, unread, onSelectTeam, onOpenChannel, onShowChannel,
  onCreateChannel, onCreateTeam, onFeedback, onAbout,
}) {
  const hidden = activeTeam ? activeTeam.channels.filter((channel) => channel.hidden) : [];
  const visible = activeTeam ? activeTeam.channels.filter((channel) => !channel.hidden) : [];

  return (
    <Modal open={open} onClose={onClose} title="Teams and channels" subtitle={activeTeam ? activeTeam.name : 'Choose a team'} size="md">
      <div className="sheet">
        {teams.length === 0 ? (
          <div className="sheet-empty">
            <p>Create a team to start using channels and workflows.</p>
            <Button variant="primary" icon={Plus} onClick={onCreateTeam}>Create a team</Button>
          </div>
        ) : (
          <>
            <div className="sheet-teams" role="tablist" aria-label="Teams">
              {teams.map((team) => (
                <button
                  key={team.id}
                  type="button"
                  role="tab"
                  aria-selected={team.id === activeTeam?.id}
                  className={cx('sheet-team-chip', team.id === activeTeam?.id && 'is-active')}
                  onClick={() => onSelectTeam(team.id)}
                >
                  <Users size={14} aria-hidden="true" /> {team.name}
                </button>
              ))}
            </div>

            {activeTeam && (
              <>
                <div className="sheet-section-head">
                  <h3>Channels</h3>
                  <Button variant="secondary" size="sm" icon={Plus} onClick={onCreateChannel}>New channel</Button>
                </div>
                {visible.length === 0 ? (
                  <p className="sheet-empty-text">No visible channels in {activeTeam.name} yet.</p>
                ) : (
                  <div className="sheet-list">
                    {visible.map((channel) => (
                      <button
                        key={channel.id}
                        type="button"
                        className={cx('sheet-channel', channel.id === activeChannelId && 'is-active')}
                        onClick={() => onOpenChannel(channel.id)}
                      >
                        <span className="sheet-channel-icon">
                          {channel.visibility === 'private' ? <Lock size={16} aria-hidden="true" /> : <Hash size={17} aria-hidden="true" />}
                        </span>
                        <span className="sheet-channel-name">{channel.name}</span>
                        {channel.muted && <BellOff size={14} className="sheet-muted" aria-label="Muted" />}
                        {unread[channel.id] > 0 && <span className="unread-badge">{unread[channel.id] > 99 ? '99+' : unread[channel.id]}</span>}
                      </button>
                    ))}
                  </div>
                )}

                {hidden.length > 0 && (
                  <div className="sheet-hidden">
                    <h3><EyeOff size={14} aria-hidden="true" /> Hidden channels</h3>
                    {hidden.map((channel) => (
                      <div key={channel.id} className="sheet-hidden-row">
                        <button type="button" className="sheet-hidden-name" onClick={() => onOpenChannel(channel.id)}>
                          {channel.visibility === 'private' ? <Lock size={14} aria-hidden="true" /> : <Hash size={15} aria-hidden="true" />}
                          <span>{channel.name}</span>
                        </button>
                        <Button variant="secondary" size="sm" icon={Eye} onClick={() => onShowChannel(channel.id)}>Show</Button>
                      </div>
                    ))}
                  </div>
                )}

                <div className="sheet-actions">
                  <Button variant="secondary" icon={Plus} onClick={onCreateTeam}>Create a team</Button>
                  <Button variant="primary" icon={Hash} onClick={onCreateChannel}>Create a channel</Button>
                </div>
              </>
            )}
          </>
        )}
        <MoreSection onFeedback={onFeedback} onAbout={onAbout} className="sheet-more" />
      </div>
    </Modal>
  );
}

// ---------------------------------------------------------------------------
// Workspace shell
// ---------------------------------------------------------------------------

export default function Workspace() {
  const { boot, teams, user, refreshBoot, signOut } = useApp();
  const { toast } = useToast();
  const navigate = useNavigate();
  const location = useLocation();
  const channelMatch = useMatch('/app/channels/:channelId');
  const activeChannelId = channelMatch?.params.channelId || '';

  const [activeTeamId, setActiveTeamId] = useState(() => {
    try { return localStorage.getItem('ft:team') || ''; } catch { return ''; }
  });
  const [lastChannelByTeam, setLastChannelByTeam] = useState(() => {
    try {
      const saved = JSON.parse(localStorage.getItem('ft:lastChannels') || '{}');
      return saved && typeof saved === 'object' ? saved : {};
    } catch { return {}; }
  });
  const [unread, setUnread] = useState({});
  const [teamMenuOpen, setTeamMenuOpen] = useState(false);
  const [teamMenuAnchor, setTeamMenuAnchor] = useState(null);
  const [hiddenOpen, setHiddenOpen] = useState(false);
  const [sheetOpen, setSheetOpen] = useState(false);
  const [createTeamOpen, setCreateTeamOpen] = useState(false);
  const [feedbackOpen, setFeedbackOpen] = useState(false);
  const [aboutOpen, setAboutOpen] = useState(false);
  const [railCollapsed, setRailCollapsed] = useState(() => {
    try { return localStorage.getItem('ft:railCollapsed') === '1'; } catch { return false; }
  });
  const [createTeamOrigin, setCreateTeamOrigin] = useState(null);
  const [createChannelOpen, setCreateChannelOpen] = useState(false);
  const [createChannelOrigin, setCreateChannelOrigin] = useState(null);
  const [signingOut, setSigningOut] = useState(false);

  const activeTeam = teams.find((team) => team.id === activeTeamId) || teams[0] || null;
  const allChannels = useMemo(() => teams.flatMap((team) => team.channels.map((channel) => ({ ...channel, teamRole: team.role }))), [teams]);
  const activeChannel = allChannels.find((channel) => channel.id === activeChannelId) || null;
  const activeChannelTeam = activeChannel ? teams.find((team) => team.id === activeChannel.teamId) : null;

  useEffect(() => {
    try { localStorage.setItem('ft:railCollapsed', railCollapsed ? '1' : '0'); } catch { /* storage is optional */ }
  }, [railCollapsed]);

  const openFeedbackFromMenu = () => { setSheetOpen(false); setFeedbackOpen(true); };
  const openAboutFromMenu = () => { setSheetOpen(false); setAboutOpen(true); };

  const channelIdRef = useRef(activeChannelId);
  const channelsRef = useRef(allChannels);
  const bootRef = useRef(boot);
  channelIdRef.current = activeChannelId;
  channelsRef.current = allChannels;
  bootRef.current = boot;

  // Keep the selected team valid.
  useEffect(() => {
    if (teams.length > 0 && !teams.some((team) => team.id === activeTeamId)) {
      setActiveTeamId(teams[0].id);
    }
  }, [teams, activeTeamId]);

  useEffect(() => {
    try {
      if (activeTeam?.id) localStorage.setItem('ft:team', activeTeam.id);
    } catch { /* ignore */ }
  }, [activeTeam?.id]);

  // Opening a channel makes its team the current team.
  useEffect(() => {
    if (activeChannel?.teamId && teams.some((team) => team.id === activeChannel.teamId)) {
      setActiveTeamId(activeChannel.teamId);
    }
  }, [activeChannel?.teamId, activeChannelId, teams]);

  // Remember the last channel per team.
  useEffect(() => {
    if (!activeChannel) return;
    setLastChannelByTeam((previous) => {
      if (previous[activeChannel.teamId] === activeChannel.id) return previous;
      const next = { ...previous, [activeChannel.teamId]: activeChannel.id };
      try { localStorage.setItem('ft:lastChannels', JSON.stringify(next)); } catch { /* ignore */ }
      return next;
    });
  }, [activeChannel?.id, activeChannel?.teamId]); // eslint-disable-line react-hooks/exhaustive-deps

  // Always land on the visible part of a new channel.
  useEffect(() => {
    setHiddenOpen(false);
  }, [activeTeam?.id]);

  // Live connection through Freebuff Sites realtime rooms (one private room per user).
  useEffect(() => {
    if (!user?.id) return undefined;
    let closed = false;
    let everOpened = false;

    const handlePayload = async (raw) => {
      let message = raw;
      if (!message || typeof message !== 'object' || !message.type) return;
      if (message.type === 'alert.created') {
        if (message.alert?.cardOmitted && message.alert?.id) {
          try {
            const full = await api(`/alerts/${message.alert.id}`);
            message = { ...message, alert: full.alert };
          } catch { /* keep the compact alert */ }
        }
        if (closed) return;
        emit('alert.created', message);
        if (message.channelId !== channelIdRef.current) {
          const channel = channelsRef.current.find((item) => item.id === message.channelId);
          if (channel && !channel.muted && !channel.hidden) {
            setUnread((previous) => ({ ...previous, [channel.id]: (previous[channel.id] || 0) + 1 }));
          }
        }
      } else if (message.type === 'workflow.changed') {
        emit('workflow.changed', message);
      } else if (message.type === 'workflow.run') {
        emit('workflow.changed', { ...message, action: 'ran' });
      } else if (message.type === 'channel.changed' || message.type === 'team.changed') {
        emit(message.type, message);
        refreshBoot({ silent: true }).catch(() => {});
      }
    };

    const connection = connectRealtime({
      room: `user:${user.id}`,
      onStatus(status) {
        if (status === 'connected') {
          const reconnected = everOpened;
          everOpened = true;
          emit('ws.open', { reconnected });
          emit('ws.status', 'open');
          if (reconnected) refreshBoot({ silent: true }).catch(() => {});
        } else {
          emit('ws.status', 'closed');
        }
      },
      onMessage(message) {
        if (closed || !message?.type) return;
        if (message.type === 'ready') return;
        if (message.type === 'broadcast') handlePayload(message.data);
        else handlePayload(message);
      },
    });

    const offLogout = on('auth.logout', () => {
      closed = true;
      connection.close();
    });
    return () => {
      closed = true;
      offLogout();
      connection.close();
    };
  }, [user?.id, refreshBoot]);

  const clearUnread = useCallback((channelId) => {
    setUnread((previous) => {
      if (!previous[channelId]) return previous;
      const next = { ...previous };
      delete next[channelId];
      return next;
    });
  }, []);

  const openCreateTeam = useCallback((event) => {
    setCreateTeamOrigin(event && Number.isFinite(event.clientX) ? { x: event.clientX, y: event.clientY } : null);
    setTeamMenuOpen(false);
    setSheetOpen(false);
    setCreateTeamOpen(true);
  }, []);

  const openCreateChannel = useCallback((event) => {
    setCreateChannelOrigin(event && Number.isFinite(event.clientX) ? { x: event.clientX, y: event.clientY } : null);
    setSheetOpen(false);
    setCreateChannelOpen(true);
  }, []);

  const handleTeamCreated = (team) => {
    setActiveTeamId(team.id);
    try { localStorage.setItem('ft:team', team.id); } catch { /* ignore */ }
  };

  const handleChannelCreated = (channel) => {
    setLastChannelByTeam((previous) => {
      const next = { ...previous, [channel.teamId]: channel.id };
      try { localStorage.setItem('ft:lastChannels', JSON.stringify(next)); } catch { /* ignore */ }
      return next;
    });
    setActiveTeamId(channel.teamId);
    navigate(`/app/channels/${channel.id}`);
  };

  const switchTeam = (teamId) => {
    setActiveTeamId(teamId);
    setTeamMenuOpen(false);
    if (channelMatch) navigate('/app/alerts');
  };

  const showChannel = async (channelId) => {
    try {
      await api(`/channels/${channelId}/prefs`, { method: 'POST', body: { hidden: false } });
      await refreshBoot({ silent: true });
      toast('Channel shown again.', 'success');
      setSheetOpen(false);
    } catch (failure) {
      toast(errorText(failure, 'Could not show the channel.'), 'error');
    }
  };

  const handleSignOut = async () => {
    if (signingOut) return;
    setSigningOut(true);
    await signOut();
    navigate('/login', { replace: true });
  };

  const visibleChannels = activeTeam ? activeTeam.channels.filter((channel) => !channel.hidden) : [];
  const hiddenChannels = activeTeam ? activeTeam.channels.filter((channel) => channel.hidden) : [];
  const lastForTeam = activeTeam ? visibleChannels.find((channel) => channel.id === lastChannelByTeam[activeTeam.id]) || visibleChannels[0] : null;
  const alertsTarget = lastForTeam ? `/app/channels/${lastForTeam.id}` : '/app/alerts';
  const onAlerts = location.pathname === '/app/alerts' || Boolean(channelMatch);
  const onWorkflows = location.pathname.startsWith('/app/workflows');
  const onSettings = location.pathname.startsWith('/app/settings');

  const railItems = [
    {
      key: 'alerts',
      label: 'Alerts',
      icon: Bell,
      active: onAlerts,
      onClick: () => navigate(alertsTarget),
    },
    {
      key: 'workflows',
      label: 'Workflows',
      icon: WorkflowIcon,
      active: onWorkflows,
      onClick: () => navigate('/app/workflows'),
    },
    {
      key: 'settings',
      label: 'Settings',
      icon: Settings,
      active: onSettings,
      onClick: () => navigate('/app/settings'),
    },
  ];

  const mobileItems = [
    { key: 'alerts', label: 'Alerts', icon: Bell, active: onAlerts, onClick: () => navigate(alertsTarget) },
    { key: 'workflows', label: 'Workflows', icon: WorkflowIcon, active: onWorkflows, onClick: () => navigate('/app/workflows') },
    { key: 'settings', label: 'Settings', icon: Settings, active: onSettings, onClick: () => navigate('/app/settings') },
  ];

  return (
    <div className="app-shell">
      <AmbientBlobs className="app-aurora" />
      <aside className={cx('rail glass', railCollapsed && 'is-collapsed')} aria-label="Sidebar">
        <div className="rail-brand">
          <Logo compact={railCollapsed} to="/app/alerts" size={30} />
          <button
            type="button"
            className="rail-collapse-btn"
            onClick={() => setRailCollapsed((value) => !value)}
            aria-label={railCollapsed ? 'Expand side menu' : 'Collapse side menu'}
            aria-pressed={railCollapsed}
            title={railCollapsed ? 'Expand side menu' : 'Collapse side menu'}
          >
            {railCollapsed ? <ChevronRight size={16} aria-hidden="true" /> : <ChevronLeft size={16} aria-hidden="true" />}
          </button>
        </div>

        <div className="rail-team">
          {activeTeam ? (
            <button
              type="button"
              className="team-switch-btn"
              onClick={(event) => { setTeamMenuAnchor(event.currentTarget); setTeamMenuOpen((value) => !value); }}
              aria-haspopup="menu"
              aria-expanded={teamMenuOpen}
              aria-label={`Current team: ${activeTeam.name}. Switch team.`}
              title={`Current team: ${activeTeam.name}. Switch team.`}
            >
              <Avatar name={activeTeam.name} size="sm" />
              <span className="team-switch-text">
                <strong>{activeTeam.name}</strong>
                <small>{activeTeam.role} · {plural(activeTeam.memberCount || 1, 'member')}</small>
              </span>
              <ChevronDown size={16} aria-hidden="true" />
            </button>
          ) : (
            <button type="button" className="team-switch-btn" onClick={openCreateTeam} title="Create a team" aria-label="Create a team">
              <span className="team-switch-plus"><Plus size={17} aria-hidden="true" /></span>
              <span className="team-switch-text"><strong>Create a team</strong><small>Start here</small></span>
            </button>
          )}
          <PopMenu open={teamMenuOpen} anchorEl={teamMenuAnchor} onClose={() => setTeamMenuOpen(false)} width={252} label="Switch team">
            {({ close }) => (
              <>
                <div className="menu-title">Your teams</div>
                {teams.map((team) => (
                  <button
                    key={team.id}
                    type="button"
                    role="menuitem"
                    className={cx('menu-item team-option', team.id === activeTeam?.id && 'is-current')}
                    onClick={() => { close(); switchTeam(team.id); }}
                  >
                    <Avatar name={team.name} size="xs" />
                    <span className="menu-item-label"><strong>{team.name}</strong><small>{team.role}</small></span>
                    {team.id === activeTeam?.id && <Check size={15} aria-hidden="true" />}
                  </button>
                ))}
                <div className="menu-sep" role="separator" />
                <button type="button" role="menuitem" className="menu-item" onClick={(event) => { close(); openCreateTeam(event); }}>
                  <Plus size={16} aria-hidden="true" /><span className="menu-item-label">Create a team</span>
                </button>
              </>
            )}
          </PopMenu>
        </div>

        <GlideNav items={railItems} orientation="vertical" className="rail-nav" label="Main navigation" />

        <div className="rail-channels">
          {activeTeam ? (
            <>
              <div className="rail-section-head">
                <span>Channels</span>
                <IconButton label={`Create a channel in ${activeTeam.name}`} size="sm" onClick={openCreateChannel}>
                  <Plus size={16} />
                </IconButton>
              </div>
              <div className="channel-list" role="list" aria-label={`Channels in ${activeTeam.name}`}>
                {visibleChannels.length === 0 && (
                  <p className="rail-empty">No channels yet. Use + to make one.</p>
                )}
                {visibleChannels.map((channel) => {
                  const count = unread[channel.id] || 0;
                  return (
                    <button
                      key={channel.id}
                      type="button"
                      role="listitem"
                      className={cx('channel-item', channel.id === activeChannelId && 'is-active')}
                      onClick={() => navigate(`/app/channels/${channel.id}`)}
                      title={channel.name}
                      aria-label={channel.name}
                    >
                      <span className="channel-item-icon">
                        {channel.visibility === 'private' ? <Lock size={15} aria-hidden="true" /> : <Hash size={16} aria-hidden="true" />}
                      </span>
                      <span className="channel-item-name">{channel.name}</span>
                      {channel.muted && <BellOff size={13} className="channel-item-muted" aria-label="Muted" />}
                      {count > 0 && <span className="unread-badge" aria-label={`${count} unread`}>{count > 99 ? '99+' : count}</span>}
                    </button>
                  );
                })}
              </div>

              {hiddenChannels.length > 0 && (
                <div className="rail-hidden">
                  <button
                    type="button"
                    className="rail-hidden-toggle"
                    onClick={() => setHiddenOpen((value) => !value)}
                    aria-expanded={hiddenOpen}
                  >
                    <EyeOff size={14} aria-hidden="true" />
                    <span>Hidden channels</span>
                    <span className="rail-hidden-count">{hiddenChannels.length}</span>
                    <ChevronRight size={14} className={cx('rail-hidden-chevron', hiddenOpen && 'is-open')} aria-hidden="true" />
                  </button>
                  {hiddenOpen && (
                    <div className="rail-hidden-list">
                      {hiddenChannels.map((channel) => (
                        <div key={channel.id} className="rail-hidden-row">
                          <button type="button" className="rail-hidden-name" onClick={() => navigate(`/app/channels/${channel.id}`)}>
                            {channel.visibility === 'private' ? <Lock size={13} aria-hidden="true" /> : <Hash size={14} aria-hidden="true" />}
                            <span>{channel.name}</span>
                          </button>
                          <button type="button" className="rail-show-btn" onClick={() => showChannel(channel.id)} title={`Show ${channel.name} in the sidebar`}>
                            <Eye size={14} aria-hidden="true" /> Show
                          </button>
                        </div>
                      ))}
                    </div>
                  )}
                </div>
              )}
            </>
          ) : (
            <div className="rail-empty-block">
              <Hash size={18} aria-hidden="true" />
              <p>Channels appear here after you create or join a team.</p>
            </div>
          )}
        </div>

        <div className="rail-bottom">
          <div className="rail-user">
            <Avatar name={user?.name || ''} size="sm" />
            <span className="rail-user-text">
              <strong>{user?.name}</strong>
              <small>{user?.email}</small>
            </span>
          </div>
          <div className="rail-user-actions">
            <ThemeToggle />
            <IconButton label="Sign out" onClick={handleSignOut} loading={signingOut}>
              <LogOut size={18} />
            </IconButton>
          </div>
        </div>

        <MoreSection
          onFeedback={() => setFeedbackOpen(true)}
          onAbout={() => setAboutOpen(true)}
          className="rail-more"
        />
      </aside>

      <header className="mobile-top glass">
        <Logo compact to="/app/alerts" size={30} />
        <button type="button" className="mobile-team-btn" onClick={() => setSheetOpen(true)} aria-label="Open teams and channels">
          <Menu size={17} aria-hidden="true" />
          <span>{activeTeam?.name || 'Menu'}</span>
          <ChevronDown size={15} aria-hidden="true" />
        </button>
        <ThemeToggle />
      </header>

      <main className="main-area">
        <div className="route-stage" key={location.pathname}>
        <Routes>
          <Route index element={<Navigate to="/app/alerts" replace />} />
          <Route
            path="alerts"
            element={(
              <AlertsHome
                teams={teams}
                activeTeam={activeTeam}
                lastChannelByTeam={lastChannelByTeam}
                onCreateTeam={openCreateTeam}
                onCreateChannel={openCreateChannel}
              />
            )}
          />
          <Route
            path="channels/:channelId"
            element={activeChannel ? (
              <ChannelPage
                key={activeChannel.id}
                channel={activeChannel}
                team={activeChannelTeam}
                refreshBoot={refreshBoot}
                clearUnread={clearUnread}
                onOpenCreateChannel={openCreateChannel}
              />
            ) : (
              <ChannelUnavailable />
            )}
          />
          <Route
            path="workflows"
            element={(
              <WorkflowsPage
                teams={teams}
                activeTeam={activeTeam}
                refreshBoot={refreshBoot}
                onCreateTeam={openCreateTeam}
              />
            )}
          />
          <Route
            path="settings"
            element={(
              <SettingsPage
                teams={teams}
                activeTeam={activeTeam}
                setActiveTeamId={setActiveTeamId}
                refreshBoot={refreshBoot}
                onCreateTeam={openCreateTeam}
              />
            )}
          />
          <Route
            path="settings/admin"
            element={user?.role === 'admin' ? <AdminPage /> : <Navigate to="/app/settings" replace />}
          />
          <Route path="*" element={<Navigate to="/app/alerts" replace />} />
        </Routes>
        </div>
      </main>

      <GlideNav items={mobileItems} orientation="horizontal" className="mobile-tabs glass" label="Mobile navigation" />

      <MobileChannelsSheet
        open={sheetOpen}
        onClose={() => setSheetOpen(false)}
        teams={teams}
        activeTeam={activeTeam}
        activeChannelId={activeChannelId}
        unread={unread}
        onSelectTeam={(teamId) => { setActiveTeamId(teamId); }}
        onOpenChannel={(channelId) => { setSheetOpen(false); navigate(`/app/channels/${channelId}`); }}
        onShowChannel={showChannel}
        onCreateChannel={openCreateChannel}
        onCreateTeam={openCreateTeam}
        onFeedback={openFeedbackFromMenu}
        onAbout={openAboutFromMenu}
      />

      <FeedbackSheet open={feedbackOpen} onClose={() => setFeedbackOpen(false)} defaultEmail={user?.email || ''} />
      <AboutSheet open={aboutOpen} onClose={() => setAboutOpen(false)} />
      <AdminTwoFactorPrompt />

      <CreateTeamDialog
        open={createTeamOpen}
        onClose={() => setCreateTeamOpen(false)}
        onCreated={handleTeamCreated}
        origin={createTeamOrigin}
      />
      <CreateChannelDialog
        open={createChannelOpen}
        onClose={() => setCreateChannelOpen(false)}
        onCreated={handleChannelCreated}
        initialTeamId={activeTeam?.id || ''}
        origin={createChannelOrigin}
      />
    </div>
  );
}
