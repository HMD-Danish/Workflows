import React, { useCallback, useEffect, useRef, useState } from 'react';
import { useNavigate } from 'react-router-dom';
import { api } from '../lib/api.js';
import { useApp } from '../lib/auth.jsx';
import { useTheme, useToast } from '../lib/context.jsx';
import { cx, errorText, formatDateTime, plural } from '../lib/utils.js';
import { useUnsavedChanges } from '../lib/unsaved.js';
import { useDropletTabs } from '../lib/motion.js';
import {
  Avatar, Button, ConfirmDialog, CopyButton, IconButton, LogoMark, Spinner,
} from '../components/ui.jsx';
import { Icon } from '../components/Icon.jsx';
import PasswordStrength from '../components/PasswordStrength.jsx';
import ProfileCard from '../components/ProfileCard.jsx';
import Switch from '../components/ui/Switch.jsx';
import { localPasswordProblem } from '../../shared/password-policy.js';

function NoTeamsSettings({ onCreateTeam, user }) {
  const navigate = useNavigate();
  return (
    <div className="page-center">
      <section className="empty-hero glass">
        <span className="empty-hero-art" aria-hidden="true">
          <span className="orb orb-a" /><span className="orb orb-b" /><span className="orb orb-c" />
          <LogoMark size={54} variant="color" />
        </span>
        <p className="eyebrow">Settings</p>
        <h1>Create a team to open settings</h1>
        <p className="empty-hero-copy">Team settings hold members, invite links, and the audit log. Your account settings are below once you have a team.</p>
        <div className="empty-hero-actions">
          <Button variant="primary" size="lg" icon='Plus' onClick={onCreateTeam}>Create a team</Button>
        </div>
      </section>
      {user?.role === 'admin' && (
        <section className="settings-card glass admin-entry" aria-labelledby="settings-admin-title">
          <div className="settings-card-head">
            <span className="settings-card-icon"><Icon name="ShieldCheck" size={19} /></span>
            <div>
              <h2 id="settings-admin-title">Admin</h2>
              <p>Manage users, workflows, feedback and security.</p>
            </div>
          </div>
          <button type="button" className="admin-entry-btn" onClick={() => navigate('/app/settings/admin')}>
            <span>Open Admin</span>
            <Icon name="ChevronRight" size={17} />
          </button>
        </section>
      )}
    </div>
  );
}

export default function SettingsPage({ teams, activeTeam, setActiveTeamId, refreshBoot, onCreateTeam, onReplayGuide, onFeedback, onAbout, onSignOut }) {
  const { user } = useApp();
  const { toast } = useToast();
  const { pref: themePref, mode: themeMode, setPref: setThemePref } = useTheme();
  const navigate = useNavigate();
  const [themeBusy, setThemeBusy] = useState(false);
  const teamTabsRef = useDropletTabs(activeTeam?.id || '');

  const [settings, setSettings] = useState(null);
  const [settingsLoading, setSettingsLoading] = useState(false);
  const [settingsError, setSettingsError] = useState('');
  const [reloadKey, setReloadKey] = useState(0);
  const [teamName, setTeamName] = useState('');
  const [teamSaving, setTeamSaving] = useState(false);
  const [teamError, setTeamError] = useState('');
  const [inviteBusy, setInviteBusy] = useState(false);

  const [accountName, setAccountName] = useState(user?.name || '');
  const [accountSaving, setAccountSaving] = useState(false);
  const [accountError, setAccountError] = useState('');
  const [currentPassword, setCurrentPassword] = useState('');
  const [newPassword, setNewPassword] = useState('');
  const [passwordSaving, setPasswordSaving] = useState(false);
  const [passwordError, setPasswordError] = useState('');

  const [roleBusyId, setRoleBusyId] = useState('');
  const [confirm, setConfirm] = useState(null); // { type:'remove'|'leave', member, origin }
  const [confirmBusy, setConfirmBusy] = useState(false);

  const [audits, setAudits] = useState([]);
  const [auditsHasMore, setAuditsHasMore] = useState(false);
  const [auditsLoading, setAuditsLoading] = useState(false);
  const [auditsError, setAuditsError] = useState('');
  const [auditsMoreBusy, setAuditsMoreBusy] = useState(false);

  const teamId = activeTeam?.id || '';
  const owner = Boolean(settings?.canManage);

  const settingsDirty = Boolean(
    (settings?.team?.name && teamName.trim() !== settings.team.name)
    || (user?.name && accountName.trim() !== user.name)
    || currentPassword || newPassword,
  );
  useUnsavedChanges(settingsDirty, 'settings');

  useEffect(() => {
    if (user?.name && !accountSaving) setAccountName(user.name);
  }, [user?.name]); // eslint-disable-line react-hooks/exhaustive-deps

  useEffect(() => {
    if (!teamId) {
      setSettings(null);
      setSettingsError('');
      setAudits([]);
      return undefined;
    }
    let active = true;
    setSettingsLoading(true);
    setSettingsError('');
    setSettings(null);
    api(`/teams/${encodeURIComponent(teamId)}/settings`)
      .then((data) => {
        if (!active) return;
        setSettings(data);
        setTeamName(data.team.name);
      })
      .catch((failure) => {
        if (!active) return;
        setSettingsError(errorText(failure, 'We could not load this team’s settings.'));
      })
      .finally(() => { if (active) setSettingsLoading(false); });
    return () => { active = false; };
  }, [teamId, reloadKey]);

  const loadAudits = useCallback(async ({ before = null, append = false } = {}) => {
    if (!teamId) return;
    if (append) setAuditsMoreBusy(true);
    else setAuditsLoading(true);
    setAuditsError('');
    try {
      const query = new URLSearchParams({ limit: '25' });
      if (before) query.set('before', String(before));
      const data = await api(`/teams/${encodeURIComponent(teamId)}/audits?${query.toString()}`);
      const incoming = data.audits || [];
      if (append) setAudits((items) => [...items, ...incoming]);
      else setAudits(incoming);
      setAuditsHasMore(Boolean(data.hasMore));
    } catch (failure) {
      setAuditsError(errorText(failure, 'Could not load the audit log.'));
    } finally {
      setAuditsLoading(false);
      setAuditsMoreBusy(false);
    }
  }, [teamId]);

  useEffect(() => {
    if (!teamId || !owner) {
      setAudits([]);
      setAuditsHasMore(false);
      setAuditsError('');
      setAuditsLoading(false);
      return;
    }
    loadAudits();
  }, [teamId, owner, reloadKey, loadAudits]);

  const reload = () => {
    setReloadKey((value) => value + 1);
    refreshBoot({ silent: true }).catch(() => {});
  };

  if (teams.length === 0) return <NoTeamsSettings onCreateTeam={onCreateTeam} user={user} />;

  const members = settings?.members || [];
  const owners = members.filter((member) => member.role === 'Owner');
  const isLastOwner = (member) => member.role === 'Owner' && owners.length <= 1;
  const invite = settings?.invite || null;

  const saveTeamName = async (event) => {
    event.preventDefault();
    if (!owner) return;
    const clean = teamName.trim();
    if (!clean) { setTeamError('Enter a team name.'); return; }
    if (teamSaving) return;
    setTeamSaving(true);
    setTeamError('');
    try {
      await api(`/teams/${teamId}`, { method: 'PATCH', body: { name: clean } });
      toast('Team name saved.', 'success');
      reload();
    } catch (failure) {
      setTeamError(errorText(failure, 'The team name could not be saved.'));
    } finally {
      setTeamSaving(false);
    }
  };

  const createInvite = async () => {
    if (inviteBusy) return;
    setInviteBusy(true);
    try {
      const data = await api(`/teams/${teamId}/invites`, { method: 'POST' });
      setSettings((current) => (current ? { ...current, invite: { url: data.url, expiresAt: data.expiresAt } } : current));
      toast('Invite link ready. It works for 7 days and replaces the old link.', 'success');
    } catch (failure) {
      toast(errorText(failure, 'Could not create an invite link.'), 'error');
    } finally {
      setInviteBusy(false);
    }
  };

  const changeRole = async (member, role) => {
    if (role === member.role || roleBusyId) return;
    setRoleBusyId(member.id);
    try {
      await api(`/teams/${teamId}/members/${member.id}`, { method: 'PATCH', body: { role } });
      toast(`${member.name} is now ${role === 'Owner' ? 'an Owner' : 'a Member'}.`, 'success');
      reload();
    } catch (failure) {
      toast(errorText(failure, 'Could not change that member’s role.'), 'error');
    } finally {
      setRoleBusyId('');
    }
  };

  const confirmRemove = async () => {
    if (!confirm || confirmBusy) return;
    setConfirmBusy(true);
    try {
      if (confirm.type === 'leave') {
        await api(`/teams/${teamId}/leave`, { method: 'POST' });
        toast(`You left ${activeTeam?.name || 'the team'}.`, 'success');
      } else {
        await api(`/teams/${teamId}/members/${confirm.member.id}`, { method: 'DELETE' });
        toast(`${confirm.member.name} was deleted from ${activeTeam?.name || 'the team'}.`, 'success');
      }
      setConfirm(null);
      reload();
    } catch (failure) {
      toast(errorText(failure, 'That action could not be completed.'), 'error');
    } finally {
      setConfirmBusy(false);
    }
  };

  const saveAccount = async (event) => {
    event.preventDefault();
    const clean = accountName.trim();
    if (!clean) { setAccountError('Enter your name.'); return; }
    if (accountSaving) return;
    setAccountSaving(true);
    setAccountError('');
    try {
      await api('/me', { method: 'PATCH', body: { name: clean } });
      await refreshBoot({ silent: true });
      toast('Your name was saved.', 'success');
    } catch (failure) {
      setAccountError(errorText(failure, 'Your name could not be saved.'));
    } finally {
      setAccountSaving(false);
    }
  };

  const savePassword = async (event) => {
    event.preventDefault();
    if (!currentPassword || !newPassword) { setPasswordError('Enter your current password and a new password.'); return; }
    const problem = localPasswordProblem(newPassword, { email: user?.email || '', name: user?.name || '' });
    if (problem) { setPasswordError(problem); return; }
    if (passwordSaving) return;
    setPasswordSaving(true);
    setPasswordError('');
    try {
      await api('/me/password', { method: 'POST', body: { currentPassword, newPassword } });
      setCurrentPassword('');
      setNewPassword('');
      toast('Password changed. Other sessions were signed out.', 'success');
    } catch (failure) {
      setPasswordError(errorText(failure, 'Your password could not be changed.'));
    } finally {
      setPasswordSaving(false);
    }
  };

  const toggleDarkTheme = async (next) => {
    if (themeBusy) return;
    const previous = themePref;
    const value = next ? 'dark' : 'light';
    setThemeBusy(true);
    setThemePref(value);
    try {
      await api('/me/preferences', { method: 'PATCH', body: { theme: value } });
    } catch (failure) {
      setThemePref(previous);
      toast(errorText(failure, 'Could not save the theme setting.'), 'error');
    } finally {
      setThemeBusy(false);
    }
  };

  const useSystemTheme = async () => {
    if (themeBusy) return;
    const previous = themePref;
    setThemeBusy(true);
    setThemePref('system');
    try {
      await api('/me/preferences', { method: 'PATCH', body: { theme: 'system' } });
      toast('Dark mode now follows your system setting.', 'success');
    } catch (failure) {
      setThemePref(previous);
      toast(errorText(failure, 'Could not save the theme setting.'), 'error');
    } finally {
      setThemeBusy(false);
    }
  };

  const myMembership = members.find((member) => member.id === user?.id);
  const canLeave = Boolean(myMembership && !(myMembership.role === 'Owner' && owners.length <= 1));

  return (
    <div className="page settings-page">
      <header className="page-head">
        <div>
          <p className="eyebrow">Workspace</p>
          <h1>Settings</h1>
          <p className="page-lede">Your account, team members, invite links, and audit history.</p>
        </div>
      </header>

      {teams.length > 1 && (
        <div ref={teamTabsRef} className="settings-team-chips droplet-tabs" role="tablist" aria-label="Choose a team to manage">
          {teams.map((team) => (
            <button
              key={team.id}
              type="button"
              role="tab"
              aria-selected={team.id === activeTeam?.id}
              className={cx('settings-team-chip', team.id === activeTeam?.id && 'is-active')}
              onClick={() => setActiveTeamId(team.id)}
            >
              <Avatar name={team.name} size="xs" />
              <span>{team.name}</span>
              <small>{team.role}</small>
            </button>
          ))}
        </div>
      )}

      {settingsError && (
        <div className="form-error settings-load-error" role="alert">
          <span>{settingsError}</span>
          <Button variant="secondary" size="sm" onClick={() => setReloadKey((value) => value + 1)}>Try again</Button>
        </div>
      )}

      <section className="settings-card glass settings-profile-section" aria-labelledby="settings-profile-title">
        <div className="settings-card-head">
          <span className="settings-card-icon"><Icon name="User" size={19} /></span>
          <div>
            <h2 id="settings-profile-title">Profile</h2>
            <p>Your profile card and account actions.</p>
          </div>
        </div>
        <ProfileCard
          user={user}
          actions={[
            { key: 'feedback', icon: 'MessageSquareHeart', label: 'Give feedback', onClick: onFeedback },
            { key: 'linkedin', icon: 'Linkedin', label: 'Connect on LinkedIn', href: 'https://www.linkedin.com/in/hakeem-mohammad-danish/', external: true },
            { key: 'about', icon: 'Info', label: 'About me', onClick: onAbout },
            { key: 'signout', icon: 'LogOut', label: 'Sign out', hold: true, danger: true, onHold: onSignOut },
          ]}
        />
      </section>

      <div className="settings-grid">
        {user?.role === 'admin' && (
          <section className="settings-card glass admin-entry" aria-labelledby="settings-admin-title">
            <div className="settings-card-head">
              <span className="settings-card-icon"><Icon name="ShieldCheck" size={19} /></span>
              <div>
                <h2 id="settings-admin-title">Admin</h2>
                <p>Manage users, workflows, feedback and security.</p>
              </div>
            </div>
            <button type="button" className="admin-entry-btn" onClick={() => navigate('/app/settings/admin')}>
              <span>Open Admin</span>
              <Icon name="ChevronRight" size={17} />
            </button>
          </section>
        )}
        <section className="settings-card glass settings-appearance" aria-labelledby="settings-appearance-title">
          <div className="settings-card-head">
            <span className="settings-card-icon"><Icon name={themeMode === 'dark' ? 'Moon' : 'Sun'} size={19} /></span>
            <div>
              <h2 id="settings-appearance-title">Appearance</h2>
              <p>
                {themePref === 'system'
                  ? `Following your system setting (${themeMode}).`
                  : `${themePref === 'dark' ? 'Dark' : 'Light'} mode, remembered for this account.`}
              </p>
            </div>
          </div>
          <div className="settings-inline-row settings-theme-row">
            <div className="side-switch-row">
              <span className="side-switch-icon" aria-hidden="true"><Icon name={themeMode === 'dark' ? 'Moon' : 'Sun'} size={17} /></span>
              <span className="side-switch-label">Dark mode</span>
              <Switch checked={themeMode === 'dark'} onChange={toggleDarkTheme} ariaLabel={`Dark mode: ${themeMode === 'dark' ? 'On' : 'Off'}`} tone="accent" disabled={themeBusy} />
            </div>
            <Button variant="secondary" icon="Monitor" loading={themeBusy} disabled={themePref === 'system'} onClick={useSystemTheme}>
              Use system setting
            </Button>
          </div>
        </section>
        <section className="settings-card glass" aria-labelledby="settings-security-title">
          <div className="settings-card-head">
            <span className="settings-card-icon"><Icon name="ShieldCheck" size={19} /></span>
            <div>
              <h2 id="settings-security-title">Security</h2>
              <p>Passkeys, two-factor authentication, devices and sign-in methods.</p>
            </div>
          </div>
          <div className="settings-quick-links">
            <button type="button" className="admin-entry-btn" onClick={() => navigate('/app/settings/security')}>
              <span>Open Security</span>
              <Icon name="ChevronRight" size={17} />
            </button>
            <button type="button" className="admin-entry-btn" onClick={() => navigate('/app/settings/privacy')}>
              <span>Privacy and data</span>
              <Icon name="ChevronRight" size={17} />
            </button>
          </div>
        </section>
        <section className="settings-card glass" aria-labelledby="settings-team-title">
          <div className="settings-card-head">
            <span className="settings-card-icon"><Icon name="Users" size={19} /></span>
            <div>
              <h2 id="settings-team-title">Team</h2>
              <p>{activeTeam ? activeTeam.name : 'Team'}</p>
            </div>
            {activeTeam && <span className={cx('role-badge', activeTeam.role === 'Owner' && 'is-owner')}><Icon name="ShieldCheck" size={13} /> {activeTeam.role}</span>}
          </div>

          {settingsLoading && !settings ? (
            <div className="settings-loading" role="status"><Spinner size={17} /> Loading team settings…</div>
          ) : settings ? (
            <>
              <form className="settings-form" onSubmit={saveTeamName} noValidate>
                <div className="field">
                  <label className="field-label" htmlFor="settings-team-name">Team name</label>
                  <div className="settings-inline-row">
                    <div className="input-shell">
                      <input
                        id="settings-team-name"
                        type="text"
                        value={teamName}
                        onChange={(event) => { setTeamName(event.target.value); if (teamError) setTeamError(''); }}
                        maxLength={80}
                        disabled={!owner || teamSaving}
                     />
                    </div>
                    {owner && (
                      <Button type="submit" variant="secondary" icon="Check" loading={teamSaving} disabled={!teamName.trim() || teamName.trim() === settings.team.name}>
                        Save
                      </Button>
                    )}
                  </div>
                  {teamError && <div className="form-error" role="alert"><span>{teamError}</span></div>}
                  {!owner && <p className="field-note">Only team Owners can rename the team or create invite links.</p>}
                </div>
              </form>

              {owner && (
                <div className="invite-box glass-inset">
                  <div className="invite-head">
                    <span className="invite-icon"><Icon name="UserPlus" size={17} /></span>
                    <div>
                      <h3>Invite people</h3>
                      <p>Anyone with this link can create an account and join as a Member. It expires after 7 days.</p>
                    </div>
                  </div>
                  {invite ? (
                    <>
                      <div className="wh-url-row">
                        <code className="wh-url invite-url" data-testid="invite-url">{invite.url}</code>
                        <CopyButton value={invite.url} label="Copy invite link" copiedLabel="Copied to clipboard" variant="primary" size="md" />
                      </div>
                      <div className="invite-foot">
                        <span>Expires {formatDateTime(invite.expiresAt)}</span>
                        <Button variant="ghost" size="sm" icon='Link2' loading={inviteBusy} onClick={createInvite}>Create new link</Button>
                      </div>
                    </>
                  ) : (
                    <div className="invite-empty">
                      <span>No active invite link.</span>
                      <Button variant="primary" size="sm" icon='UserPlus' loading={inviteBusy} onClick={createInvite}>Create invite link</Button>
                    </div>
                  )}
                </div>
              )}

              {canLeave && (
                <div className="settings-leave-row">
                  <div>
                    <strong>Leave this team</strong>
                    <p>You will lose access to its channels and alerts. You can only rejoin with a new invite link.</p>
                  </div>
                  <Button
                    variant="ghost"
                    className="btn-danger-text"
                    icon='LogOut'
                    onClick={(event) => {
                      const rect = event.currentTarget.getBoundingClientRect();
                      setConfirm({ type: 'leave', origin: { x: rect.left + rect.width / 2, y: rect.top + rect.height / 2 } });
                    }}
                  >
                    Leave team
                  </Button>
                </div>
              )}
            </>
          ) : null}
        </section>

        <section className="settings-card glass" aria-labelledby="settings-members-title">
          <div className="settings-card-head">
            <span className="settings-card-icon"><Icon name="UserPlus" size={19} /></span>
            <div>
              <h2 id="settings-members-title">Members</h2>
              <p>{settings ? plural(members.length, 'person', 'people') + ` in ${settings.team.name}` : 'People in this team'}</p>
            </div>
          </div>

          {settingsLoading && !settings ? (
            <div className="settings-loading" role="status"><Spinner size={17} /> Loading members…</div>
          ) : settings ? (
            <ul className="settings-members">
              {members.map((member) => {
                const locked = isLastOwner(member);
                const isSelf = member.id === user?.id;
                return (
                  <li key={member.id} className="settings-member">
                    <Avatar name={member.name} size="sm" />
                    <div className="settings-member-text">
                      <strong>{member.name}{isSelf ? ' (you)' : ''}</strong>
                      <span>{member.email}</span>
                    </div>
                    <div className="settings-member-controls">
                      {owner ? (
                        <>
                          <label className="sr-only" htmlFor={`role-${member.id}`}>Role for {member.name}</label>
                          <select
                            id={`role-${member.id}`}
                            className="native-select role-select"
                            value={member.role}
                            onChange={(event) => changeRole(member, event.target.value)}
                            disabled={locked || roleBusyId === member.id}
                            title={locked ? 'A team must keep at least one Owner.' : undefined}
                          >
                            <option value="Owner">Owner</option>
                            <option value="Member">Member</option>
                          </select>
                          {roleBusyId === member.id && <Spinner size={14} />}
                          {!isSelf && (
                            <IconButton
                              label={`Delete ${member.name} from the team`}
                              className="btn-danger-text"
                              disabled={locked || confirmBusy}
                              onClick={(event) => {
                                const rect = event.currentTarget.getBoundingClientRect();
                                setConfirm({ type: 'remove', member, origin: { x: rect.left + rect.width / 2, y: rect.top + rect.height / 2 } });
                              }}
                            >
                              <Icon name="Trash2" size={16} />
                            </IconButton>
                          )}
                        </>
                      ) : (
                        <span className={cx('role-badge', member.role === 'Owner' && 'is-owner')}>{member.role}</span>
                      )}
                    </div>
                  </li>
                );
              })}
            </ul>
          ) : null}
          {settings && !owner && (
            <p className="field-note">Only team Owners can change roles or delete members.</p>
          )}
        </section>

        <section className="settings-card glass" aria-labelledby="settings-account-title">
          <div className="settings-card-head">
            <span className="settings-card-icon"><Icon name="User" size={19} /></span>
            <div>
              <h2 id="settings-account-title">Your account</h2>
              <p>{user?.email}</p>
            </div>
          </div>

          <div className="settings-inline-row settings-replay-row">
            <div>
              <strong>Replay setup guide</strong>
              <p className="field-note">Open the guided steps again. It creates nothing and only links to existing screens.</p>
            </div>
            <Button variant="secondary" icon="Sparkles" onClick={() => onReplayGuide?.()}>Replay setup guide</Button>
          </div>

          <div className="settings-divider" aria-hidden="true" />

          <form className="settings-form" onSubmit={saveAccount} noValidate>
            <div className="field">
              <label className="field-label" htmlFor="settings-account-name">Name</label>
              <div className="settings-inline-row">
                <div className="input-shell">
                  <Icon name="User" size={16} />
                  <input
                    id="settings-account-name"
                    type="text"
                    value={accountName}
                    onChange={(event) => { setAccountName(event.target.value); if (accountError) setAccountError(''); }}
                    maxLength={80}
                    disabled={accountSaving}
                 />
                </div>
                <Button type="submit" variant="secondary" icon="Check" loading={accountSaving} disabled={!accountName.trim() || accountName.trim() === user?.name}>
                  Save
                </Button>
              </div>
              {accountError && <div className="form-error" role="alert"><span>{accountError}</span></div>}
            </div>
          </form>

          <div className="settings-divider" aria-hidden="true" />

          <form className="settings-form" onSubmit={savePassword} noValidate>
            <h3 className="settings-subhead"><Icon name="KeyRound" size={15} /> Change password</h3>
            <div className="settings-two-col">
              <div className="field">
                <label className="field-label" htmlFor="settings-current-password">Current password</label>
                <div className="input-shell">
                  <input
                    id="settings-current-password"
                    type="password"
                    autoComplete="current-password"
                    value={currentPassword}
                    onChange={(event) => { setCurrentPassword(event.target.value); if (passwordError) setPasswordError(''); }}
                    disabled={passwordSaving}
                 />
                </div>
              </div>
              <div className="field">
                <label className="field-label" htmlFor="settings-new-password">New password</label>
                <div className="input-shell">
                  <input
                    id="settings-new-password"
                    type="password"
                    autoComplete="new-password"
                    value={newPassword}
                    onChange={(event) => { setNewPassword(event.target.value); if (passwordError) setPasswordError(''); }}
                    disabled={passwordSaving}
                 />
                </div>
              </div>
            </div>
            {newPassword && <PasswordStrength password={newPassword} />}
            {passwordError && <div className="form-error" role="alert"><span>{passwordError}</span></div>}
            <div className="settings-password-actions">
              <span className="field-note">At least 12 characters. Changing it signs out your other sessions.</span>
              <Button type="submit" variant="secondary" icon='KeyRound' loading={passwordSaving} disabled={!currentPassword || !newPassword}>
                Change password
              </Button>
            </div>
          </form>
        </section>

        {owner && (
          <section className="settings-card glass settings-audit" aria-labelledby="settings-audit-title">
            <div className="settings-card-head">
              <span className="settings-card-icon"><Icon name="ScrollText" size={19} /></span>
              <div>
                <h2 id="settings-audit-title">Audit log</h2>
                <p>Recent changes in {activeTeam?.name}. Only team Owners can see this.</p>
              </div>
            </div>
            {auditsError && (
              <div className="form-error" role="alert">
                <span>{auditsError}</span>
                <Button variant="secondary" size="sm" onClick={() => loadAudits()}>Try again</Button>
              </div>
            )}
            {auditsLoading ? (
              <div className="settings-loading" role="status"><Spinner size={17} /> Loading audit entries…</div>
            ) : audits.length === 0 && !auditsError ? (
              <p className="manage-note">No activity has been recorded for this team yet.</p>
            ) : (
              <ul className="audit-list">
                {audits.map((entry) => (
                  <li key={entry.id} className="audit-row">
                    <span className="audit-dot" aria-hidden="true" />
                    <div className="audit-main">
                      <p>{entry.detail || entry.action}</p>
                      <span><strong>{entry.actorName || 'System'}</strong> · <Icon name="Clock" size={12} /> {formatDateTime(entry.createdAt)}</span>
                    </div>
                  </li>
                ))}
              </ul>
            )}
            {auditsHasMore && (
              <div className="load-more-row">
                <Button
                  variant="secondary"
                  size="sm"
                  loading={auditsMoreBusy}
                  onClick={() => loadAudits({ before: audits[audits.length - 1]?.id, append: true })}
                >
                  Load older entries
                </Button>
              </div>
            )}
          </section>
        )}

      </div>

      <ConfirmDialog
        open={Boolean(confirm)}
        title={confirm?.type === 'leave' ? `Leave ${activeTeam?.name || 'this team'}?` : `Delete ${confirm?.member?.name || 'this member'}?`}
        message={confirm?.type === 'leave'
          ? 'You will lose access to this team’s channels and alerts. Only a new invite link can add you back.'
          : `${confirm?.member?.name || 'This member'} will lose access to the team and its channels. Their past alerts in channels stay where they are.`}
        confirmLabel={confirm?.type === 'leave' ? 'Leave team' : 'Delete member'}
        onCancel={() => { if (!confirmBusy) setConfirm(null); }}
        onConfirm={confirmRemove}
        loading={confirmBusy}
        origin={confirm?.origin || null}
     />
    </div>
  );
}
