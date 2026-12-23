import React, { useEffect, useMemo, useRef, useState } from 'react';
import { api } from '../lib/api.js';
import { useApp } from '../lib/auth.jsx';
import { useToast } from '../lib/context.jsx';
import { cx, errorText, pointerOrigin, readCssToken } from '../lib/utils.js';
import {
  Button, ConfirmDialog, CopyButton, IconButton, Modal, RunSteps, SearchSelect, Segmented, Spinner,
} from './ui.jsx';
import { Icon } from './Icon.jsx';

// ---------------------------------------------------------------------------
// Team creation
// ---------------------------------------------------------------------------

const AVATAR_SWATCHES = [
  { token: '--swatch-blue', label: 'Blue' },
  { token: '--swatch-green', label: 'Green' },
  { token: '--swatch-amber', label: 'Amber' },
  { token: '--swatch-pink', label: 'Pink' },
  { token: '--swatch-purple', label: 'Purple' },
  { token: '--swatch-cyan', label: 'Cyan' },
];

export function CreateTeamDialog({ open, onClose, onCreated, origin = null }) {
  const { refreshBoot } = useApp();
  const { toast } = useToast();
  const [step, setStep] = useState(1);
  const [name, setName] = useState('');
  const [description, setDescription] = useState('');
  const [privacy, setPrivacy] = useState('private');
  const [avatarColor, setAvatarColor] = useState(AVATAR_SWATCHES[0].token);
  const [members, setMembers] = useState([]);
  const [memberEmail, setMemberEmail] = useState('');
  const [memberRole, setMemberRole] = useState('Member');
  const [inviteLink, setInviteLink] = useState(false);
  const [channelName, setChannelName] = useState('General');
  const [error, setError] = useState('');
  const [saving, setSaving] = useState(false);
  const [created, setCreated] = useState(null);

  useEffect(() => {
    if (!open) return;
    setStep(1); setName(''); setDescription(''); setPrivacy('private'); setAvatarColor(AVATAR_SWATCHES[0].token);
    setMembers([]); setMemberEmail(''); setMemberRole('Member'); setInviteLink(false); setChannelName('General');
    setError(''); setSaving(false); setCreated(null);
  }, [open]);

  const addMember = () => {
    const email = memberEmail.trim().toLowerCase();
    if (!email || !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email)) { setError('Enter a valid email address.'); return; }
    if (members.some((item) => item.email === email) || email === '') { setError('That email is already in the list.'); return; }
    setMembers((items) => [...items, { email, role: memberRole }]);
    setMemberEmail(''); setError('');
  };

  const next = () => {
    setError('');
    if (step === 1) {
      if (!name.trim()) { setError('Enter a team name.'); return; }
      setStep(2);
    } else if (step === 2) setStep(3);
  };

  const create = async () => {
    if (saving || !name.trim()) return;
    setSaving(true); setError('');
    try {
      const data = await api('/teams', {
        method: 'POST',
        body: {
          name: name.trim(), description: description.trim(), privacy, avatarColor: readCssToken(avatarColor),
          members, channelName: channelName.trim() || 'General',
          generateInvite: inviteLink || members.some((item) => item.pending) || inviteLink,
        },
      });
      await refreshBoot();
      setCreated(data);
      toast(`Team “${data.team.name}” created.`, 'success');
      onCreated?.(data.team);
    } catch (failure) { setError(errorText(failure, 'The team could not be created.')); }
    finally { setSaving(false); }
  };

  if (created) {
    return (
      <Modal open={open} onClose={onClose} title="Team ready" subtitle="Your new team and first channel are ready." size="sm" origin={origin}>
        <div className="team-success">
          <span className="reset-success-check" aria-hidden="true"><Icon name="Check" size={28} /></span>
          <p><strong>{created.team.name}</strong> is ready with #{created.team.channels?.[0]?.name || channelName || 'General'}.</p>
          {created.inviteUrl && <div className="team-success-link"><div className="input-shell"><input type="text" readOnly value={created.inviteUrl} onFocus={(event) => event.target.select()} /></div><CopyButton value={created.inviteUrl} label="Copy invite link" /></div>}
          <div className="dialog-actions"><Button variant="primary" onClick={() => { onClose?.(); }}>Done</Button></div>
        </div>
      </Modal>
    );
  }

  return (
    <Modal open={open} onClose={saving ? undefined : onClose} title="Create a team" subtitle={`Step ${step} of 3 · ${step === 1 ? 'Team details' : step === 2 ? 'Members' : 'First channel'}`} size="md" origin={origin}>
      <div className="step-dots" aria-hidden="true">{[1, 2, 3].map((n) => <span key={n} className={cx(n === step && 'is-active', n < step && 'is-done')} />)}</div>
      <form className="dialog-form" onSubmit={(event) => { event.preventDefault(); if (step < 3) next(); else create(); }} noValidate>
        {step === 1 && (
          <>
            <div className="field">
              <label className="field-label" htmlFor="team-name">Team name</label>
              <div className="input-shell"><Icon name="Users" size={17} /><input id="team-name" type="text" value={name} onChange={(event) => { setName(event.target.value); if (error) setError(''); }} placeholder="For example: Platform Operations" maxLength={80} autoFocus disabled={saving} /></div>
            </div>
            <div className="field">
              <label className="field-label" htmlFor="team-description">Description <span className="field-hint">Optional</span></label>
              <textarea id="team-description" className="textarea" rows={2} value={description} onChange={(event) => setDescription(event.target.value)} placeholder="What does this team work on?" maxLength={300} disabled={saving} />
            </div>
            <div className="field">
              <span className="field-label">Privacy</span>
              <Segmented label="Team privacy" value={privacy} onChange={setPrivacy} options={[{ value: 'private', label: 'Private', icon: 'Lock' }, { value: 'public', label: 'Public', icon: 'Globe' }]} />
              <p className="field-note">{privacy === 'private' ? 'Only invited people see this team.' : 'People with the team link can find this team.'}</p>
            </div>
            <div className="field">
              <span className="field-label">Avatar colour</span>
              <div className="color-row" role="radiogroup" aria-label="Avatar colour">
                {AVATAR_SWATCHES.map(({ token, label }) => (
                  <button key={token} type="button" role="radio" aria-checked={avatarColor === token} aria-label={`Colour ${label}`} className={cx('color-swatch', avatarColor === token && 'is-active')} style={{ background: `var(${token})` }} onClick={() => setAvatarColor(token)} />
                ))}
              </div>
            </div>
          </>
        )}
        {step === 2 && (
          <>
            <div className="field">
              <label className="field-label" htmlFor="team-member-email">Add member by email</label>
              <div className="inline-add">
                <div className="input-shell"><Icon name="UserPlus" size={17} /><input id="team-member-email" type="email" value={memberEmail} onChange={(event) => { setMemberEmail(event.target.value); if (error) setError(''); }} placeholder="name@company.com" disabled={saving} /></div>
                <select className="select" value={memberRole} onChange={(event) => setMemberRole(event.target.value)} aria-label="Role" disabled={saving}><option>Member</option><option>Owner</option></select>
                <Button type="button" variant="secondary" onClick={addMember}>Add</Button>
              </div>
            </div>
            {members.length > 0 && <ul className="member-list">{members.map((item) => <li key={item.email}><span><strong>{item.email}</strong><small>{item.role}</small></span><IconButton label={`Delete ${item.email}`} onClick={() => setMembers((items) => items.filter((m) => m.email !== item.email))}><Icon name="X" size={15} /></IconButton></li>)}</ul>}
            <label className="ret-toggle-row"><span><strong>Also create an invite link</strong><small>Share one link so other people can join as Members.</small></span><input type="checkbox" checked={inviteLink} onChange={(event) => setInviteLink(event.target.checked)} className="admin-toggle" /></label>
          </>
        )}
        {step === 3 && (
          <>
            <div className="field">
              <label className="field-label" htmlFor="team-first-channel">First channel</label>
              <div className="input-shell"><Icon name="Hash" size={17} /><input id="team-first-channel" type="text" value={channelName} onChange={(event) => setChannelName(event.target.value)} placeholder="General" maxLength={80} autoFocus disabled={saving} /></div>
              <p className="field-note">Default is General. You can add more channels later.</p>
            </div>
            <div className="team-summary glass-inset">
              <div><strong>{name}</strong><span>{privacy === 'private' ? 'Private' : 'Public'} team</span></div>
              <div><span>First channel</span><strong>#{channelName.trim() || 'General'}</strong></div>
              <div><span>Members</span><strong>{1 + members.length}{inviteLink ? ' + invite link' : ''}</strong></div>
            </div>
          </>
        )}
        {error && <div className="form-error" role="alert"><span>{error}</span></div>}
        <div className="dialog-actions">
          {step > 1 ? <Button type="button" variant="secondary" onClick={() => setStep((n) => n - 1)} disabled={saving}>Back</Button> : <Button type="button" variant="secondary" onClick={onClose} disabled={saving}>Cancel</Button>}
          <Button type="submit" variant="primary" icon={step === 3 ? 'Check' : undefined} loading={saving} disabled={step === 1 && !name.trim()}>{step < 3 ? 'Next' : 'Create team'}</Button>
        </div>
      </form>
    </Modal>
  );
}

// ---------------------------------------------------------------------------
// Channel creation
// ---------------------------------------------------------------------------

export function CreateChannelDialog({ open, onClose, onCreated, initialTeamId = '', origin = null }) {
  const { teams, refreshBoot } = useApp();
  const { toast } = useToast();
  const [teamId, setTeamId] = useState('');
  const [name, setName] = useState('');
  const [description, setDescription] = useState('');
  const [visibility, setVisibility] = useState('public');
  const [postPermission, setPostPermission] = useState('everyone');
  const [createWorkflow, setCreateWorkflow] = useState(false);
  const [error, setError] = useState('');
  const [saving, setSaving] = useState(false);
  const [workflowUrl, setWorkflowUrl] = useState('');
  const teamsRef = useRef(teams);
  teamsRef.current = teams;

  useEffect(() => {
    if (!open) return;
    const currentTeams = teamsRef.current;
    const preferred = currentTeams.find((team) => team.id === initialTeamId) || currentTeams[0];
    setTeamId(preferred?.id || '');
    setName(''); setDescription(''); setVisibility('public'); setPostPermission('everyone'); setCreateWorkflow(false);
    setError(''); setSaving(false); setWorkflowUrl('');
  }, [open, initialTeamId]);

  const teamOptions = teams.map((team) => ({ value: team.id, label: team.name, sublabel: team.role }));
  const selectedTeam = teams.find((team) => team.id === teamId);
  const canCreate = !selectedTeam || selectedTeam.role === 'Owner';

  const submit = async (event) => {
    event.preventDefault();
    const clean = name.trim().replace(/^#+/, '');
    if (!clean) { setError('Enter a channel name.'); return; }
    if (!teamId) { setError('Choose a team.'); return; }
    if (!canCreate) { setError('Only team Owners and admins can create channels.'); return; }
    if (saving) return;
    setSaving(true); setError('');
    try {
      const data = await api('/channels', { method: 'POST', body: { teamId, name: clean, description, visibility, postPermission, createWorkflow } });
      await refreshBoot();
      toast(`#${data.channel.name} created.`, 'success');
      onCreated?.(data.channel);
      if (data.workflow?.url) {
        setWorkflowUrl(data.workflow.url);
      } else {
        onClose?.();
      }
    } catch (failure) { setError(errorText(failure, 'The channel could not be created.')); }
    finally { setSaving(false); }
  };

  if (workflowUrl) {
    return (
      <Modal open={open} onClose={onClose} title="Channel ready" subtitle="Your webhook workflow is active. Copy the private URL into your alert tool." size="md" origin={origin}>
        <div className="dialog-form">
          <div className="field"><label className="field-label" htmlFor="new-webhook-url">Webhook URL</label><div className="input-shell"><Icon name="Code2" size={17} /><input id="new-webhook-url" type="text" readOnly value={workflowUrl} onFocus={(event) => event.target.select()} /></div></div>
          <div className="dialog-actions"><CopyButton value={workflowUrl} label="Copy webhook URL" /><Button variant="primary" onClick={onClose}>Done</Button></div>
        </div>
      </Modal>
    );
  }

  return (
    <Modal open={open} onClose={saving ? undefined : onClose} title="Create a channel" subtitle="A place for one stream of work and its alerts." size="md" origin={origin}>
      <form className="dialog-form" onSubmit={submit} noValidate>
        <SearchSelect id="channel-team" label="Team" value={teamId} onChange={(value) => { setTeamId(value); setError(''); }} options={teamOptions} placeholder="Choose a team" searchPlaceholder="Search teams…" disabled={saving} />
        <div className="field">
          <label className="field-label" htmlFor="channel-name">Channel name</label>
          <div className="input-shell"><Icon name="Hash" size={17} /><input id="channel-name" type="text" value={name} onChange={(event) => { setName(event.target.value); if (error) setError(''); }} placeholder="alerts-prod" maxLength={80} autoFocus disabled={saving} /></div>
        </div>
        <div className="field">
          <label className="field-label" htmlFor="channel-description">Description <span className="field-hint">Optional</span></label>
          <textarea id="channel-description" className="textarea" value={description} onChange={(event) => setDescription(event.target.value)} placeholder="What belongs in this channel?" rows={2} maxLength={300} disabled={saving} />
        </div>
        <div className="field">
          <span className="field-label">Privacy</span>
          <Segmented label="Channel privacy" value={visibility} onChange={setVisibility} options={[{ value: 'public', label: 'Standard', icon: 'Globe' }, { value: 'private', label: 'Private', icon: 'Lock' }]} />
          <p className="field-note">{visibility === 'public' ? 'Everyone in the team can open a standard channel.' : 'Only the people you add can open a private channel.'}</p>
        </div>
        <div className="field">
          <span className="field-label">Who can post</span>
          <Segmented label="Who can post" value={postPermission} onChange={setPostPermission} options={[{ value: 'everyone', label: 'Everyone' }, { value: 'owners', label: 'Owners only' }]} />
        </div>
        <label className="ret-toggle-row">
          <span><strong>Create a webhook workflow for this channel</strong><small>Creates “Send webhook alerts to a channel” and shows its private link.</small></span>
          <input type="checkbox" checked={createWorkflow} onChange={(event) => setCreateWorkflow(event.target.checked)} className="admin-toggle" disabled={saving} />
        </label>
        {error && <div className="form-error" role="alert"><span>{error}</span></div>}
        <div className="dialog-actions">
          <Button type="button" variant="secondary" onClick={onClose} disabled={saving}>Cancel</Button>
          <Button type="submit" variant="primary" icon='Check' loading={saving} disabled={!name.trim() || !teamId || !canCreate}>Create channel</Button>
        </div>
      </form>
    </Modal>
  );
}

// ---------------------------------------------------------------------------
// Manage channel
// ---------------------------------------------------------------------------

export function ManageChannelDialog({ open, onClose, channel, onChanged, onDeleted, origin = null }) {
  const { user, refreshBoot } = useApp();
  const { toast } = useToast();
  const [name, setName] = useState('');
  const [description, setDescription] = useState('');
  const [members, setMembers] = useState([]);
  const [membersLoading, setMembersLoading] = useState(false);
  const [membersError, setMembersError] = useState('');
  const [togglingId, setTogglingId] = useState('');
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState('');
  const [confirmDelete, setConfirmDelete] = useState(false);
  const [deleting, setDeleting] = useState(false);
  const [confirmOrigin, setConfirmOrigin] = useState(null);
  const channelId = channel?.id || '';

  useEffect(() => {
    if (!open || !channel) return;
    setName(channel.name);
    setDescription(channel.description || '');
    setError('');
    setSaving(false);
    setConfirmDelete(false);
    setMembers([]);
    setMembersError('');
    if (channel.isManager) {
      let active = true;
      setMembersLoading(true);
      api(`/channels/${channel.id}/members`)
        .then((data) => { if (active) setMembers(data.members || []); })
        .catch((failure) => { if (active) setMembersError(errorText(failure, 'Could not load channel members.')); })
        .finally(() => { if (active) setMembersLoading(false); });
      return () => { active = false; };
    }
    setMembersLoading(false);
    return undefined;
  }, [open, channelId]); // eslint-disable-line react-hooks/exhaustive-deps

  if (!channel) return null;
  const canManage = channel.isManager;
  const isPrivate = channel.visibility === 'private';

  const save = async (event) => {
    event.preventDefault();
    if (!canManage) return;
    const clean = name.trim().replace(/^#+/, '');
    if (!clean) { setError('Enter a channel name.'); return; }
    if (saving) return;
    setSaving(true);
    setError('');
    try {
      await api(`/channels/${channel.id}`, { method: 'PATCH', body: { name: clean, description } });
      await refreshBoot();
      toast('Channel changes saved.', 'success');
      onChanged?.();
      onClose?.();
    } catch (failure) {
      setError(errorText(failure, 'The channel could not be updated.'));
    } finally {
      setSaving(false);
    }
  };

  const toggleMember = async (member) => {
    if (togglingId) return;
    setTogglingId(member.id);
    setMembersError('');
    try {
      if (member.inChannel) {
        await api(`/channels/${channel.id}/members/${member.id}`, { method: 'DELETE' });
      } else {
        await api(`/channels/${channel.id}/members`, { method: 'POST', body: { userId: member.id } });
      }
      setMembers((items) => items.map((item) => (item.id === member.id ? { ...item, inChannel: member.inChannel ? 0 : 1 } : item)));
      await refreshBoot();
      onChanged?.();
      toast(member.inChannel ? `${member.name} was removed from #${name.trim() || channel.name}.` : `${member.name} was added to #${name.trim() || channel.name}.`, 'success');
    } catch (failure) {
      setMembersError(errorText(failure, 'Could not change channel membership.'));
    } finally {
      setTogglingId('');
    }
  };

  const handleDelete = async () => {
    if (deleting) return;
    setDeleting(true);
    try {
      await api(`/channels/${channel.id}`, { method: 'DELETE' });
      setConfirmDelete(false);
      toast(`#${channel.name} was deleted. Its workflows and alerts were removed.`, 'success');
      onDeleted?.(channel);
    } catch (failure) {
      toast(errorText(failure, 'The channel could not be deleted.'), 'error');
    } finally {
      setDeleting(false);
    }
  };

  return (
    <>
      <Modal open={open} onClose={onClose} title="Manage channel" subtitle={`#${channel.name}`} size="md" origin={origin}>
        <div className="manage-channel">
          {!canManage && (
            <div className="notice-box" role="note">
              <strong>You can view this channel, but not manage it.</strong>
              <p>Only the channel creator or a team Owner can rename, delete or change members.</p>
            </div>
          )}

          <form className="dialog-form" onSubmit={save} noValidate>
            <div className="field">
              <label className="field-label" htmlFor="manage-channel-name">Channel name</label>
              <div className="input-shell">
                <Icon name="Hash" size={17} />
                <input
                  id="manage-channel-name"
                  type="text"
                  value={name}
                  onChange={(event) => { setName(event.target.value); if (error) setError(''); }}
                  maxLength={80}
                  disabled={!canManage || saving}
               />
              </div>
            </div>
            <div className="field">
              <label className="field-label" htmlFor="manage-channel-desc">Description</label>
              <textarea
                id="manage-channel-desc"
                className="textarea"
                value={description}
                onChange={(event) => setDescription(event.target.value)}
                rows={2}
                maxLength={300}
                placeholder="What belongs in this channel?"
                disabled={!canManage || saving}
             />
            </div>
            <div className="manage-meta">
              <span className={cx('channel-vis', isPrivate ? 'is-private' : 'is-public')}>
                {isPrivate ? <Icon name="Lock" size={13} /> : <Icon name="Globe" size={13} />}
                {isPrivate ? 'Private channel' : 'Public channel'}
              </span>
              <span>Created by a team member</span>
            </div>
            {error && <div className="form-error" role="alert"><span>{error}</span></div>}
            {canManage && (
              <div className="dialog-actions">
                <Button variant="secondary" onClick={onClose} disabled={saving}>Cancel</Button>
                <Button type="submit" variant="primary" icon='Check' loading={saving} disabled={!name.trim()}>Save changes</Button>
              </div>
            )}
          </form>

          <section className="manage-section" aria-labelledby="manage-members-title">
            <h3 id="manage-members-title"><Icon name="Users" size={16} /> Members</h3>
            {!isPrivate ? (
              <p className="manage-note">Public channel — everyone in the team can open it and see its alerts.</p>
            ) : !canManage ? (
              <p className="manage-note">Only the channel creator or a team Owner can see and change members of a private channel.</p>
            ) : membersLoading ? (
              <div className="hub-loading" role="status"><Spinner size={16} /> Loading members…</div>
            ) : (
              <>
                <p className="manage-note">Choose who can open this private channel. The creator cannot be removed.</p>
                {membersError && <div className="form-error" role="alert"><span>{membersError}</span></div>}
                <ul className="member-toggle-list">
                  {members.map((member) => {
                    const locked = member.id === channel.createdBy || member.id === user?.id;
                    return (
                      <li key={member.id} className="member-toggle-row">
                        <span className="member-toggle-main">
                          <strong>{member.name}{member.id === user?.id ? ' (you)' : ''}</strong>
                          <span>{member.email}</span>
                        </span>
                        <span className="member-role-tag">{member.teamRole}</span>
                        <button
                          type="button"
                          role="switch"
                          aria-checked={!!member.inChannel}
                          aria-label={`${member.inChannel ? 'Remove' : 'Add'} ${member.name} ${member.inChannel ? 'from' : 'to'} this private channel`}
                          className={cx('switch', member.inChannel && 'is-on')}
                          onClick={() => toggleMember(member)}
                          disabled={locked || !!togglingId}
                          title={locked ? (member.id === channel.createdBy ? 'The channel creator cannot be removed.' : 'You cannot remove yourself.') : undefined}
                        >
                          <span className="switch-thumb" aria-hidden="true">
                            {togglingId === member.id ? <Spinner size={11} /> : member.inChannel ? <Icon name="Check" size={12} /> : <Icon name="Plus" size={12} />}
                          </span>
                        </button>
                      </li>
                    );
                  })}
                </ul>
              </>
            )}
          </section>

          {canManage && (
            <section className="manage-section danger-zone" aria-labelledby="manage-danger-title">
              <h3 id="manage-danger-title"><Icon name="AlertTriangle" size={16} /> Delete channel</h3>
              <p className="manage-note">Deleting the channel removes its alerts and workflows. Their webhook URLs stop working right away. This cannot be undone.</p>
              <Button
                variant="danger"
                icon='Trash2'
                onClick={(event) => { setConfirmOrigin(pointerOrigin(event)); setConfirmDelete(true); }}
              >
                Delete channel
              </Button>
            </section>
          )}
        </div>
      </Modal>

      <ConfirmDialog
        open={confirmDelete}
        title={`Delete #${channel.name}?`}
        message="This removes every alert and every workflow in the channel. Webhook URLs for its workflows stop working immediately. This cannot be undone."
        confirmLabel="Delete channel"
        onCancel={() => setConfirmDelete(false)}
        onConfirm={handleDelete}
        loading={deleting}
        origin={confirmOrigin}
     />
    </>
  );
}

// ---------------------------------------------------------------------------
// Snippets + test alert
// ---------------------------------------------------------------------------

function shellQuote(value) {
  return `'${String(value).replace(/'/g, "'\\''")}'`;
}

function powershellDoubleQuote(value) {
  return `"${String(value).replace(/`/g, '``').replace(/"/g, '`"').replace(/\$/g, '`$')}"`;
}

function buildSnippets(url, channelName) {
  const sample = JSON.stringify({ text: `Deployment finished on #${channelName || 'alerts'}` });
  const curl = [
    `curl -X POST ${shellQuote(url)} \\`,
    '  -H "Content-Type: application/json" \\',
    `  -d ${shellQuote(sample)}`,
  ].join('\n');

  const powershell = [
    `$url = ${powershellDoubleQuote(url)}`,
    `$body = ${powershellDoubleQuote(sample)}`,
    '$response = Invoke-WebRequest -Method Post -Uri $url -ContentType "application/json" -Body $body',
    'Write-Output "$($response.StatusCode) $($response.Content)"',
  ].join('\n');

  const python = [
    'import json',
    'import urllib.request',
    '',
    `url = ${JSON.stringify(url)}`,
    `payload = json.dumps({"text": ${JSON.stringify(`Deployment finished on #${channelName || 'alerts'}`)}}).encode("utf-8")`,
    'request = urllib.request.Request(',
    '    url,',
    '    data=payload,',
    '    headers={"Content-Type": "application/json"},',
    '    method="POST",',
    ')',
    'with urllib.request.urlopen(request, timeout=15) as response:',
    '    print(response.status, response.read().decode("utf-8"))',
  ].join('\n');

  return { curl, powershell, python };
}

export function SnippetsDialog({
  open, onClose, channel, workflows = [], workflowsLoading = false, onSendTest, sendingTest = false,
  testRun = null, onOpenWorkflows, origin = null,
}) {
  const [tab, setTab] = useState('curl');
  const [selectedId, setSelectedId] = useState('');

  const urlWorkflows = useMemo(() => workflows.filter((workflow) => workflow.url), [workflows]);
  const workflowKey = urlWorkflows.map((workflow) => `${workflow.id}:${workflow.active ? 1 : 0}:${workflow.url}`).join('|');

  useEffect(() => {
    if (!open) return;
    setTab('curl');
    const preferred = urlWorkflows.find((workflow) => workflow.active) || urlWorkflows[0];
    setSelectedId(preferred?.id || '');
  }, [open, workflowKey]); // eslint-disable-line react-hooks/exhaustive-deps

  const selected = urlWorkflows.find((workflow) => workflow.id === selectedId) || urlWorkflows[0];
  const snippets = selected ? buildSnippets(selected.url, channel?.name) : null;
  const code = snippets ? snippets[tab] : '';
  const testSteps = testRun ? [
    { key: 'request', label: 'Test request sent', state: testRun.phase === 'running' ? 'run' : 'ok' },
    {
      key: 'workflow',
      label: 'Active workflow checked',
      state: testRun.phase === 'running' ? 'wait' : testRun.phase === 'ok' ? 'ok' : 'fail',
      detail: testRun.error || '',
    },
    {
      key: 'alert',
      label: `Alert posted to #${channel?.name || 'channel'}`,
      state: testRun.phase === 'ok' && testRun.alert ? 'ok' : 'wait',
    },
  ] : [];
  const tabLabel = { curl: 'curl', powershell: 'PowerShell', python: 'Python' }[tab];

  return (
    <Modal open={open} onClose={onClose} title="Send alerts to this channel" subtitle={channel ? `#${channel.name}` : ''} size="lg" origin={origin}>
      <div className="snippets">
        {workflowsLoading ? (
          <div className="hub-loading" role="status"><Spinner size={18} /> Loading your webhook URL…</div>
        ) : !selected ? (
          <div className="snippets-empty">
            <span className="snippets-empty-icon"><Icon name="Workflow" size={24} /></span>
            <h3>No webhook URL for this channel yet</h3>
            <p>Set up a workflow for this channel. Then you get a private URL, ready-to-run snippets, and a test alert button.</p>
            <Button variant="primary" icon='Workflow' onClick={onOpenWorkflows}>Set up workflow</Button>
          </div>
        ) : (
          <>
            <div className="snippets-url-box">
              <div className="snippets-url-head">
                <span className="field-label"><Icon name="Link2" size={14} /> Workflow</span>
                <span className="owner-tag">Owners only</span>
              </div>
              <div className="wh-url-row">
                <code className="wh-url">{selected.url}</code>
                <CopyButton value={selected.url} label="Copy webhook link" copiedLabel="Copied to clipboard" variant="primary" size="md" />
              </div>
              {urlWorkflows.length > 1 && (
                <label className="snippets-select-label">
                  <span className="field-label">Snippet workflow</span>
                  <select className="native-select" value={selected.id} onChange={(event) => setSelectedId(event.target.value)}>
                    {urlWorkflows.map((workflow) => (
                      <option key={workflow.id} value={workflow.id}>{workflow.name}{workflow.active ? '' : ' (off)'}</option>
                    ))}
                  </select>
                </label>
              )}
            </div>

            <div className="snippets-code-head">
              <Segmented
                label="Snippet language"
                value={tab}
                onChange={setTab}
                options={[
                  { value: 'curl', label: 'curl' },
                  { value: 'powershell', label: 'PowerShell' },
                  { value: 'python', label: 'Python' },
                ]}
             />
              <CopyButton value={code} label="Copy snippet" copiedLabel="Copied to clipboard" variant="secondary" />
            </div>
            <pre className="code-block snippet-code" tabIndex={0} aria-label={`${tabLabel} snippet`} data-testid={`snippet-${tab}`}>{code}</pre>
            <p className="field-note">
              Replace the sample text with your alert JSON. A successful POST returns HTTP 202. Keep this URL private.
            </p>
            {(selected.active === false) && (
              <div className="notice-box" role="note">
                <strong>This workflow is turned off.</strong>
                <p>Turn it on before you send alerts, or the webhook returns HTTP 403.</p>
              </div>
            )}
          </>
        )}
        {testRun && (
          <div className="run-report test-run-report glass-inset" role="status" aria-live="polite">
            <div className="run-report-head">
              <div>
                <p className="run-report-title">Send test alert</p>
                <p className="run-report-sub">Live results from the test request.</p>
              </div>
            </div>
            <RunSteps label="Test alert steps" steps={testSteps} />
          </div>
        )}
        <div className="dialog-actions snippets-actions">
          <Button variant="secondary" onClick={onClose}>Close</Button>
          {selected && (
            <Button variant="primary" icon='Send' loading={sendingTest} onClick={onSendTest} disabled={!selected.active}>
              Send test alert
            </Button>
          )}
        </div>
      </div>
    </Modal>
  );
}
