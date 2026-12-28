import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { api } from '../lib/api.js';
import { on } from '../lib/bus.js';
import { useApp } from '../lib/auth.jsx';
import { useToast } from '../lib/context.jsx';
import {
  cx, errorText, formatDateTime, formatRelative, plural, pointerOrigin, prettyPayload, sourceLabel,
} from '../lib/utils.js';
import { Icon } from './Icon.jsx';
import {
  Button, ConfirmDialog, CopyButton, IconButton, Modal, RunSteps, SearchSelect, Spinner,
} from './ui.jsx';
import StepFlowPanel from './StepFlow.jsx';
import AdaptiveCardView from './AdaptiveCardView.jsx';
import StatusMark from './ui/StatusMark.jsx';
import HoldButton from './ui/HoldButton.jsx';

const TEMPLATE_NAME = 'Send webhook alerts to a channel';

export function StatusPill({ active, large = false }) {
  return (
    <span className={cx('status-pill', active ? 'is-active' : 'is-off', large && 'is-large')}>
      <StatusMark
        status={active ? 'done' : 'cancelled'}
        label={active ? 'Active' : 'Off'}
        size={large ? 20 : 16}
        fontSize={large ? 14 : 13}
        strike={false}
      />
    </span>
  );
}

export function TemplateCard({ onUse, disabled, compact = false }) {
  return (
    <article className={cx('template-card glass-inset liquid-tilt', compact && 'is-compact')}>
      <div className="template-art" aria-hidden="true">
        <span className="template-art-webhook"><Icon name="Webhook" size={22} /></span>
        <span className="template-art-line"><i /><i /><i /></span>
        <span className="template-art-alert">
          <span className="ta-strip" />
          <span className="ta-body"><b>INC-1042</b><em>Triggered</em><i /></span>
        </span>
      </div>
      <div className="template-copy">
        <span className="eyebrow">Template</span>
        <h3>{TEMPLATE_NAME}</h3>
        <p>Accept JSON from any app, then post it as a live alert card in a channel you choose.</p>
        <div className="template-tags">
          <span>Adaptive Card</span><span>MessageCard</span><span>Plain JSON</span>
        </div>
        <Button
          variant="primary"
          size="sm"
          iconRight={!disabled ? 'ArrowRight' : undefined}
          onClick={onUse}
          disabled={disabled}
        >
          Use template
        </Button>
        {disabled && <p className="field-note">Only team Owners can set up workflows. Ask an Owner, or create your own team.</p>}
      </div>
    </article>
  );
}

// ---------------------------------------------------------------------------
// Setup form
// ---------------------------------------------------------------------------

export function WorkflowSetupForm({ mode = 'create', initial = {}, onBack, onSaved, onCancel }) {
  const [options, setOptions] = useState({ teams: [], channelsByTeam: {} });
  const [loadingOptions, setLoadingOptions] = useState(true);
  const [optionsError, setOptionsError] = useState('');
  const [teamId, setTeamId] = useState(initial.teamId || '');
  const [channelId, setChannelId] = useState(initial.channelId || '');
  const [name, setName] = useState(initial.name ?? (mode === 'create' ? TEMPLATE_NAME : ''));
  const [error, setError] = useState('');
  const [saving] = useState(false);
  const [saveFlow, setSaveFlow] = useState(null);
  const saveSeq = useRef(0);
  const saveResultRef = useRef(null);
  const refocusSaveRef = useRef(false);

  useEffect(() => {
    if (saveFlow || !refocusSaveRef.current) return;
    refocusSaveRef.current = false;
    document.getElementById('wf-save-btn')?.focus?.({ preventScroll: true });
  }, [saveFlow]);

  useEffect(() => {
    let active = true;
    setLoadingOptions(true);
    setOptionsError('');
    api('/workflows/setup-options')
      .then((data) => { if (active) setOptions({ teams: data.teams || [], channelsByTeam: data.channelsByTeam || {} }); })
      .catch((failure) => { if (active) setOptionsError(errorText(failure, 'Could not load teams and channels.')); })
      .finally(() => { if (active) setLoadingOptions(false); });
    return () => { active = false; };
  }, []);

  const teamOptions = useMemo(
    () => options.teams.map((team) => ({ value: team.id, label: team.name, sublabel: 'Team' })),
    [options.teams],
  );
  const channelList = options.channelsByTeam[teamId] || [];
  const channelOptions = useMemo(
    () => channelList.map((channel) => ({
      value: channel.id,
      label: channel.name,
      sublabel: channel.visibility === 'private' ? 'Private channel' : 'Public channel',
    })),
    [channelList],
  );

  useEffect(() => {
    if (loadingOptions || optionsError || !teamId) return;
    if (channelId && !channelList.some((channel) => channel.id === channelId)) {
      setChannelId('');
    }
  }, [loadingOptions, optionsError, teamId, channelId, channelList]);

  const selectedTeam = options.teams.find((team) => team.id === teamId);
  const selectedChannel = channelList.find((channel) => channel.id === channelId);
  const saveDisabled = saving || loadingOptions || !teamId || !channelId || !selectedTeam || !selectedChannel;

  const handleTeamChange = (value) => {
    setTeamId(value);
    const nextChannels = options.channelsByTeam[value] || [];
    if (!nextChannels.some((channel) => channel.id === channelId)) setChannelId('');
    setError('');
  };

  const handleSubmit = (event) => {
    event.preventDefault();
    if (saveDisabled) return;
    setError('');
    const submitBtn = event.currentTarget.querySelector('button[type="submit"]');
    const rect = submitBtn?.getBoundingClientRect?.();
    const originPoint = rect && (rect.width || rect.height || rect.left || rect.top)
      ? { x: rect.left + rect.width / 2, y: rect.top + rect.height / 2 }
      : null;
    const payload = { teamId, channelId, name: name.trim() || TEMPLATE_NAME };
    const id = ++saveSeq.current;
    saveResultRef.current = null;
    setSaveFlow({
      id,
      originPoint,
      steps: [
        {
          key: 'checked',
          label: 'Team and channel checked',
          run: async (signal) => {
            const data = await api('/workflows/setup-options', { signal });
            const teams = data?.teams || [];
            const channels = data?.channelsByTeam?.[teamId] || [];
            if (!teams.some((team) => team.id === teamId) || !channels.some((channel) => channel.id === channelId)) {
              throw new Error('The selected team or channel is no longer available.');
            }
            return data;
          },
        },
        {
          key: 'saved',
          label: mode === 'edit' ? 'Changes saved' : 'Workflow saved and active',
          run: async (signal) => {
            const result = mode === 'edit' && initial.workflowId
              ? await api(`/workflows/${initial.workflowId}`, { method: 'PATCH', body: payload, signal })
              : await api('/workflows', { method: 'POST', body: payload, signal });
            if (!result?.workflow) throw new Error('The workflow was not saved.');
            saveResultRef.current = result.workflow;
            return result;
          },
        },
      ],
    });
  };

  const handleBack = () => {
    if (onBack) onBack();
    else if (onCancel) onCancel();
  };

  if (saveFlow) {
    return (
      <StepFlowPanel
        key={saveFlow.id}
        title={mode === 'edit' ? 'Edit workflow' : 'Create workflow'}
        subtitle={mode === 'edit' ? 'Saving your workflow changes.' : 'Saving the workflow to your channel.'}
        steps={saveFlow.steps}
        originPoint={saveFlow.originPoint}
        className="wf-save-panel"
        closeLabel="Close workflow progress"
        onClose={() => {
          const saved = saveResultRef.current;
          saveResultRef.current = null;
          setSaveFlow(null);
          if (saved) onSaved?.(saved, mode);
          else refocusSaveRef.current = true;
        }}
      />
    );
  }

  return (
    <form className="wf-form" onSubmit={handleSubmit} noValidate>
      <div className="wf-form-intro">
        <span className="wf-form-icon"><Icon name="Webhook" size={20} /></span>
        <div>
          <h3>{mode === 'edit' ? 'Edit this workflow' : TEMPLATE_NAME}</h3>
          <p>{mode === 'edit'
            ? 'Change its name, or move it to another team and channel. The webhook URL stays the same.'
            : 'Choose the team and channel that should receive the alerts. You can change this later.'}</p>
        </div>
      </div>

      {loadingOptions ? (
        <div className="wf-options-loading" role="status"><Spinner size={18} /> Loading teams and channels…</div>
      ) : optionsError ? (
        <div className="form-error" role="alert"><span>{optionsError}</span></div>
      ) : options.teams.length === 0 ? (
        <div className="notice-box" role="note">
          <strong>You need a team where you are an Owner.</strong>
          <p>Create a team first, then come back to set up the workflow.</p>
        </div>
      ) : (
        <>
          <div className="field">
            <label className="field-label" htmlFor="wf-name">Workflow name</label>
            <div className="input-shell input-plain">
              <input
                id="wf-name"
                name="workflow-name"
                type="text"
                value={name}
                onChange={(event) => { setName(event.target.value); if (error) setError(''); }}
                placeholder={TEMPLATE_NAME}
                maxLength={80}
                disabled={saving}
             />
            </div>
            <p className="field-note">Shown above each alert as “{name.trim() || TEMPLATE_NAME} via Workflows”.</p>
          </div>

          <div className="wf-select-grid">
            <SearchSelect
              id="wf-team"
              label="Team"
              value={teamId}
              onChange={handleTeamChange}
              options={teamOptions}
              placeholder="Choose a team"
              searchPlaceholder="Search teams…"
              disabled={saving}
              emptyText="No teams match."
           />
            <SearchSelect
              id="wf-channel"
              label="Channel"
              value={channelId}
              onChange={(value) => { setChannelId(value); setError(''); }}
              options={channelOptions}
              placeholder={teamId ? 'Choose a channel' : 'Choose a team first'}
              searchPlaceholder="Search channels…"
              disabled={saving || !teamId}
              emptyText={teamId ? 'This team has no channels you can open. Create one first.' : 'Choose a team first.'}
              note={teamId && !loadingOptions && channelOptions.length === 0 ? 'No channels are available in this team. Create a channel first.' : ''}
           />
          </div>
        </>
      )}

      <RunSteps
        className="setup-steps"
        label="Workflow setup progress"
        steps={[
          { key: 'team', label: 'Team selected', state: teamId ? 'ok' : loadingOptions ? 'run' : 'wait' },
          { key: 'channel', label: 'Channel selected', state: channelId ? 'ok' : teamId ? 'run' : 'wait' },
          {
            key: 'ready',
            label: mode === 'edit' ? 'Changes saved' : 'Workflow saved and active',
            state: saving ? 'run' : error ? 'fail' : 'wait',
          },
        ]}
     />

      {error && <div className="form-error" role="alert"><span>{error}</span></div>}

      <div className="wf-form-actions">
        <Button variant="secondary" icon='ArrowLeft' onClick={handleBack} disabled={saving}>
          Back
        </Button>
        <Button
          id="wf-save-btn"
          type="submit"
          variant="primary"
          icon='Check'
          disabled={saveDisabled}
          loading={saving}
        >
          Save
        </Button>
      </div>
    </form>
  );
}

export function WorkflowSetupDialog({ open, mode = 'create', initial = {}, onClose, onSaved, origin = null }) {
  return (
    <Modal
      open={open}
      onClose={onClose}
      title={mode === 'edit' ? 'Edit workflow' : 'Set up workflow'}
      subtitle="Send webhook alerts to a channel"
      size="md"
      origin={origin}
    >
      {open && (
        <WorkflowSetupForm
          mode={mode}
          initial={initial}
          onBack={onClose}
          onCancel={onClose}
          onSaved={onSaved}
       />
      )}
    </Modal>
  );
}

// ---------------------------------------------------------------------------
// Run history + detail
// ---------------------------------------------------------------------------

function HttpBadge({ code }) {
  const tone = code >= 200 && code < 300 ? 'ok' : code >= 500 ? 'bad' : 'warn';
  return <span className={cx('http-badge', `http-${tone}`)}>HTTP {code}</span>;
}

function RunRow({ run, canManage, channelName, onResubmit, resubmitting }) {
  const [open, setOpen] = useState(false);
  const [origin, setOrigin] = useState(null);
  const hasError = Boolean(run.error);

  return (
    <div className={cx('run-row', open && 'is-open')}>
      <button
        type="button"
        className="run-summary"
        onClick={(event) => { setOrigin(pointerOrigin(event)); setOpen((value) => !value); }}
        aria-expanded={open}
      >
        <span className="run-summary-main">
          <HttpBadge code={run.statusCode} />
          <span className="run-source">{sourceLabel(run.source)}</span>
          {hasError && <span className="run-error-preview">{run.error}</span>}
        </span>
        <span className="run-summary-side">
          <span className="run-time" title={formatDateTime(run.createdAt)}>{formatRelative(run.createdAt)}</span>
          <Icon name="ChevronRight" size={16} className={cx('run-chevron', open && 'is-open')} />
        </span>
      </button>

      {open && (
        <div className="run-detail">
          <RunSteps
            className="run-detail-steps"
            label="Run steps"
            steps={[
              { key: 'received', label: 'Webhook request received', state: 'ok' },
              {
                key: 'checked',
                label: 'Payload checked and card rendered',
                state: run.statusCode >= 200 && run.statusCode < 300 && !hasError ? 'ok' : 'fail',
                detail: hasError ? run.error : `HTTP ${run.statusCode}${run.card ? ' · card rendered' : ' · no card content'}`,
              },
              {
                key: 'posted',
                label: `Alert posted to #${channelName || 'channel'}`,
                state: run.statusCode >= 200 && run.statusCode < 300 && !hasError ? 'ok' : 'wait',
              },
            ]}
         />
          <div className="run-meta">
            <span><Icon name="Clock" size={13} /> {formatDateTime(run.createdAt)}</span>
            <span className="run-id">
              Run #{run.id}
              <CopyButton
                iconOnly
                value={String(run.id)}
                label="Copy run ID"
                copiedLabel="Run ID copied"
                variant="ghost"
                tooltip={false}
             />
            </span>
            {run.durationMs > 0 && <span>{run.durationMs} ms</span>}
          </div>
          {hasError && (
            <div className="run-error" role="note">
              <strong>Error</strong>
              <p>{run.error}</p>
            </div>
          )}
          <div className="run-grid">
            <div className="run-block">
              <h4><Icon name="FileJson" size={14} /> Payload</h4>
              <pre className="code-block" tabIndex={0}>{prettyPayload(run.payload)}</pre>
            </div>
            <div className="run-block">
              <h4><Icon name="LayoutGrid" size={14} /> Rendered card</h4>
              {run.card ? (
                <div className="run-card-preview">
                  <AdaptiveCardView card={run.card} ariaLabel="Rendered alert card from this run" />
                </div>
              ) : (
                <p className="run-empty">No card was rendered for this run.</p>
              )}
            </div>
          </div>
          {canManage && (
            <div className="run-actions">
              <CopyButton value={run.payload} label="Copy payload" copiedLabel="Payload copied to clipboard" variant="ghost" />
              {(run.statusCode >= 400 || hasError) && (
                <Button
                  variant="primary"
                  size="sm"
                  icon='RotateCw'
                  onClick={(event) => onResubmit(run, event, 'Retry delivery')}
                >
                  Retry delivery
                </Button>
              )}
              <Button
                variant="secondary"
                size="sm"
                icon='RotateCw'
                onClick={(event) => onResubmit(run, event, 'Resubmit')}
              >
                Resubmit
              </Button>
            </div>
          )}
        </div>
      )}
    </div>
  );
}

export function WorkflowDetail({ workflowId, initialWorkflow = null, onBack, onEdit, onDeleted, onOpenChannel }) {
  const { toast } = useToast();
  const [workflow, setWorkflow] = useState(initialWorkflow);
  const [runs, setRuns] = useState([]);
  const [runsHasMore, setRunsHasMore] = useState(false);
  const [loading, setLoading] = useState(!initialWorkflow);
  const [loadingRuns, setLoadingRuns] = useState(false);
  const [error, setError] = useState('');
  const [confirmDelete, setConfirmDelete] = useState(false);
  const [confirmRegenerate, setConfirmRegenerate] = useState(false);
  const [regeneratePassword, setRegeneratePassword] = useState('');
  const [rotateOpen, setRotateOpen] = useState(false);
  const [rotatePassword, setRotatePassword] = useState('');
  const [rotating, setRotating] = useState(false);
  const [ipText, setIpText] = useState('');
  const [ipDirty, setIpDirty] = useState(false);
  const [savingIps, setSavingIps] = useState(false);
  const [deleting, setDeleting] = useState(false);
  const [regenerating, setRegenerating] = useState(false);
  const [toggling, setToggling] = useState(false);
  const [resubmitFlow, setResubmitFlow] = useState(null);
  const resubmitSeq = useRef(0);
  const [dialogOrigin, setDialogOrigin] = useState(null);
  const [busyAction, setBusyAction] = useState('');
  const workflowRef = useRef(workflow);
  workflowRef.current = workflow;
  const runsRef = useRef(runs);
  runsRef.current = runs;

  const fetchDetail = useCallback(async ({ silent = false } = {}) => {
    if (!workflowId) return;
    if (!silent) setLoading((current) => (workflowRef.current ? current : true));
    try {
      const data = await api(`/workflows/${workflowId}`);
      setWorkflow((current) => (current?.signingSecret && current.id === data.workflow.id
        ? { ...data.workflow, signingSecret: current.signingSecret, signingHeader: current.signingHeader }
        : data.workflow));
      setRuns((current) => {
        // Keep already-loaded older runs when this is a silent refresh triggered by a live event.
        if (!silent) return data.runs;
        const freshIds = new Set(data.runs.map((run) => run.id));
        const lastFreshId = data.runs.length ? data.runs[data.runs.length - 1].id : Infinity;
        return [...data.runs, ...current.filter((run) => !freshIds.has(run.id) && run.id < lastFreshId)];
      });
      setRunsHasMore(silent && runsRef.current.length > data.runs.length ? true : data.runsHasMore);
      setError('');
    } catch (failure) {
      if (failure?.status === 404) {
        setError('This workflow was deleted or is no longer available.');
      } else {
        setError(errorText(failure, 'Could not load this workflow.'));
      }
    } finally {
      setLoading(false);
    }
  }, [workflowId]);

  useEffect(() => {
    setWorkflow(initialWorkflow || null);
    setRuns([]);
    setRunsHasMore(false);
    setError('');
    setLoading(!initialWorkflow);
    fetchDetail();
  }, [workflowId, initialWorkflow, fetchDetail]);

  useEffect(() => on('workflow.changed', (event) => {
    if (event?.workflowId === workflowId) fetchDetail({ silent: true }).catch(() => {});
  }), [workflowId, fetchDetail]);

  useEffect(() => {
    if (!initialWorkflow) return;
    setWorkflow((current) => (current ? current : initialWorkflow));
  }, [initialWorkflow]);

  useEffect(() => {
    if (!ipDirty) setIpText((workflow?.ipAllowlist || []).join('\n'));
  }, [workflow?.id, workflow?.ipAllowlist, ipDirty]);

  useEffect(() => {
    if (!workflowId) return;
    setIpDirty(false);
    setRegeneratePassword('');
    setRotatePassword('');
    setRotateOpen(false);
    setConfirmRegenerate(false);
  }, [workflowId]);

  const loadOlderRuns = async () => {
    if (loadingRuns || !runsHasMore || runs.length === 0) return;
    setLoadingRuns(true);
    try {
      const before = runs[runs.length - 1].id;
      const data = await api(`/workflows/${workflowId}?before=${before}`);
      const freshIds = new Set(data.runs.map((run) => run.id));
      setRuns((current) => [...current, ...data.runs.filter((run) => !freshIds.has(run.id))]);
      setRunsHasMore(data.runsHasMore);
    } catch (failure) {
      toast(errorText(failure, 'Could not load older runs.'), 'error');
    } finally {
      setLoadingRuns(false);
    }
  };

  const handleToggle = async () => {
    if (toggling || !workflow) return;
    setToggling(true);
    try {
      const data = await api(`/workflows/${workflow.id}/toggle`, { method: 'POST' });
      setWorkflow((current) => ({ ...current, ...data.workflow }));
      toast(data.workflow.active ? 'Workflow turned on. New alerts will arrive again.' : 'Workflow turned off. Its webhook now returns 403.', 'success');
    } catch (failure) {
      toast(errorText(failure, 'Could not change the workflow status.'), 'error');
    } finally {
      setToggling(false);
    }
  };

  const handleRegenerate = async () => {
    if (regenerating) return;
    if (!regeneratePassword) {
      toast('Enter your password to regenerate the webhook link.', 'error');
      return;
    }
    setRegenerating(true);
    try {
      const data = await api(`/workflows/${workflow.id}/regenerate`, { method: 'POST', body: { password: regeneratePassword } });
      setWorkflow((current) => ({ ...current, url: data.url }));
      setConfirmRegenerate(false);
      setRegeneratePassword('');
      toast('New webhook link ready. The old link no longer works.', 'success');
    } catch (failure) {
      toast(errorText(failure, 'Could not regenerate the webhook link.'), 'error');
    } finally {
      setRegenerating(false);
    }
  };

  const handleRotateSecret = async () => {
    if (rotating) return;
    if (!rotatePassword) {
      toast('Enter your password to rotate the signing secret.', 'error');
      return;
    }
    setRotating(true);
    try {
      const data = await api(`/workflows/${workflow.id}/signing-secret`, { method: 'POST', body: { password: rotatePassword } });
      setWorkflow((current) => ({ ...current, signingSecret: data.secret, signingHeader: data.header, requireSignature: true }));
      setRotateOpen(false);
      setRotatePassword('');
      toast('Signing secret rotated. Copy it now — it is shown once.', 'success');
    } catch (failure) {
      toast(errorText(failure, 'Could not rotate the signing secret.'), 'error');
    } finally {
      setRotating(false);
    }
  };

  const handleSaveIps = async () => {
    if (savingIps) return;
    setSavingIps(true);
    try {
      const ips = ipText.split(/[\s,]+/).map((item) => item.trim()).filter(Boolean);
      const data = await api(`/workflows/${workflow.id}/ip-allowlist`, { method: 'POST', body: { ips } });
      setWorkflow((current) => ({ ...current, ipAllowlist: data.ips }));
      setIpText((data.ips || []).join('\n'));
      setIpDirty(false);
      toast(data.ips.length ? `IP allow-list saved (${data.ips.length} entr${data.ips.length === 1 ? 'y' : 'ies'}).` : 'IP allow-list removed.', 'success');
    } catch (failure) {
      toast(errorText(failure, 'Could not save the IP allow-list.'), 'error');
    } finally {
      setSavingIps(false);
    }
  };

  const handleDelete = async () => {
    if (deleting || !workflow) return;
    setDeleting(true);
    try {
      await api(`/workflows/${workflow.id}`, { method: 'DELETE' });
      setConfirmDelete(false);
      toast('Workflow deleted. Its webhook URL no longer works.', 'success');
      onDeleted?.(workflow);
    } catch (failure) {
      toast(errorText(failure, 'Could not delete the workflow.'), 'error');
    } finally {
      setDeleting(false);
    }
  };

  const handleResubmit = (run, event, actionLabel = 'Resubmit') => {
    const triggerEl = event?.currentTarget || null;
    const base = `/workflows/${encodeURIComponent(workflow.id)}/runs/${encodeURIComponent(run.id)}/resubmit`;
    const id = ++resubmitSeq.current;
    const isRetry = actionLabel === 'Retry delivery';
    setResubmitFlow({
      id,
      triggerEl,
      title: isRetry ? 'Retry delivery' : 'Resubmit run',
      steps: [
        {
          key: 'request',
          label: isRetry ? 'Retry request sent' : 'Resubmit request sent',
          run: (signal) => api(`${base}?stage=request`, { method: 'POST', signal }),
        },
        {
          key: 'checked',
          label: 'Workflow and payload checked',
          run: (signal) => api(`${base}?stage=check`, { method: 'POST', signal }),
        },
        {
          key: 'posted',
          label: `Alert posted to #${workflow.channelName}`,
          run: async (signal) => {
            const result = await api(`${base}?stage=deliver`, { method: 'POST', signal });
            if (!result?.ok) throw new Error(result?.error || 'The run could not be resubmitted.');
            if (!result?.alert) throw new Error('The API returned no alert.');
            toast(result.alert?.status === 'triggered' ? 'Alert resubmitted to the channel.' : 'Run resubmitted.', 'success');
            await fetchDetail({ silent: true });
            return result;
          },
        },
      ],
    });
  };

  if (loading && !workflow) {
    return <div className="detail-loading" role="status"><Spinner size={20} /> Loading workflow…</div>;
  }
  if (error && !workflow) {
    return (
      <div className="detail-error" role="alert">
        <p>{error}</p>
        <Button variant="secondary" size="sm" onClick={() => fetchDetail()}>Try again</Button>
      </div>
    );
  }
  if (!workflow) return null;

  const canManage = Boolean(workflow.canManage && workflow.url);

  return (
    <div className="wd">
      {onBack && (
        <button type="button" className="wd-back" onClick={onBack}>
          <Icon name="ArrowLeft" size={16} /> Back to workflows
        </button>
      )}
      {error && <div className="form-error" role="alert"><span>{error}</span></div>}

      {resubmitFlow && (
        <StepFlowPanel
          key={resubmitFlow.id}
          title={resubmitFlow.title}
          subtitle="Live results from the delivery request."
          steps={resubmitFlow.steps}
          triggerEl={resubmitFlow.triggerEl}
          closeLabel={`Close ${resubmitFlow.title.toLowerCase()} results`}
          className="wd-resubmit-panel"
          onClose={() => setResubmitFlow((current) => (current?.id === resubmitFlow.id ? null : current))}
        />
      )}

      <div className="wd-head">
        <div className="wd-title-wrap">
          <span className="wd-icon"><Icon name="Workflow" size={20} /></span>
          <div>
            <h3 className="wd-title">{workflow.name}</h3>
            <p className="wd-meta">
              {workflow.teamName} <Icon name="ChevronRight" size={12} /> #{workflow.channelName}
              {onOpenChannel && (
                <button type="button" className="link-btn wd-open" onClick={() => onOpenChannel(workflow)}>
                  Open channel <Icon name="ExternalLink" size={12} />
                </button>
              )}
            </p>
          </div>
        </div>
        <StatusPill active={workflow.active} large />
      </div>

      <div className="wd-last-run">
        <Icon name="Clock" size={14} />
        <span>Last run: <strong>{workflow.lastRunAt ? formatDateTime(workflow.lastRunAt) : 'Never'}</strong></span>
      </div>

      <div className="wd-actions">
        {canManage && (
          <CopyButton
            value={workflow.url}
            label="Copy webhook link"
            copiedLabel="Copied to clipboard"
            variant="primary"
            size="md"
         />
        )}
        {canManage && (
          <>
            <Button variant="secondary" icon='Power' loading={toggling} onClick={handleToggle}>
              {workflow.active ? 'Turn off' : 'Turn on'}
            </Button>
            <Button variant="secondary" icon='Pencil' onClick={() => onEdit?.(workflow)}>Edit</Button>
            <Button
              variant="ghost"
              icon='Trash2'
              className="btn-danger-text"
              onClick={(event) => { setDialogOrigin(pointerOrigin(event)); setConfirmDelete(true); }}
            >
              Delete
            </Button>
          </>
        )}
      </div>

      {!canManage && (
        <div className="notice-box wd-owner-note" role="note">
          <strong>Webhook links are visible to team Owners only.</strong>
          <p>You can see this workflow and its run history. Ask a team Owner to copy the link, edit, or turn it off.</p>
        </div>
      )}

      {workflow.url && (
        <section className="wd-section wh-url-box" aria-labelledby="wh-url-title">
          <div className="wh-url-head">
            <h4 id="wh-url-title">Webhook URL</h4>
            <span className="owner-tag">Owners only</span>
          </div>
          <div className="wh-url-row">
            <code className="wh-url" data-testid="webhook-url">{workflow.url}</code>
            <CopyButton
              value={workflow.url}
              label="Copy webhook link"
              copiedLabel="Copied to clipboard"
              variant="secondary"
              size="md"
              className="wh-copy"
           />
          </div>
          <div className="wh-url-foot">
            <span>Anyone with this link can post alerts. Keep it private.</span>
            <Button
              variant="ghost"
              size="sm"
              icon='RefreshCw'
              onClick={(event) => { setDialogOrigin(pointerOrigin(event)); setRegeneratePassword(''); setConfirmRegenerate(true); }}
            >
              Regenerate link
            </Button>
          </div>
        </section>
      )}

      {canManage && (
        <section className="wd-section wh-security-box" aria-labelledby="wh-security-title">
          <div className="wh-url-head">
            <h4 id="wh-security-title"><Icon name="ShieldCheck" size={15} /> Webhook security</h4>
            <span className="owner-tag">Owners only</span>
          </div>
          <p className="how-note">
            Signature: <strong>{workflow.requireSignature ? 'Required' : 'Optional'}</strong>. FlowTeams signs the raw request body with HMAC-SHA256 and checks the <code>{workflow.signingHeader || 'x-flowteams-signature'}</code> header as <code>sha256=&lt;hex&gt;</code>. When a header is present it is always checked.
          </p>
          {workflow.signingSecret && (
            <div className="wh-secret-once" role="status">
              <strong>Signing secret — shown once</strong>
              <div className="wh-url-row">
                <code className="wh-url wh-secret-value" data-testid="signing-secret">{workflow.signingSecret}</code>
                <CopyButton value={workflow.signingSecret} label="Copy signing secret" copiedLabel="Copied to clipboard" variant="secondary" size="sm" className="wh-copy" />
              </div>
              <span>Copy it now. FlowTeams will not show it again; it is stored encrypted so the server can verify signatures.</span>
            </div>
          )}
          <div className="wh-url-foot">
            <span>Rotating replaces the old secret at once and turns on required signatures.</span>
            <Button variant="ghost" size="sm" icon="KeyRound" onClick={() => { setRotatePassword(''); setRotateOpen(true); }}>
              Rotate signing secret
            </Button>
          </div>
          <div className="wh-ip-box">
            <label htmlFor="wh-ip-list">IP allow-list (optional)</label>
            <textarea
              id="wh-ip-list"
              className="wh-ip-input"
              rows={3}
              value={ipText}
              onChange={(event) => { setIpText(event.target.value); setIpDirty(true); }}
              placeholder={'203.0.113.10\n198.51.100.0/24'}
              spellCheck="false"
              disabled={savingIps}
            />
            <div className="wh-url-foot">
              <span>One IP address or CIDR range per line. Leave empty to accept any IP. Requests from other IPs get a 403.</span>
              <Button variant="secondary" size="sm" icon="ShieldCheck" loading={savingIps} disabled={!ipDirty} onClick={handleSaveIps}>Save allow-list</Button>
            </div>
          </div>
        </section>
      )}

      <section className="wd-section how-box" aria-labelledby="how-title">
        <h4 id="how-title">How to run this workflow after setup</h4>
        <ul className="how-list">
          <li>
            <span className="how-chip">POST only</span>
            <span>Send an HTTP POST request to the webhook URL. Other methods get a 405 response.</span>
          </li>
          <li>
            <span className="how-chip">Adaptive Card or MessageCard</span>
            <span>Send either Teams card format. Plain text and any other JSON are shown as a fact list.</span>
          </li>
          <li>
            <span className="how-chip">Maximum 256 KB</span>
            <span>Keep each JSON body at or below 256 KB. Larger payloads get a 413 response.</span>
          </li>
        </ul>
        <p className="how-note">No FlowTeams sign-in is needed for the webhook. Errors return 400, 401, 403, 413 or 429 with a clear message.</p>
      </section>

      <section className="wd-section" aria-labelledby="runs-title">
        <div className="wd-section-head">
          <h4 id="runs-title"><Icon name="History" size={15} /> Run history</h4>
          <span className="muted-count">{plural(runs.length, 'run')} loaded</span>
        </div>
        {runs.length === 0 ? (
          <p className="run-empty">No runs yet. Send a test alert from the channel, or POST JSON to the webhook URL.</p>
        ) : (
          <div className="run-list">
            {runs.map((run) => (
              <RunRow
                key={run.id}
                run={run}
                canManage={canManage}
                channelName={workflow.channelName}
                onResubmit={handleResubmit}
                resubmitting={false}
             />
            ))}
          </div>
        )}
        {runsHasMore && (
          <div className="load-more-row">
            <Button variant="secondary" size="sm" loading={loadingRuns} onClick={loadOlderRuns}>Load older runs</Button>
          </div>
        )}
      </section>

      <ConfirmDialog
        open={confirmDelete}
        title="Delete this workflow?"
        message={`“${workflow.name}” will stop working right away. Its webhook URL will be rejected, and its run history will be removed. Alerts already in #${workflow.channelName} stay in the channel.`}
        confirmLabel="Delete workflow"
        onCancel={() => setConfirmDelete(false)}
        onConfirm={handleDelete}
        loading={deleting}
        origin={dialogOrigin}
     />
      <Modal open={confirmRegenerate} onClose={() => { if (!regenerating) { setConfirmRegenerate(false); setRegeneratePassword(''); } }} title="Regenerate the webhook link?" size="sm" origin={dialogOrigin}>
        <div className="dialog-form">
          <p className="ret-sheet-note">The current URL will stop working immediately. Copy the new URL into every app that sends alerts to this workflow. Confirm your identity first.</p>
          <label className="admin-field">
            <span>Your password</span>
            <input type="password" autoComplete="current-password" value={regeneratePassword} onChange={(event) => setRegeneratePassword(event.target.value)} placeholder="Enter your password" disabled={regenerating} maxLength={200} />
          </label>
          <div className="dialog-actions">
            <Button variant="secondary" onClick={() => { setConfirmRegenerate(false); setRegeneratePassword(''); }} disabled={regenerating}>Cancel</Button>
            <HoldButton size="md" holdTime={1000} doneLabel="Regenerated" backgroundColor="var(--glass-strong)" fillColor="var(--red)" textColor="var(--text)" fillTextColor="var(--white)" disabled={!regeneratePassword || regenerating} onHold={() => handleRegenerate()}>Regenerate link</HoldButton>
          </div>
        </div>
      </Modal>
      <Modal open={rotateOpen} onClose={() => { if (!rotating) { setRotateOpen(false); setRotatePassword(''); } }} title="Rotate the signing secret?" size="sm">
        <div className="dialog-form">
          <p className="ret-sheet-note">The old secret stops working immediately. The new secret is shown once — copy it into your sending app.</p>
          <label className="admin-field">
            <span>Your password</span>
            <input type="password" autoComplete="current-password" value={rotatePassword} onChange={(event) => setRotatePassword(event.target.value)} placeholder="Enter your password" disabled={rotating} maxLength={200} />
          </label>
          <div className="dialog-actions">
            <Button variant="secondary" onClick={() => { setRotateOpen(false); setRotatePassword(''); }} disabled={rotating}>Cancel</Button>
            <Button variant="primary" loading={rotating} disabled={!rotatePassword} onClick={handleRotateSecret}>Rotate secret</Button>
          </div>
        </div>
      </Modal>
    </div>
  );
}

export function WorkflowDetailDialog({ open, workflowId, initialWorkflow, onClose, onEdit, onDeleted, onOpenChannel, origin = null }) {
  return (
    <Modal open={open} onClose={onClose} title="Workflow details" size="lg" origin={origin}>
      {open && workflowId && (
        <WorkflowDetail
          workflowId={workflowId}
          initialWorkflow={initialWorkflow}
          onEdit={onEdit}
          onDeleted={onDeleted}
          onOpenChannel={onOpenChannel}
       />
      )}
    </Modal>
  );
}

// ---------------------------------------------------------------------------
// Dialog opened from a channel: search, template, your workflows, Workflows Home.
// ---------------------------------------------------------------------------

export function WorkflowsHubDialog({ open, onClose, channelId, channelName, channelTeamId = '', onNavigateWorkflows, onOpenChannel, origin = null }) {
  const { teams } = useApp();
  const { toast } = useToast();
  const [step, setStep] = useState('browse');
  const [query, setQuery] = useState('');
  const [workflows, setWorkflows] = useState([]);
  const [listLoading, setListLoading] = useState(false);
  const [listError, setListError] = useState('');
  const [selectedId, setSelectedId] = useState('');
  const [initialWorkflow, setInitialWorkflow] = useState(null);
  const [editWorkflow, setEditWorkflow] = useState(null);
  const [setupInitial, setSetupInitial] = useState(null);
  const canCreate = teams.some((team) => team.role === 'Owner');

  const loadWorkflows = useCallback(async () => {
    if (!channelId) return;
    setListLoading(true);
    setListError('');
    try {
      const data = await api(`/workflows?channelId=${encodeURIComponent(channelId)}`);
      setWorkflows(data.workflows || []);
    } catch (failure) {
      setListError(errorText(failure, 'Could not load workflows for this channel.'));
    } finally {
      setListLoading(false);
    }
  }, [channelId]);

  useEffect(() => {
    if (!open) return;
    setStep('browse');
    setQuery('');
    setSelectedId('');
    setInitialWorkflow(null);
    setEditWorkflow(null);
    setSetupInitial(null);
    loadWorkflows();
  }, [open, channelId, loadWorkflows]);

  useEffect(() => on('workflow.changed', (event) => {
    if (open && event?.channelId === channelId) loadWorkflows();
  }), [open, channelId, loadWorkflows]);

  const filteredWorkflows = useMemo(() => {
    const q = query.trim().toLowerCase();
    if (!q) return workflows;
    return workflows.filter((workflow) => `${workflow.name} ${workflow.teamName} ${workflow.channelName}`.toLowerCase().includes(q));
  }, [workflows, query]);

  const templateMatches = !query.trim() || `${TEMPLATE_NAME} webhook alerts template`.toLowerCase().includes(query.trim().toLowerCase());

  const startSetup = () => {
    if (!canCreate) return;
    const ownsChannelTeam = teams.some((team) => team.id === channelTeamId && team.role === 'Owner');
    setSetupInitial({
      teamId: ownsChannelTeam ? channelTeamId : '',
      channelId: ownsChannelTeam ? channelId || '' : '',
      name: '',
    });
    setStep('setup');
  };

  const handleSaved = (workflow, savedMode) => {
    setSelectedId(workflow.id);
    setInitialWorkflow(workflow);
    setStep('detail');
    toast(savedMode === 'edit' ? 'Workflow updated.' : 'Workflow saved and active.', 'success');
    loadWorkflows();
  };

  const handleDetailDeleted = () => {
    setSelectedId('');
    setInitialWorkflow(null);
    setStep('browse');
    loadWorkflows();
  };

  const title = step === 'browse'
    ? 'Workflows'
    : step === 'setup'
      ? 'Set up workflow'
      : step === 'edit'
        ? 'Edit workflow'
        : 'Workflow details';

  return (
    <Modal
      open={open}
      onClose={onClose}
      title={title}
      subtitle={step === 'browse' && channelName ? `For #${channelName}` : undefined}
      size="lg"
      origin={origin}
      footer={step === 'browse' ? (
        <div className="hub-footer">
          <span className="hub-footer-note">Post alerts from any app, without FlowTeams sign-in.</span>
          <Button variant="primary" iconRight='ArrowRight' onClick={onNavigateWorkflows}>Workflows Home</Button>
        </div>
      ) : undefined}
    >
      {step === 'browse' && (
        <div className="hub">
          <div className="hub-search input-shell">
            <Icon name="Search" size={17} />
            <input
              type="search"
              value={query}
              onChange={(event) => setQuery(event.target.value)}
              placeholder="Search templates and workflows"
              aria-label="Search templates and workflows"
           />
          </div>

          <section className="hub-section" aria-labelledby="hub-template-title">
            <div className="hub-section-head">
              <h3 id="hub-template-title">Start with a template</h3>
              <div className="carousel-nav" aria-label="Template carousel">
                <span className="carousel-dot is-active" aria-label="Template 1 of 1" />
                <IconButton label="Previous template" size="sm" disabled><Icon name="ChevronLeft" size={16} /></IconButton>
                <IconButton label="Next template" size="sm" disabled><Icon name="ChevronRight" size={16} /></IconButton>
              </div>
            </div>
            {templateMatches ? (
              <TemplateCard onUse={startSetup} disabled={!canCreate} />
            ) : (
              <p className="hub-empty">No templates match “{query}”.</p>
            )}
          </section>

          <section className="hub-section" aria-labelledby="hub-yours-title">
            <div className="hub-section-head">
              <h3 id="hub-yours-title">Your workflows</h3>
              <span className="muted-count">{workflows.length}</span>
            </div>
            {listLoading ? (
              <div className="hub-loading" role="status"><Spinner size={17} /> Loading workflows…</div>
            ) : listError ? (
              <div className="form-error" role="alert"><span>{listError}</span></div>
            ) : filteredWorkflows.length === 0 ? (
              <p className="hub-empty">
                {workflows.length === 0 ? 'No workflows for this channel yet. Use the template above to set one up.' : 'No workflows match your search.'}
              </p>
            ) : (
              <div className="hub-workflow-list">
                {filteredWorkflows.map((workflow) => (
                  <button
                    key={workflow.id}
                    type="button"
                    className="hub-workflow"
                    onClick={() => { setSelectedId(workflow.id); setInitialWorkflow(null); setStep('detail'); }}
                  >
                    <span className="hub-workflow-icon"><Icon name="Workflow" size={17} /></span>
                    <span className="hub-workflow-main">
                      <strong>{workflow.name}</strong>
                      <span>Last run: {workflow.lastRunAt ? formatRelative(workflow.lastRunAt) : 'Never'}</span>
                    </span>
                    <StatusPill active={workflow.active} />
                    <Icon name="ChevronRight" size={16} />
                  </button>
                ))}
              </div>
            )}
          </section>
        </div>
      )}

      {step === 'setup' && (
        <WorkflowSetupForm
          mode="create"
          initial={setupInitial || { channelId }}
          onBack={() => setStep('browse')}
          onSaved={handleSaved}
       />
      )}

      {step === 'edit' && editWorkflow && (
        <WorkflowSetupForm
          mode="edit"
          initial={{
            workflowId: editWorkflow.id,
            teamId: editWorkflow.teamId,
            channelId: editWorkflow.channelId,
            name: editWorkflow.name,
          }}
          onBack={() => setStep('detail')}
          onSaved={handleSaved}
       />
      )}

      {step === 'detail' && selectedId && (
        <WorkflowDetail
          workflowId={selectedId}
          initialWorkflow={initialWorkflow}
          onBack={() => setStep('browse')}
          onEdit={(workflow) => { setEditWorkflow(workflow); setStep('edit'); }}
          onDeleted={handleDetailDeleted}
          onOpenChannel={onOpenChannel}
       />
      )}
    </Modal>
  );
}
