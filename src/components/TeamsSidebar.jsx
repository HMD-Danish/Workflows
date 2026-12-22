import React, { useEffect, useMemo, useRef, useState } from 'react';
import { useNavigate } from 'react-router-dom';
import {
  Archive, Bell, BellOff, BellRing, Check, ChevronDown, ChevronRight, Copy, EyeOff, Hash, Link2, Lock, LogOut,
  MoreHorizontal, Pencil, Plus, Settings2, Trash2, UserPlus, Users, Workflow as WorkflowIcon, X,
} from 'lucide-react';
import { api } from '../lib/api.js';
import { useApp } from '../lib/auth.jsx';
import { useToast } from '../lib/context.jsx';
import { copyText, cx, errorText } from '../lib/utils.js';
import { Avatar, Button, ConfirmDialog, IconButton, MenuItem, Modal, PopMenu } from './ui.jsx';
import { ManageChannelDialog } from './ChannelDialogs.jsx';

const OPEN_KEY = 'ft:openTeams';
const HIDDEN_KEY = 'ft:hiddenTeams';

function readJson(key, fallback) {
  try { const value = JSON.parse(localStorage.getItem(key) || ''); return value && typeof value === 'object' ? value : fallback; } catch { return fallback; }
}

export default function TeamsSidebar({ teams, activeTeam, activeChannelId, unread, refreshBoot, onCreateTeam, onCreateChannel }) {
  const { user } = useApp();
  const { toast } = useToast();
  const navigate = useNavigate();
  const [openTeams, setOpenTeams] = useState(() => readJson(OPEN_KEY, {}));
  const [hiddenTeams, setHiddenTeams] = useState(() => readJson(HIDDEN_KEY, {}));
  const [teamMenu, setTeamMenu] = useState(null);
  const [teamMenuAnchor, setTeamMenuAnchor] = useState(null);
  const [addMenuAnchor, setAddMenuAnchor] = useState(null);
  const [addMenuOpen, setAddMenuOpen] = useState(false);
  const [joinOpen, setJoinOpen] = useState(false);
  const [joinValue, setJoinValue] = useState('');
  const [joinBusy, setJoinBusy] = useState(false);
  const [joinError, setJoinError] = useState('');
  const [memberTeam, setMemberTeam] = useState(null);
  const [memberEmail, setMemberEmail] = useState('');
  const [memberRole, setMemberRole] = useState('Member');
  const [memberBusy, setMemberBusy] = useState(false);
  const [memberError, setMemberError] = useState('');
  const [memberInvite, setMemberInvite] = useState('');
  const [deleteTeam, setDeleteTeam] = useState(null);
  const [deleteText, setDeleteText] = useState('');
  const [deleteBusy, setDeleteBusy] = useState(false);
  const [rowMenu, setRowMenu] = useState(null);
  const [manageChannel, setManageChannel] = useState(null);
  const [confirmChannel, setConfirmChannel] = useState(null);
  const [confirmTeamLeave, setConfirmTeamLeave] = useState(null);
  const [expanded, setExpanded] = useState({});

  useEffect(() => { try { localStorage.setItem(OPEN_KEY, JSON.stringify(openTeams)); } catch { /* ignore */ } }, [openTeams]);
  useEffect(() => { try { localStorage.setItem(HIDDEN_KEY, JSON.stringify(hiddenTeams)); } catch { /* ignore */ } }, [hiddenTeams]);

  const visibleTeams = useMemo(() => teams.filter((team) => !hiddenTeams[team.id]), [teams, hiddenTeams]);
  useEffect(() => {
    if (visibleTeams.length && !openTeams[activeTeam?.id]) setOpenTeams((prev) => (prev[activeTeam.id] ? prev : { ...prev, [activeTeam.id]: true }));
  }, [activeTeam?.id]); // eslint-disable-line react-hooks/exhaustive-deps

  const toggleTeam = (teamId) => setOpenTeams((prev) => ({ ...prev, [teamId]: !prev[teamId] }));

  const copy = async (text, message) => {
    const ok = await copyText(text);
    toast(ok ? message : 'Could not copy.', ok ? 'success' : 'error');
  };

  const teamLink = async (team) => {
    try {
      const result = await api(`/teams/${team.id}/invites`, { method: 'POST', body: {} });
      await copy(result.url, 'Team invite link copied.');
    } catch (failure) { toast(errorText(failure, 'Could not create an invite link.'), 'error'); }
  };

  const hideTeam = (team) => {
    setHiddenTeams((prev) => ({ ...prev, [team.id]: true }));
    toast(`Team “${team.name}” hidden.`, 'success');
  };

  const joinTeam = async (event) => {
    event.preventDefault();
    const raw = joinValue.trim();
    if (!raw) { setJoinError('Paste an invite link or code.'); return; }
    const token = raw.includes('/join/') ? raw.split('/join/')[1].split(/[?#]/)[0] : raw;
    setJoinBusy(true); setJoinError('');
    try {
      const info = await api(`/invites/${encodeURIComponent(token)}`);
      const result = await api(`/invites/${encodeURIComponent(token)}/accept`, { method: 'POST' });
      await refreshBoot();
      setOpenTeams((prev) => ({ ...prev, [result.teamId]: true }));
      toast(result.alreadyMember ? `You are already in ${info.teamName}.` : `You joined ${info.teamName}.`, 'success');
      setJoinOpen(false); setJoinValue('');
    } catch (failure) { setJoinError(errorText(failure, 'That invite link or code is invalid or expired.')); }
    finally { setJoinBusy(false); }
  };

  const addMember = async (event) => {
    event.preventDefault();
    if (!memberTeam) return;
    setMemberBusy(true); setMemberError(''); setMemberInvite('');
    try {
      await api(`/teams/${memberTeam.id}/members`, { method: 'POST', body: { email: memberEmail.trim(), role: memberRole } });
      toast(`${memberEmail.trim()} added to ${memberTeam.name}.`, 'success');
      await refreshBoot();
      setMemberEmail('');
    } catch (failure) {
      if (failure?.status === 404) {
        try {
          const inv = await api(`/teams/${memberTeam.id}/invites`, { method: 'POST', body: {} });
          setMemberInvite(inv.url);
          setMemberError('No account uses that email. Share this invite link instead.');
        } catch { setMemberError(errorText(failure, 'Could not add that member.')); }
      } else setMemberError(errorText(failure, 'Could not add that member.'));
    } finally { setMemberBusy(false); }
  };

  const deleteTeamNow = async () => {
    if (!deleteTeam || deleteBusy) return;
    setDeleteBusy(true);
    try {
      await api(`/teams/${deleteTeam.id}`, { method: 'DELETE', body: { confirmName: deleteText } });
      toast(`Team “${deleteTeam.name}” deleted.`, 'success');
      setDeleteTeam(null); setDeleteText('');
      await refreshBoot();
    } catch (failure) { toast(errorText(failure, 'Could not delete the team.'), 'error'); }
    finally { setDeleteBusy(false); }
  };

  const leaveTeamNow = async () => {
    if (!confirmTeamLeave) return;
    try {
      await api(`/teams/${confirmTeamLeave.id}/leave`, { method: 'POST', body: {} });
      toast(`You left ${confirmTeamLeave.name}.`, 'success');
      setConfirmTeamLeave(null);
      await refreshBoot();
    } catch (failure) { toast(errorText(failure, 'Could not leave the team.'), 'error'); }
  };

  const setNotification = async (channel, level) => {
    try {
      await api(`/channels/${channel.id}/prefs`, { method: 'POST', body: { notificationLevel: level } });
      await refreshBoot();
      toast(`Notifications set to ${level === 'mute' ? 'Mute' : level === 'mentions' ? 'Mentions' : 'All'}.`, 'success');
    } catch (failure) { toast(errorText(failure, 'Could not update notifications.'), 'error'); }
  };

  const mutateChannel = async (channel, body, message) => {
    try {
      await api(`/channels/${channel.id}`, { method: 'PATCH', body });
      await refreshBoot();
      toast(message, 'success');
    } catch (failure) { toast(errorText(failure, 'Could not update the channel.'), 'error'); }
  };

  const deleteChannelNow = async () => {
    if (!confirmChannel) return;
    try {
      await api(`/channels/${confirmChannel.id}`, { method: 'DELETE' });
      toast(`#${confirmChannel.name} deleted.`, 'success');
      setConfirmChannel(null);
      await refreshBoot();
    } catch (failure) { toast(errorText(failure, 'Could not delete the channel.'), 'error'); }
  };

  const hideChannel = async (channel) => {
    try {
      await api(`/channels/${channel.id}/prefs`, { method: 'POST', body: { hidden: true } });
      await refreshBoot();
      toast(`#${channel.name} hidden.`, 'success');
    } catch (failure) { toast(errorText(failure, 'Could not hide the channel.'), 'error'); }
  };

  return (
    <div className="teams-sidebar">
      <div className="rail-section-head teams-head">
        <span>Teams</span>
        <IconButton label="Create or join a team" size="sm" onClick={(event) => { setAddMenuAnchor(event.currentTarget); setAddMenuOpen((value) => !value); }}>
          <Plus size={16} />
        </IconButton>
      </div>
      <PopMenu open={addMenuOpen} anchorEl={addMenuAnchor} onClose={() => setAddMenuOpen(false)} width={224} label="Team actions">
        {({ close }) => (
          <>
            <MenuItem icon={Plus} onClick={() => { close(); onCreateTeam?.(); }}>Create team</MenuItem>
            <MenuItem icon={UserPlus} onClick={() => { close(); setJoinOpen(true); setJoinError(''); setJoinValue(''); }}>Join team with link or code</MenuItem>
          </>
        )}
      </PopMenu>

      <div className="teams-list">
        {visibleTeams.length === 0 && <p className="rail-empty">No teams yet. Use + to create one.</p>}
        {visibleTeams.map((team) => {
          const isOpen = Boolean(openTeams[team.id]);
          const channels = team.channels.filter((channel) => !hiddenTeams[`c:${channel.id}`]);
          const visibleChannels = expanded[team.id] ? channels : channels.slice(0, 5);
          const isOwner = team.role === 'Owner';
          return (
            <div key={team.id} className={cx('team-group', isOpen && 'is-open')}>
              <div className={cx('team-row', team.id === activeTeam?.id && 'is-active')}>
                <button type="button" className="team-row-main" onClick={() => toggleTeam(team.id)} aria-expanded={isOpen}>
                  <ChevronRight size={13} className="team-chevron" aria-hidden="true" />
                  <Avatar name={team.name} size="xs" color={team.avatarColor} />
                  <span className="team-row-name">{team.name}</span>
                  {team.privacy === 'private' && <Lock size={12} className="team-private-lock" aria-label="Private team" />}
                </button>
                <IconButton
                  label={`Team actions for ${team.name}`}
                  size="sm"
                  className="team-more"
                  onClick={(event) => { setTeamMenu(team); setTeamMenuAnchor(event.currentTarget); }}
                  aria-haspopup="menu"
                >
                  <MoreHorizontal size={16} />
                </IconButton>
              </div>
              {isOpen && (
                <div className="team-channels">
                  {visibleChannels.map((channel) => {
                    const unreadCount = unread[channel.id] || 0;
                    return (
                      <div key={channel.id} className={cx('team-channel-row', channel.id === activeChannelId && 'is-active', unreadCount > 0 && 'has-unread')}>
                        <button type="button" className="team-channel-main" onClick={() => navigate(`/app/channels/${channel.id}`)} title={channel.name}>
                          {channel.visibility === 'private' ? <Lock size={13} aria-hidden="true" /> : <Hash size={14} aria-hidden="true" />}
                          <span className="team-channel-name">{channel.name}</span>
                          {channel.archived ? <Archive size={12} aria-label="Archived" /> : null}
                          {unreadCount > 0 && <span className="unread-badge">{unreadCount > 99 ? '99+' : unreadCount}</span>}
                        </button>
                        <IconButton
                          label={`Channel actions for ${channel.name}`}
                          size="sm"
                          className="channel-row-more"
                          onClick={(event) => { setRowMenu({ team, channel, anchorEl: event.currentTarget }); }}
                        >
                          <MoreHorizontal size={15} />
                        </IconButton>
                      </div>
                    );
                  })}
                  {channels.length > 5 && (
                    <button type="button" className="see-all-channels" onClick={() => setExpanded((prev) => ({ ...prev, [team.id]: !prev[team.id] }))}>
                      {expanded[team.id] ? 'Show fewer channels' : `See all channels (${channels.length})`}
                    </button>
                  )}
                </div>
              )}
            </div>
          );
        })}
      </div>

      <PopMenu open={Boolean(teamMenu)} anchorEl={teamMenuAnchor} onClose={() => { setTeamMenu(null); setTeamMenuAnchor(null); }} width={236} label="Team actions">
        {({ close }) => teamMenu && (() => {
          const team = teamMenu;
          const isOwner = team.role === 'Owner';
          return (
            <>
              <div className="menu-title">{team.name}</div>
              <MenuItem icon={Plus} onClick={() => { close(); onCreateChannel?.(team.id); }}>Add channel</MenuItem>
              <MenuItem icon={UserPlus} onClick={() => { close(); setMemberTeam(team); setMemberEmail(''); setMemberRole('Member'); setMemberError(''); setMemberInvite(''); }}>Add member</MenuItem>
              <MenuItem icon={Users} onClick={() => { close(); navigate('/app/settings'); }}>Manage team</MenuItem>
              <MenuItem icon={Settings2} onClick={() => { close(); navigate('/app/settings'); }}>Team settings</MenuItem>
              <MenuItem icon={Link2} onClick={() => { close(); teamLink(team); }}>Copy link</MenuItem>
              <div className="menu-sep" role="separator" />
              <MenuItem icon={EyeOff} onClick={() => { close(); hideTeam(team); }}>Hide</MenuItem>
              <MenuItem icon={LogOut} onClick={() => { close(); setConfirmTeamLeave(team); }}>Leave team</MenuItem>
              {isOwner ? <MenuItem icon={Trash2} danger onClick={() => { close(); setDeleteTeam(team); setDeleteText(''); }}>Delete team</MenuItem> : null}
            </>
          );
        })()}
      </PopMenu>

      <PopMenu open={Boolean(rowMenu)} anchorEl={rowMenu?.anchorEl || null} onClose={() => setRowMenu(null)} width={232} label="Channel actions">
        {({ close }) => rowMenu && (
          <>
            <div className="menu-title">#{rowMenu.channel.name}</div>
            <MenuItem icon={WorkflowIcon} onClick={() => { close(); navigate(`/app/channels/${rowMenu.channel.id}`); }}>Workflows</MenuItem>
            <MenuItem icon={Settings2} onClick={() => { close(); setManageChannel(rowMenu.channel); }}>Manage channel</MenuItem>
            <MenuItem icon={Bell} onClick={() => { close(); setNotification(rowMenu.channel, 'all'); }}>Notifications: All</MenuItem>
            <MenuItem icon={BellRing} onClick={() => { close(); setNotification(rowMenu.channel, 'mentions'); }}>Notifications: Mentions</MenuItem>
            <MenuItem icon={BellOff} onClick={() => { close(); setNotification(rowMenu.channel, 'mute'); }}>Notifications: Mute</MenuItem>
            <MenuItem icon={Link2} onClick={() => { close(); copy(`${window.location.origin}/app/channels/${rowMenu.channel.id}`, 'Channel link copied.'); }}>Copy link</MenuItem>
            <MenuItem icon={EyeOff} onClick={() => { close(); hideChannel(rowMenu.channel); }}>Hide</MenuItem>
            <MenuItem icon={Archive} onClick={() => { close(); mutateChannel(rowMenu.channel, { archived: !rowMenu.channel.archived }, rowMenu.channel.archived ? 'Channel unarchived.' : 'Channel archived.'); }}>{rowMenu.channel.archived ? 'Unarchive' : 'Archive'}</MenuItem>
            <div className="menu-sep" role="separator" />
            <MenuItem icon={Trash2} danger onClick={() => { close(); setConfirmChannel(rowMenu.channel); }}>Delete channel</MenuItem>
          </>
        )}
      </PopMenu>

      <Modal open={joinOpen} onClose={joinBusy ? undefined : () => setJoinOpen(false)} title="Join a team" subtitle="Paste an invite link or code." size="sm">
        <form className="dialog-form" onSubmit={joinTeam} noValidate>
          <div className="field">
            <label className="field-label" htmlFor="join-team-value">Invite link or code</label>
            <div className="input-shell"><Link2 size={17} aria-hidden="true" /><input id="join-team-value" type="text" value={joinValue} onChange={(event) => { setJoinValue(event.target.value); if (joinError) setJoinError(''); }} placeholder="https://…/join/… or code" autoFocus disabled={joinBusy} /></div>
          </div>
          {joinError && <div className="form-error" role="alert"><span>{joinError}</span></div>}
          <div className="dialog-actions">
            <Button variant="secondary" onClick={() => setJoinOpen(false)} disabled={joinBusy}>Cancel</Button>
            <Button type="submit" variant="primary" loading={joinBusy} disabled={!joinValue.trim()}>Join team</Button>
          </div>
        </form>
      </Modal>

      <Modal open={Boolean(memberTeam)} onClose={memberBusy ? undefined : () => setMemberTeam(null)} title="Add member" subtitle={memberTeam ? `Add someone to ${memberTeam.name}` : ''} size="sm">
        <form className="dialog-form" onSubmit={addMember} noValidate>
          <div className="field">
            <label className="field-label" htmlFor="team-member-email">Email</label>
            <div className="input-shell"><UserPlus size={17} aria-hidden="true" /><input id="team-member-email" type="email" value={memberEmail} onChange={(event) => { setMemberEmail(event.target.value); if (memberError) setMemberError(''); }} placeholder="name@company.com" disabled={memberBusy} /></div>
          </div>
          <div className="field">
            <span className="field-label">Role</span>
            <div className="segmented" role="tablist" aria-label="Member role">
              {['Member', 'Owner'].map((role) => (
                <button key={role} type="button" role="tab" aria-selected={memberRole === role} className={cx('segmented-btn', memberRole === role && 'is-active')} onClick={() => setMemberRole(role)} disabled={memberBusy}>{role}</button>
              ))}
            </div>
          </div>
          {memberError && <div className="form-error" role="alert"><span>{memberError}</span></div>}
          {memberInvite && <div className="admin-reset-link"><div className="input-shell"><input type="text" readOnly value={memberInvite} onFocus={(event) => event.target.select()} /></div><Button variant="secondary" size="sm" icon={Copy} onClick={() => copy(memberInvite, 'Invite link copied.')}>Copy invite link</Button></div>}
          <div className="dialog-actions">
            <Button variant="secondary" onClick={() => setMemberTeam(null)} disabled={memberBusy}>Cancel</Button>
            <Button type="submit" variant="primary" loading={memberBusy} disabled={!memberEmail.trim()}>Add member</Button>
          </div>
        </form>
      </Modal>

      <Modal open={Boolean(deleteTeam)} onClose={deleteBusy ? undefined : () => { setDeleteTeam(null); setDeleteText(''); }} title="Delete team" subtitle={deleteTeam ? `This deletes ${deleteTeam.name}, its channels, workflows and alerts.` : ''} size="sm">
        <div className="dialog-form">
          <div className="field">
            <label className="field-label" htmlFor="delete-team-confirm">Type <strong>{deleteTeam?.name}</strong> to confirm</label>
            <div className="input-shell"><Trash2 size={17} aria-hidden="true" /><input id="delete-team-confirm" type="text" value={deleteText} onChange={(event) => setDeleteText(event.target.value)} autoFocus disabled={deleteBusy} /></div>
          </div>
          <div className="dialog-actions">
            <Button variant="secondary" onClick={() => setDeleteTeam(null)} disabled={deleteBusy}>Cancel</Button>
            <Button variant="danger" icon={Trash2} loading={deleteBusy} disabled={deleteText !== (deleteTeam?.name || '')} onClick={deleteTeamNow}>Delete team</Button>
          </div>
        </div>
      </Modal>

      <ConfirmDialog open={Boolean(confirmTeamLeave)} title="Leave team?" message={confirmTeamLeave ? `You will lose access to ${confirmTeamLeave.name} and its channels.` : ''} confirmLabel="Leave team" onCancel={() => setConfirmTeamLeave(null)} onConfirm={leaveTeamNow} />
      <ConfirmDialog open={Boolean(confirmChannel)} title="Delete channel?" message={confirmChannel ? `Delete #${confirmChannel.name} and its workflows and alerts? This cannot be undone.` : ''} confirmLabel="Delete channel" onCancel={() => setConfirmChannel(null)} onConfirm={deleteChannelNow} />
      <ManageChannelDialog open={Boolean(manageChannel)} channel={manageChannel} onClose={() => setManageChannel(null)} onChanged={() => refreshBoot()} onDeleted={() => refreshBoot()} />
    </div>
  );
}
