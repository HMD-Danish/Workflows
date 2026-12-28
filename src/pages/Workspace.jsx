import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { Navigate, Route, Routes, useLocation, useMatch, useNavigate, useNavigationType } from 'react-router-dom';
import { api } from '../lib/api.js';
import { connectRealtime } from '../../freebuff-realtime/browser.js';
import { on, emit } from '../lib/bus.js';
import { useApp } from '../lib/auth.jsx';
import { useTheme, useToast } from '../lib/context.jsx';
import { cx, errorText, plural, pointerOrigin, prefersReducedMotion } from '../lib/utils.js';
import {
  AmbientBlobs, Avatar, Button, IconButton, LogoMark, Modal, PopMenu, Spinner, ThemeToggle,
} from '../components/ui.jsx';
import { Icon } from '../components/Icon.jsx';
import { Logo } from '../components/Logo.jsx';
import { CreateChannelDialog, CreateTeamDialog } from '../components/ChannelDialogs.jsx';
import AboutSheet from '../components/AboutSheet.jsx';
import Onboarding from '../components/Onboarding.jsx';
import Switch from '../components/ui/Switch.jsx';
import FeedbackSheet from '../components/FeedbackSheet.jsx';
import ProfileMenu from '../components/ProfileMenu.jsx';
import MaintenanceScreen from '../components/MaintenanceScreen.jsx';
import { WhatsNewPopup, WhatsNewSheet, markReleaseSeen, readSeenReleases } from '../components/WhatsNew.jsx';
import TeamsSidebar from '../components/TeamsSidebar.jsx';
import ChannelPage from './ChannelPage.jsx';
import WorkflowsPage from './WorkflowsPage.jsx';
import SettingsPage from './SettingsPage.jsx';
import SecuritySettingsPage from './SecuritySettingsPage.jsx';
import PrivacyPage from './PrivacyPage.jsx';
import AdminPage from './AdminPage.jsx';
import HomePage from './HomePage.jsx';
import AlertIsland from '../components/AlertIsland.jsx';
import { clearUnsaved, hasUnsavedChanges } from '../lib/unsaved.js';


// Admins must set up 2FA before they can use admin pages.
function AdminTwoFactorPrompt() {
  const { user } = useApp();
  const navigate = useNavigate();
  const location = useLocation();
  const visible = user?.role === 'admin' && !user.twoFactorEnabled && !location.pathname.startsWith('/app/settings/security');
  if (!visible) return null;
  const setup = () => navigate('/app/settings/security?required=1');
  return (
    <Modal
      open
      onClose={() => {}}
      title="Two-factor authentication is required for admins"
      subtitle="Set up an authenticator app to open the Admin area."
      size="sm"
      footer={<Button variant="primary" onClick={setup}>Set up 2FA in Security</Button>}
    >
      <p className="admin-2fa-prompt-text">Add a 6-digit code from an authenticator app when you sign in. Admin routes stay locked until two-factor authentication is on.</p>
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
            {item.icon && <Icon name={item.icon} size="md" />}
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
          <Button variant="primary" size="lg" icon='Plus' onClick={onCreateTeam}>Create a team</Button>
        </div>
        <p className="empty-hero-note">
          <Icon name="UserPlus" size={14} /> Got an invite link? Open it in this browser to join someone else&apos;s team.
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
          <Button variant="primary" size="lg" icon='Plus' onClick={onCreateChannel}>Create a channel</Button>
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
          <Button variant="primary" icon="Bell" onClick={() => navigate('/app/alerts')}>Back to Alerts</Button>
        </div>
      </section>
    </div>
  );
}

// Pinned side menu controls use the shared SquishSwitch. Collapsed rows are icon buttons with tooltips.
function SideSwitch({ icon, label, kind, checked, onToggle, collapsed }) {
  const stateText = `${label}: ${checked ? 'On' : 'Off'}`;
  if (collapsed) {
    return (
      <button
        type="button"
        className={cx('side-switch-icon-btn', checked && 'is-on')}
        aria-label={stateText}
        aria-pressed={checked}
        title={stateText}
        onClick={onToggle}
      >
        <span className="side-switch-icon" aria-hidden="true"><Icon name={icon} size={17} /></span>
      </button>
    );
  }
  return (
    <div className={cx('side-switch-row', checked && 'is-on')}>
      <span className="side-switch-icon" aria-hidden="true"><Icon name={icon} size={17} /></span>
      <span className="side-switch-label">{label}</span>
      <Switch
        checked={checked}
        onChange={onToggle}
        ariaLabel={stateText}
        tone={kind === 'notifications' ? 'success' : 'accent'}
      />
    </div>
  );
}

// ---------------------------------------------------------------------------
// Workspace shell
// ---------------------------------------------------------------------------

export default function Workspace() {
  const { boot, teams, user, refreshBoot, signOut } = useApp();
  const { toast } = useToast();
  const { mode: themeMode, pref: themePref, setPref: setThemePref } = useTheme();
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
  const [hiddenOpen, setHiddenOpen] = useState(false);
  const [createTeamOpen, setCreateTeamOpen] = useState(false);
  const [feedbackOpen, setFeedbackOpen] = useState(false);
  const [aboutOpen, setAboutOpen] = useState(false);
  const [railCollapsed, setRailCollapsed] = useState(() => {
    try { return localStorage.getItem('ft:railCollapsed') === '1'; } catch { return false; }
  });
  const [createTeamOrigin, setCreateTeamOrigin] = useState(null);
  const [createChannelOpen, setCreateChannelOpen] = useState(false);
  const [createChannelOrigin, setCreateChannelOrigin] = useState(null);
  const [createChannelTeamId, setCreateChannelTeamId] = useState('');
  const [signingOut, setSigningOut] = useState(false);
  const [maintenanceLive, setMaintenanceLive] = useState(() => boot?.maintenance || null);
  const [turnOffBusy, setTurnOffBusy] = useState(false);
  const [whatsNewOpen, setWhatsNewOpen] = useState(false);
  const [whatsNewReleases, setWhatsNewReleases] = useState([]);
  const [unseenRelease, setUnseenRelease] = useState(null);
  const [hasUnseenNews, setHasUnseenNews] = useState(false);
  const [discardOpen, setDiscardOpen] = useState(false);
  const [notifEnabled, setNotifEnabled] = useState(() => {
    if (user?.preferences?.notifications !== undefined) return Boolean(user.preferences.notifications);
    try { return localStorage.getItem('ft:notifications') !== '0'; } catch { return true; }
  });
  const [permExplainOpen, setPermExplainOpen] = useState(false);
  const [onboardingOpen, setOnboardingOpen] = useState(false);
  const [onboardingMode, setOnboardingMode] = useState('create');
  const navStackRef = useRef([`${location.pathname}${location.search}`]);

  useEffect(() => {
    if (user?.preferences?.notifications !== undefined) setNotifEnabled(Boolean(user.preferences.notifications));
  }, [user?.id, user?.preferences?.notifications]);

  const savePreference = async (body) => api('/me/preferences', { method: 'PATCH', body });

  const toggleNotifications = async () => {
    const next = !notifEnabled;
    setNotifEnabled(next);
    try { localStorage.setItem('ft:notifications', next ? '1' : '0'); } catch { /* storage is optional */ }
    if (next) {
      const supported = typeof window !== 'undefined' && 'Notification' in window;
      if (!supported) {
        toast('This browser cannot show desktop notifications. In-app alerts still work.', 'info');
      } else if (Notification.permission === 'default') {
        setPermExplainOpen(true);
      } else if (Notification.permission === 'denied') {
        toast('Desktop notifications are blocked in this browser. Allow them in the browser site settings. In-app alerts still work.', 'error');
      }
    }
    try {
      await savePreference({ notifications: next });
    } catch (failure) {
      setNotifEnabled(!next);
      toast(errorText(failure, 'Could not save the notification setting.'), 'error');
    }
  };

  const enableDesktopNotifications = async () => {
    setPermExplainOpen(false);
    try {
      const result = await Notification.requestPermission();
      if (result === 'denied') {
        toast('Desktop notifications are blocked in this browser. Allow them in the browser site settings. In-app alerts still work.', 'error');
      } else if (result === 'granted') {
        toast('Desktop notifications are on.', 'success');
      }
    } catch {
      toast('Could not ask for desktop notification permission. In-app alerts still work.', 'info');
    }
  };

  const toggleDarkMode = async () => {
    const next = themeMode === 'dark' ? 'light' : 'dark';
    const previous = themePref;
    setThemePref(next);
    try {
      await savePreference({ theme: next });
    } catch (failure) {
      setThemePref(previous);
      toast(errorText(failure, 'Could not save the theme.'), 'error');
    }
  };

  const muteChannelFromIsland = async (channelId) => {
    const channel = allChannels.find((item) => item.id === channelId);
    try {
      await api(`/channels/${channelId}/prefs`, { method: 'POST', body: { notificationLevel: 'mute' } });
      await refreshBoot({ silent: true });
      toast(`#${channel?.name || 'Channel'} muted.`, 'success');
    } catch (failure) {
      toast(errorText(failure, 'Could not mute this channel.'), 'error');
    }
  };

  // New accounts get the setup guide once. Existing accounts, admins and maintenance mode never do.
  const needsOnboarding = Boolean(
    user && user.role !== 'admin' && user.preferences?.onboarded === false && !maintenanceLive?.enabled,
  );
  const showOnboarding = onboardingOpen || needsOnboarding;

  const activeTeam = teams.find((team) => team.id === activeTeamId) || teams[0] || null;
  const allChannels = useMemo(() => teams.flatMap((team) => team.channels.map((channel) => ({ ...channel, teamRole: team.role }))), [teams]);
  const activeChannel = allChannels.find((channel) => channel.id === activeChannelId) || null;
  const activeChannelTeam = activeChannel ? teams.find((team) => team.id === activeChannel.teamId) : null;

  useEffect(() => {
    try { localStorage.setItem('ft:railCollapsed', railCollapsed ? '1' : '0'); } catch { /* storage is optional */ }
  }, [railCollapsed]);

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
      } else if (message.type === 'alert.reactions' || message.type === 'alert.reply') {
        emit(message.type, message);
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

  // Maintenance state is read fresh from the server, so on/off applies at once.
  // Admins see a banner; normal users get the full-page maintenance screen as soon as it turns on.
  useEffect(() => {
    if (!user?.id) return undefined;
    let cancelled = false;
    const loadMaintenance = async () => {
      try {
        const data = await api('/maintenance/status');
        if (!cancelled) setMaintenanceLive(data);
      } catch { /* keep the last known state */ }
    };
    loadMaintenance();
    const timer = setInterval(loadMaintenance, 15000);
    return () => { cancelled = true; clearInterval(timer); };
  }, [user?.id]);

  // Release notes are cached and paginated. The browser remembers seen releases,
  // so opening FlowTeams never writes to the database.
  useEffect(() => {
    if (!user?.id) return undefined;
    let cancelled = false;
    const loadReleases = async () => {
      try {
        const data = await api('/releases?limit=5');
        if (cancelled) return;
        const list = data?.releases || [];
        setWhatsNewReleases(list);
        const seen = readSeenReleases(user.id);
        const unseen = list.find((release) => !seen.includes(release.id));
        setUnseenRelease(unseen || null);
        setHasUnseenNews(Boolean(unseen));
      } catch { /* release notes are optional */ }
    };
    loadReleases();
    return () => { cancelled = true; };
  }, [user?.id]);

  const markNewsSeen = useCallback((releaseId) => {
    if (!user?.id) return;
    if (releaseId) markReleaseSeen(user.id, releaseId);
    // The sheet shows the newest releases, so opening it marks them all seen.
    for (const release of whatsNewReleases) markReleaseSeen(user.id, release.id);
    setHasUnseenNews(false);
  }, [user?.id, whatsNewReleases]);

  // In-app navigation history for the Back button. The stack never points outside /app.
  // Query-only changes on the same screen replace the current entry instead of adding one.
  useEffect(() => {
    const full = `${location.pathname}${location.search}`;
    const stack = navStackRef.current;
    const top = stack[stack.length - 1] || '';
    if (top !== full) {
      if (stack.length > 0 && top.split('?')[0] === location.pathname) {
        stack[stack.length - 1] = full;
      } else {
        stack.push(full);
        if (stack.length > 60) stack.shift();
      }
    }
  }, [location.pathname, location.search]);

  const performBack = useCallback(() => {
    const stack = navStackRef.current;
    if (stack.length > 1) {
      stack.pop();
      const target = stack[stack.length - 1];
      navigate(target || '/app/home');
    } else {
      navStackRef.current = ['/app/home'];
      navigate('/app/home');
    }
  }, [navigate]);

  const goBack = useCallback(() => {
    if (hasUnsavedChanges()) {
      setDiscardOpen(true);
      return;
    }
    performBack();
  }, [performBack]);

  useEffect(() => {
    const onKey = (event) => {
      if (event.altKey && event.key === 'ArrowLeft') {
        event.preventDefault();
        goBack();
      }
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [goBack]);

  const turnOffMaintenance = async () => {
    setTurnOffBusy(true);
    try {
      const data = await api('/admin/maintenance/toggle', { method: 'POST', body: { enabled: false } });
      setMaintenanceLive((previous) => ({ ...(previous || {}), enabled: false }));
      toast('Maintenance mode is OFF. Users can use FlowTeams again.', 'success');
      try { await refreshBoot({ silent: true }); } catch { /* keep the current view */ }
      return data;
    } catch (failure) {
      toast(errorText(failure, 'Could not turn off maintenance mode.'), 'error');
    } finally { setTurnOffBusy(false); }
    return null;
  };

  const clearUnread = useCallback((channelId) => {
    setUnread((previous) => {
      if (!previous[channelId]) return previous;
      const next = { ...previous };
      delete next[channelId];
      return next;
    });
  }, []);

  const openCreateTeam = useCallback((event) => {
    setCreateTeamOrigin(event && event.clientX != null && Number.isFinite(event.clientX) ? { x: event.clientX, y: event.clientY } : null);
    setCreateTeamOpen(true);
  }, []);

  const openCreateChannel = useCallback((event) => {
    setCreateChannelOrigin(event && Number.isFinite(event.clientX) ? { x: event.clientX, y: event.clientY } : null);
    setCreateChannelTeamId(activeTeam?.id || '');
    setCreateChannelOpen(true);
  }, [activeTeam?.id]);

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
    if (channelMatch) navigate('/app/alerts');
  };

  const showChannel = async (channelId) => {
    try {
      await api(`/channels/${channelId}/prefs`, { method: 'POST', body: { hidden: false } });
      await refreshBoot({ silent: true });
      toast('Channel shown again.', 'success');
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
  const onHome = location.pathname === '/app/home';

  // Normal users who are in the app when maintenance turns ON get the full-page screen.
  if (maintenanceLive?.enabled && user?.role !== 'admin') {
    return <MaintenanceScreen state={maintenanceLive} onAvailable={() => refreshBoot()} />;
  }

  const railItems = [
    {
      key: 'settings',
      label: 'Settings',
      icon: 'Settings',
      active: onSettings,
      onClick: () => navigate('/app/settings'),
    },
  ];


  return (
    <div className="app-shell">
      <AmbientBlobs className="app-aurora" />
      {user?.role === 'admin' && maintenanceLive?.enabled && (
        <div className="maintenance-banner glass" role="status">
          <span className="maintenance-banner-icon" aria-hidden="true"><Icon name="Wrench" size="sm" /></span>
          <strong>Maintenance mode is ON, users see the maintenance page</strong>
          <Button variant="primary" size="sm" icon="Power" loading={turnOffBusy} onClick={turnOffMaintenance}>Turn off</Button>
        </div>
      )}
      <aside className={cx('rail glass', railCollapsed && 'is-collapsed')} aria-label="Sidebar">
        <div className="rail-brand">
          <Logo compact={railCollapsed} to="/app/home" size={30} />
          <button
            type="button"
            className="rail-collapse-btn"
            onClick={() => setRailCollapsed((value) => !value)}
            aria-label={railCollapsed ? 'Expand side menu' : 'Collapse side menu'}
            aria-pressed={railCollapsed}
            title={railCollapsed ? 'Expand side menu' : 'Collapse side menu'}
          >
            {railCollapsed ? <Icon name="ChevronRight" size={16} /> : <Icon name="ChevronLeft" size={16} />}
          </button>
        </div>

        <button
          type="button"
          className={cx('glide-item rail-home-item', onHome && 'is-active')}
          aria-current={onHome ? 'page' : undefined}
          onClick={() => navigate('/app/home')}
          title="Home"
        >
          <Icon name="Home" size="md" />
          <span className="glide-label">Home</span>
        </button>

        <div className="rail-channels">
          <TeamsSidebar
            teams={teams}
            activeTeam={activeTeam}
            activeChannelId={activeChannelId}
            unread={unread}
            refreshBoot={refreshBoot}
            onSwitchTeam={switchTeam}
            onCreateTeam={openCreateTeam}
            onCreateChannel={(teamId) => { setCreateChannelTeamId(teamId); setCreateChannelOpen(true); setCreateChannelOrigin(null); }}
         />
        </div>

        <div className="rail-pinned">
          <div className="rail-prefs" aria-label="Menu controls">
            <SideSwitch icon="Bell" label="Notifications" kind="notifications" checked={notifEnabled} onToggle={toggleNotifications} collapsed={railCollapsed} />
            <SideSwitch icon="Moon" label="Dark mode" kind="theme" checked={themeMode === 'dark'} onToggle={toggleDarkMode} collapsed={railCollapsed} />
          </div>
          <GlideNav items={railItems} orientation="vertical" className="rail-nav rail-nav-pinned" label="Main navigation" />
        </div>
      </aside>



      <main className="main-area">
        <header className="app-topbar">
          <div className="app-topbar-left">
            {!onHome && (
              <Button variant="secondary" size="sm" icon="ChevronLeft" className="app-back-btn" onClick={goBack}>Back</Button>
            )}
          </div>
          <div className="app-topbar-right">
            <Button
              variant="secondary"
              size="sm"
              icon="Sparkles"
              className={cx('app-news-btn', hasUnseenNews && 'has-unseen')}
              onClick={() => setWhatsNewOpen(true)}
              aria-label={hasUnseenNews ? "What's new, new release available" : "What's new"}
            >
              What&apos;s new
              {hasUnseenNews && <span className="app-news-dot" role="status" aria-label="New release" />}
            </Button>
          </div>
        </header>
        <div className="route-stage" key={location.pathname}>
        <Routes>
          <Route index element={<Navigate to="/app/home" replace />} />
          <Route
            path="home"
            element={(
              <HomePage
                user={user}
                onOpenWhatsNew={() => setWhatsNewOpen(true)}
                onCreateChannel={openCreateChannel}
                onRefreshTeams={() => refreshBoot({ silent: true }).catch(() => {})}
              />
            )}
         />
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
                onReplayGuide={() => { setOnboardingMode('replay'); setOnboardingOpen(true); }}
                onFeedback={() => setFeedbackOpen(true)}
                onAbout={() => setAboutOpen(true)}
                onSignOut={handleSignOut}
              />
            )}
         />
                    <Route path="settings/security" element={<SecuritySettingsPage />} />
          <Route path="settings/privacy" element={<PrivacyPage />} />
          <Route
            path="settings/admin/*"
            element={user?.role === 'admin' ? <AdminPage /> : <Navigate to="/app/settings" replace />}
          />
          <Route path="*" element={<Navigate to="/app/home" replace  />} />
        </Routes>
        </div>
      </main>


      <AlertIsland
        user={user}
        channels={allChannels}
        activeChannelId={activeChannelId}
        maintenanceEnabled={Boolean(maintenanceLive?.enabled)}
        notificationsEnabled={notifEnabled}
        onMuteChannel={muteChannelFromIsland}
     />
      <ProfileMenu
        user={user}
        onFeedback={() => setFeedbackOpen(true)}
        onAbout={() => setAboutOpen(true)}
        onSignOut={handleSignOut}
        signingOut={signingOut}
        onWhatsNew={() => setWhatsNewOpen(true)}
        hasUnseenNews={hasUnseenNews}
     />
      <FeedbackSheet open={feedbackOpen} onClose={() => setFeedbackOpen(false)} defaultEmail={user?.email || ''} />
      <AboutSheet open={aboutOpen} onClose={() => setAboutOpen(false)} user={user} onFeedback={() => { setAboutOpen(false); setFeedbackOpen(true); }} />
      {showOnboarding && (
        <Onboarding
          user={user}
          mode={onboardingOpen && onboardingMode === 'replay' || !needsOnboarding ? 'replay' : 'create'}
          notificationsChecked={notifEnabled}
          onNotificationsChange={() => toggleNotifications()}
          onReplayNavigate={(to) => navigate(to)}
          onDone={() => { refreshBoot({ silent: true }).catch(() => {}); }}
          onClose={() => { setOnboardingOpen(false); setOnboardingMode('create'); }}
          onGoHome={() => navigate('/app/home')}
        />
      )}
      <WhatsNewSheet
        open={whatsNewOpen}
        onClose={() => setWhatsNewOpen(false)}
        onMarkSeen={markNewsSeen}
        latestReleaseId={whatsNewReleases?.[0]?.id || ''}
     />
      {unseenRelease && !maintenanceLive?.enabled && (
        <WhatsNewPopup
          release={unseenRelease}
          userId={user.id}
          onDismiss={() => {
            markNewsSeen(unseenRelease.id);
            setUnseenRelease(null);
          }}
        />
      )}
      <Modal
        open={discardOpen}
        onClose={() => setDiscardOpen(false)}
        title="Discard changes?"
        subtitle="Your unsaved changes will be lost."
        size="sm"
        footer={(
          <>
            <Button variant="secondary" onClick={() => setDiscardOpen(false)}>Keep editing</Button>
            <Button variant="danger" icon="Trash2" onClick={() => { clearUnsaved(); setDiscardOpen(false); performBack(); }}>Discard changes</Button>
          </>
        )}
      >
        <p className="home-empty">You have unsaved changes on this page. Go back and lose them?</p>
      </Modal>
      <Modal
        open={permExplainOpen}
        onClose={() => setPermExplainOpen(false)}
        title="Show desktop notifications?"
        subtitle="For new alerts while this tab is hidden."
        size="sm"
        footer={(
          <>
            <Button variant="secondary" onClick={() => setPermExplainOpen(false)}>Not now</Button>
            <Button variant="primary" icon="Bell" onClick={enableDesktopNotifications}>Enable notifications</Button>
          </>
        )}
      >
        <p className="home-empty">
          When this tab is hidden and a new alert arrives, FlowTeams can show a system notification with the workflow name and the first lines of the alert. Your browser asks for permission next. You can turn this off any time. In-app alerts still appear at the top of the screen.
        </p>
      </Modal>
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
        initialTeamId={createChannelTeamId || activeTeam?.id || ''}
        origin={createChannelOrigin}
     />
    </div>
  );
}
