import React, { useCallback, useEffect, useRef, useState } from 'react';
import { useNavigate } from 'react-router-dom';
import {
  Check, ChevronRight, Clock, Copy, Info, KeyRound, Link2, LogOut, Plus, ScrollText, ShieldCheck, Sun, Trash2, User, UserPlus, Users, X,
} from 'lucide-react';
import { api } from '../lib/api.js';
import { useApp } from '../lib/auth.jsx';
import { useTheme, useToast } from '../lib/context.jsx';
import { cx, errorText, formatDateTime, plural } from '../lib/utils.js';
import { useDropletTabs } from '../lib/motion.js';
import {
  Avatar, Button, ConfirmDialog, CopyButton, IconButton, LogoMark, Segmented, Spinner,
} from '../components/ui.jsx';
import Credits from '../components/Credits.jsx';
import FeedbackSheet from '../components/FeedbackSheet.jsx';

function AppearanceCard() {
  const { themePref, setThemePref } = useTheme();
  return (
    <section className="settings-card glass liquid-tilt settings-appearance" aria-labelledby="settings-appearance-title">
      <div className="settings-card-head">
        <span className="settings-card-icon"><Sun size={19} aria-hidden="true" /></span>
        <div>
          <h2 id="settings-appearance-title">Appearance</h2>
          <p>Follow the system or pick a theme. Saved on this device.</p>
        </div>
      </div>
      <div className="settings-appearance-row">
        <span>Theme</span>
        <Segmented
          label="Theme"
          value={themePref}
          onChange={setThemePref}
          options={[
            { value: 'auto', label: 'Auto' },
            { value: 'light', label: 'Light' },
            { value: 'dark', label: 'Dark' },
          ]}
        />
      </div>
    </section>
  );
}

function NoTeamsSettings({ onCreateTeam, user }) {
  const [feedbackOpen, setFeedbackOpen] = useState(false);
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
          <Button variant="primary" size="lg" icon={Plus} onClick={onCreateTeam}>Create a team</Button>
        </div>
      </section>
      {user?.role === 'admin' && (
        <section className="settings-card glass admin-entry" aria-labelledby="settings-admin-title">
          <div className="settings-card-head">
            <span className="settings-card-icon"><ShieldCheck size={19} aria-hidden="true" /></span>
            <div>
              <h2 id="settings-admin-title">Admin</h2>
              <p>Manage users, workflows, feedback and security.</p>
            </div>
          </div>
          <button type="button" className="admin-entry-btn" onClick={() => navigate('/app/settings/admin')}>
            <span>Open Admin</span>
            <ChevronRight size={17} aria-hidden="true" />
          </button>
        </section>
      )}
      <AppearanceCard />
      <section className="settings-card glass no-teams-about" aria-labelledby="settings-about-title">
        <div className="settings-card-head">
          <span className="settings-card-icon"><Info size={19} aria-hidden="true" /></span>
          <div>
            <h2 id="settings-about-title">About</h2>
            <p>FlowTeams · version 1.0.0</p>
          </div>
        </div>
        <Credits showFeedback onFeedback={() => setFeedbackOpen(true)} />
      </section>
      <FeedbackSheet open={feedbackOpen} onClose={() => setFeedbackOpen(false)} defaultEmail={user?.email || ''} />
    </div>
  );
}

export default function SettingsPage({ teams, activeTeam, setActiveTeamId, refreshBoot, onCreateTeam }) {
  const { user } = useApp();
  const { toast } = useToast();
  const navigate = useNavigate();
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
  const [feedbackOpen, setFeedbackOpen] = useState(false);
  const [auditsMoreBusy, setAuditsMoreBusy] = useState(false);

  const teamId = activeTeam?.id || '';
  const owner = Boolean(settings?.canManage);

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
        toast(`${confirm.member.name} was removed from ${activeTeam?.name || 'the team'}.`, 'success');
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
    if (newPassword.length < 8) { setPasswordError('Your new password must have at least 8 characters.'); return; }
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

      <div className="settings-grid">
        {user?.role === 'admin' && (
          <section className="settings-card glass admin-entry" aria-labelledby="settings-admin-title">
            <div className="settings-card-head">
              <span className="settings-card-icon"><ShieldCheck size={19} aria-hidden="true" /></span>
              <div>
                <h2 id="settings-admin-title">Admin</h2>
                <p>Manage users, workflows, feedback and security.</p>
              </div>
            </div>
            <button type="button" className="admin-entry-btn" onClick={() => navigate('/app/settings/admin')}>
              <span>Open Admin</span>
              <ChevronRight size={17} aria-hidden="true" />
            </button>
          </section>
        )}
        <section className="settings-card glass" aria-labelledby="settings-team-title">
          <div className="settings-card-head">
            <span className="settings-card-icon"><Users size={19} aria-hidden="true" /></span>
            <div>
              <h2 id="settings-team-title">Team</h2>
              <p>{activeTeam ? activeTeam.name : 'Team'}</p>
            </div>
            {activeTeam && <span className={cx('role-badge', activeTeam.role === 'Owner' && 'is-owner')}><ShieldCheck size={13} aria-hidden="true" /> {activeTeam.role}</span>}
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
                      <Button type="submit" variant="secondary" icon={Check} loading={teamSaving} disabled={!teamName.trim() || teamName.trim() === settings.team.name}>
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
                    <span className="invite-icon"><UserPlus size={17} aria-hidden="true" /></span>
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
                        <Button variant="ghost" size="sm" icon={Link2} loading={inviteBusy} onClick={createInvite}>Create new link</Button>
                      </div>
                    </>
                  ) : (
                    <div className="invite-empty">
                      <span>No active invite link.</span>
                      <Button variant="primary" size="sm" icon={UserPlus} loading={inviteBusy} onClick={createInvite}>Create invite link</Button>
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
                    icon={LogOut}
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
            <span className="settings-card-icon"><UserPlus size={19} aria-hidden="true" /></span>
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
                              label={`Remove ${member.name} from the team`}
                              className="btn-danger-text"
                              disabled={locked || confirmBusy}
                              onClick={(event) => {
                                const rect = event.currentTarget.getBoundingClientRect();
                                setConfirm({ type: 'remove', member, origin: { x: rect.left + rect.width / 2, y: rect.top + rect.height / 2 } });
                              }}
                            >
                              <Trash2 size={16} />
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
            <p className="field-note">Only team Owners can change roles or remove members.</p>
          )}
        </section>

        <section className="settings-card glass" aria-labelledby="settings-account-title">
          <div className="settings-card-head">
            <span className="settings-card-icon"><User size={19} aria-hidden="true" /></span>
            <div>
              <h2 id="settings-account-title">Your account</h2>
              <p>{user?.email}</p>
            </div>
          </div>

          <form className="settings-form" onSubmit={saveAccount} noValidate>
            <div className="field">
              <label className="field-label" htmlFor="settings-account-name">Name</label>
              <div className="settings-inline-row">
                <div className="input-shell">
                  <User size={16} aria-hidden="true" />
                  <input
                    id="settings-account-name"
                    type="text"
                    value={accountName}
                    onChange={(event) => { setAccountName(event.target.value); if (accountError) setAccountError(''); }}
                    maxLength={80}
                    disabled={accountSaving}
                  />
                </div>
                <Button type="submit" variant="secondary" icon={Check} loading={accountSaving} disabled={!accountName.trim() || accountName.trim() === user?.name}>
                  Save
                </Button>
              </div>
              {accountError && <div className="form-error" role="alert"><span>{accountError}</span></div>}
            </div>
          </form>

          <div className="settings-divider" aria-hidden="true" />

          <form className="settings-form" onSubmit={savePassword} noValidate>
            <h3 className="settings-subhead"><KeyRound size={15} aria-hidden="true" /> Change password</h3>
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
            {passwordError && <div className="form-error" role="alert"><span>{passwordError}</span></div>}
            <div className="settings-password-actions">
              <span className="field-note">At least 8 characters. Changing it signs out your other sessions.</span>
              <Button type="submit" variant="secondary" icon={KeyRound} loading={passwordSaving} disabled={!currentPassword || !newPassword}>
                Change password
              </Button>
            </div>
          </form>
        </section>

        {owner && (
          <section className="settings-card glass settings-audit" aria-labelledby="settings-audit-title">
            <div className="settings-card-head">
              <span className="settings-card-icon"><ScrollText size={19} aria-hidden="true" /></span>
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
                      <span><strong>{entry.actorName || 'System'}</strong> · <Clock size={12} aria-hidden="true" /> {formatDateTime(entry.createdAt)}</span>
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

        <AppearanceCard />

        <section className="settings-card glass settings-about" aria-labelledby="settings-about-title">
          <div className="settings-card-head">
            <span className="settings-card-icon"><Info size={19} aria-hidden="true" /></span>
            <div>
              <h2 id="settings-about-title">About</h2>
              <p>FlowTeams · version 1.0.0</p>
            </div>
          </div>
          <Credits showFeedback onFeedback={() => setFeedbackOpen(true)} />
        </section>
      </div>

      <FeedbackSheet open={feedbackOpen} onClose={() => setFeedbackOpen(false)} defaultEmail={user?.email || ''} />

      <ConfirmDialog
        open={Boolean(confirm)}
        title={confirm?.type === 'leave' ? `Leave ${activeTeam?.name || 'this team'}?` : `Remove ${confirm?.member?.name || 'this member'}?`}
        message={confirm?.type === 'leave'
          ? 'You will lose access to this team’s channels and alerts. Only a new invite link can add you back.'
          : `${confirm?.member?.name || 'This member'} will lose access to the team and its channels. Their past alerts in channels stay where they are.`}
        confirmLabel={confirm?.type === 'leave' ? 'Leave team' : 'Remove member'}
        onCancel={() => { if (!confirmBusy) setConfirm(null); }}
        onConfirm={confirmRemove}
        loading={confirmBusy}
        origin={confirm?.origin || null}
      />
    </div>
  );
}
