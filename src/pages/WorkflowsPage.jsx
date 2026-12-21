import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { useNavigate } from 'react-router-dom';
import {
  Clock, Home, Layers, MoreHorizontal, Pencil, Play, Plus, Power, Search, Trash2, Workflow as WorkflowIcon, X,
} from 'lucide-react';
import { api } from '../lib/api.js';
import { on } from '../lib/bus.js';
import { useToast } from '../lib/context.jsx';
import {
  cx, errorText, formatDateTime, formatRelative, plural, pointerOrigin,
} from '../lib/utils.js';
import {
  Button, ConfirmDialog, IconButton, MenuItem, PopMenu, RunSteps, Segmented, Spinner,
} from '../components/ui.jsx';
import {
  StatusPill, TemplateCard, WorkflowDetailDialog, WorkflowSetupDialog,
} from '../components/WorkflowDialogs.jsx';

export default function WorkflowsPage({ teams, refreshBoot, onCreateTeam }) {
  const navigate = useNavigate();
  const { toast } = useToast();
  const [tab, setTab] = useState('home');
  const [query, setQuery] = useState('');
  const [workflows, setWorkflows] = useState([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState('');

  const [menu, setMenu] = useState(null); // { workflow, anchorEl, origin }
  const [runBusyId, setRunBusyId] = useState('');
  const [toggleBusyId, setToggleBusyId] = useState('');
  const [meltingIds, setMeltingIds] = useState(() => new Set());
  const [confirmDelete, setConfirmDelete] = useState(null); // { workflow, origin }
  const [deleting, setDeleting] = useState(false);
  const [runReport, setRunReport] = useState(null);

  const [setup, setSetup] = useState(null); // { mode, initial, origin }
  const [detail, setDetail] = useState(null); // { workflowId, initialWorkflow, origin }
  const meltTimers = useRef(new Set());

  useEffect(() => () => {
    for (const timer of meltTimers.current) clearTimeout(timer);
    meltTimers.current.clear();
  }, []);

  const loadWorkflows = useCallback(async ({ silent = false } = {}) => {
    if (!silent) setLoading(true);
    try {
      const data = await api('/workflows');
      setWorkflows(data.workflows || []);
      setError('');
    } catch (failure) {
      if (!silent) setError(errorText(failure, 'We could not load your workflows.'));
    } finally {
      if (!silent) setLoading(false);
    }
  }, []);

  useEffect(() => {
    loadWorkflows();
  }, [loadWorkflows]);

  useEffect(() => on('workflow.changed', () => { loadWorkflows({ silent: true }); }), [loadWorkflows]);

  useEffect(() => on('ws.open', (event) => {
    if (event?.reconnected) loadWorkflows({ silent: true });
  }), [loadWorkflows]);

  const canSetup = teams.some((team) => team.role === 'Owner');

  const filtered = useMemo(() => {
    const q = query.trim().toLowerCase();
    if (!q) return workflows;
    return workflows.filter((workflow) => `${workflow.name} ${workflow.teamName} ${workflow.channelName}`.toLowerCase().includes(q));
  }, [workflows, query]);

  const closeMenu = useCallback(() => setMenu(null), []);

  const openSetup = (event, options) => {
    const origin = event ? pointerOrigin(event) : null;
    setSetup({ mode: options.mode || 'create', initial: options.initial || {}, origin });
  };

  const openDetail = (workflow, event, useInitial = true) => {
    setDetail({
      workflowId: workflow.id,
      initialWorkflow: useInitial ? workflow : null,
      origin: event ? pointerOrigin(event) : null,
    });
  };

  const handleSaved = (workflow, mode) => {
    const origin = setup?.origin || null;
    setSetup(null);
    toast(mode === 'edit' ? 'Workflow updated.' : 'Workflow saved and active.', 'success');
    loadWorkflows({ silent: true });
    setDetail({ workflowId: workflow.id, initialWorkflow: workflow, origin });
  };

  const handleRunNow = async (workflow) => {
    if (!workflow.canManage) {
      toast('Only team Owners can run workflows.', 'info');
      return;
    }
    if (!workflow.active) {
      toast('Turn on the workflow before running it.', 'info');
      return;
    }
    if (runBusyId) return;
    setRunBusyId(workflow.id);
    setRunReport({
      workflowName: workflow.name,
      channelName: workflow.channelName,
      phase: 'running',
      alert: false,
    });
    try {
      const result = await api(`/workflows/${workflow.id}/run`, { method: 'POST' });
      setRunReport({
        workflowName: workflow.name,
        channelName: workflow.channelName,
        phase: 'ok',
        alert: Boolean(result.alert),
      });
      toast(result.alert ? `Test alert sent to #${workflow.channelName}.` : 'Test alert sent.', 'success');
      await loadWorkflows({ silent: true });
    } catch (failure) {
      const message = errorText(failure, 'The workflow could not run.');
      setRunReport({
        workflowName: workflow.name,
        channelName: workflow.channelName,
        phase: 'error',
        alert: false,
        error: message,
      });
      toast(message, 'error');
    } finally {
      setRunBusyId('');
    }
  };

  const handleToggle = async (workflow) => {
    if (!workflow.canManage) {
      toast('Only team Owners can turn workflows on or off.', 'info');
      return;
    }
    if (toggleBusyId) return;
    setToggleBusyId(workflow.id);
    try {
      const data = await api(`/workflows/${workflow.id}/toggle`, { method: 'POST' });
      setWorkflows((items) => items.map((item) => (item.id === workflow.id ? { ...item, ...data.workflow } : item)));
      toast(data.workflow.active ? 'Workflow turned on.' : 'Workflow turned off. Its webhook now returns 403.', 'success');
      await loadWorkflows({ silent: true });
    } catch (failure) {
      toast(errorText(failure, 'Could not change the workflow status.'), 'error');
    } finally {
      setToggleBusyId('');
    }
  };

  const handleDelete = async () => {
    if (!confirmDelete || deleting) return;
    const { workflow } = confirmDelete;
    setDeleting(true);
    try {
      await api(`/workflows/${workflow.id}`, { method: 'DELETE' });
      setConfirmDelete(null);
      setMeltingIds((previous) => new Set(previous).add(workflow.id));
      const timer = setTimeout(() => {
        meltTimers.current.delete(timer);
        setWorkflows((items) => items.filter((item) => item.id !== workflow.id));
        setMeltingIds((previous) => {
          const next = new Set(previous);
          next.delete(workflow.id);
          return next;
        });
      }, 340);
      meltTimers.current.add(timer);
      toast('Workflow deleted. Its webhook URL no longer works.', 'success');
      loadWorkflows({ silent: true });
    } catch (failure) {
      toast(errorText(failure, 'The workflow could not be deleted.'), 'error');
    } finally {
      setDeleting(false);
    }
  };

  return (
    <div className="page workflows-page">
      <header className="page-head">
        <div>
          <p className="eyebrow">Webhook alerts</p>
          <h1>Workflows</h1>
          <p className="page-lede">Turn JSON from any app into a live alert in the channel you choose.</p>
        </div>
        <div className="page-head-actions">
          <Button
            variant="primary"
            icon={Plus}
            onClick={(event) => openSetup(event, { mode: 'create', initial: {} })}
            disabled={!canSetup}
            title={!canSetup ? 'Only team Owners can set up workflows.' : undefined}
          >
            New workflow
          </Button>
        </div>
      </header>

      {runReport && (() => {
        const running = runReport.phase === 'running';
        const ok = runReport.phase === 'ok';
        const failed = runReport.phase === 'error';
        const steps = [
          { key: 'started', label: 'Workflow run started', state: running ? 'run' : 'ok' },
          {
            key: 'checked',
            label: 'Workflow and channel checked',
            state: running ? 'wait' : ok ? 'ok' : 'fail',
            detail: failed ? runReport.error : '',
          },
          {
            key: 'posted',
            label: `Alert posted to #${runReport.channelName}`,
            state: running ? 'wait' : ok ? (runReport.alert ? 'ok' : 'fail') : 'wait',
            detail: ok && !runReport.alert ? 'The API returned no alert.' : '',
          },
        ];
        return (
          <section className="run-report glass" role="status" aria-live="polite">
            <div className="run-report-head">
              <div>
                <p className="run-report-title">Run now · {runReport.workflowName}</p>
                <p className="run-report-sub">Live results from the workflow run.</p>
              </div>
              <IconButton label="Close run results" className="run-report-close" onClick={() => setRunReport(null)}>
                <X size={16} />
              </IconButton>
            </div>
            <RunSteps label="Workflow run steps" steps={steps} />
          </section>
        );
      })()}

      <div className="page-tabs-row">
        <Segmented
          className="wf-tabs"
          label="Workflows views"
          value={tab}
          onChange={setTab}
          options={[
            { value: 'home', label: 'Home', icon: Home },
            { value: 'templates', label: 'Templates', icon: Layers },
          ]}
        />
      </div>

      {tab === 'home' && (
        <section className="wf-home" aria-label="Your workflows">
          {teams.length === 0 ? (
            <div className="page-empty glass">
              <span className="page-empty-icon"><WorkflowIcon size={26} aria-hidden="true" /></span>
              <h2>Create a team to start</h2>
              <p>Workflows belong to a team and post into one of its channels. Create your first team, then set up the template.</p>
              <Button variant="primary" icon={Plus} onClick={onCreateTeam}>Create a team</Button>
            </div>
          ) : (
            <>
              <div className="wf-toolbar">
                <div className="input-shell wf-search">
                  <Search size={17} aria-hidden="true" />
                  <input
                    type="search"
                    value={query}
                    onChange={(event) => setQuery(event.target.value)}
                    placeholder="Search workflows"
                    aria-label="Search workflows"
                  />
                </div>
                <span className="wf-count">{plural(filtered.length, 'workflow')}</span>
              </div>

              {loading ? (
                <div className="wf-loading" role="status"><Spinner size={18} /> Loading workflows…</div>
              ) : error ? (
                <div className="page-empty glass" role="alert">
                  <span className="page-empty-icon"><WorkflowIcon size={24} aria-hidden="true" /></span>
                  <h2>Workflows could not load</h2>
                  <p>{error}</p>
                  <Button variant="secondary" onClick={() => loadWorkflows()}>Try again</Button>
                </div>
              ) : filtered.length === 0 ? (
                <div className="page-empty glass">
                  <span className="page-empty-icon"><WorkflowIcon size={26} aria-hidden="true" /></span>
                  <h2>{workflows.length === 0 ? 'No workflows yet' : 'No workflows match your search'}</h2>
                  <p>
                    {workflows.length === 0
                      ? 'Start with “Send webhook alerts to a channel”. Pick a team and channel, then copy the private URL into your monitoring app.'
                      : 'Try a different name, team, or channel.'}
                  </p>
                  {workflows.length === 0 && (
                    <Button
                      variant="primary"
                      icon={Plus}
                      onClick={(event) => openSetup(event, { mode: 'create', initial: {} })}
                      disabled={!canSetup}
                    >
                      Use the template
                    </Button>
                  )}
                  {workflows.length === 0 && !canSetup && (
                    <p className="field-note">Only team Owners can set up workflows. Ask an Owner to create one, or create your own team.</p>
                  )}
                </div>
              ) : (
                <div className="wf-table" role="table" aria-label="Your workflows">
                  <div className="wf-table-head" role="row">
                    <span role="columnheader">Workflow</span>
                    <span role="columnheader">Status</span>
                    <span role="columnheader">Last run</span>
                    <span role="columnheader" className="sr-only">Actions</span>
                  </div>
                  <div className="wf-rows" role="rowgroup">
                    {filtered.map((workflow) => {
                      const melting = meltingIds.has(workflow.id);
                      return (
                        <div key={workflow.id} className={cx('wf-row glass liquid-tilt', melting && 'is-melting', runBusyId === workflow.id && 'is-busy')} role="row" data-testid="workflow-row" data-workflow-id={workflow.id}>
                          <button
                            type="button"
                            className="wf-row-main"
                            onClick={(event) => openDetail(workflow, event)}
                            aria-label={`Open details for ${workflow.name}`}
                          >
                            <span className="wf-row-name">
                              <span className="wf-row-icon"><WorkflowIcon size={18} aria-hidden="true" /></span>
                              <span className="wf-row-text">
                                <strong>{workflow.name}</strong>
                                <small>{workflow.teamName} <span aria-hidden="true">›</span> #{workflow.channelName}</small>
                              </span>
                            </span>
                            <span className="wf-row-status"><StatusPill active={workflow.active} /></span>
                            <span className="wf-row-last" title={workflow.lastRunAt ? formatDateTime(workflow.lastRunAt) : 'This workflow has not run yet'}>
                              <Clock size={14} aria-hidden="true" />
                              {workflow.lastRunAt ? formatRelative(workflow.lastRunAt) : 'Never'}
                            </span>
                          </button>
                          <div className="wf-row-menu">
                            {runBusyId === workflow.id && <Spinner size={15} />}
                            <IconButton
                              label={`Workflow actions for ${workflow.name}`}
                              aria-haspopup="menu"
                              aria-expanded={menu?.workflow.id === workflow.id}
                              onClick={(event) => setMenu({ workflow, anchorEl: event.currentTarget, origin: pointerOrigin(event) })}
                            >
                              <MoreHorizontal size={19} />
                            </IconButton>
                          </div>
                        </div>
                      );
                    })}
                  </div>
                </div>
              )}
            </>
          )}
        </section>
      )}

      {tab === 'templates' && (
        <section className="wf-templates" aria-label="Templates">
          <div className="templates-wrap">
            <TemplateCard
              onUse={(event) => openSetup(event, { mode: 'create', initial: {} })}
              disabled={!canSetup}
            />
            <div className="templates-steps glass-inset">
              <h3>How it works</h3>
              <ol>
                <li><span>1</span><div><strong>Choose a team and channel.</strong><p>Your workflow gets a private webhook URL with a long random signature.</p></div></li>
                <li><span>2</span><div><strong>POST JSON from any app.</strong><p>Adaptive Cards, MessageCards, plain text, or any other JSON. No FlowTeams sign-in is needed.</p></div></li>
                <li><span>3</span><div><strong>See a compact alert in the channel.</strong><p>Open it to see the full Adaptive Card. Triggered, acknowledged, and resolved stay colour-coded.</p></div></li>
              </ol>
              {!canSetup && (
                <p className="field-note">You are a Member in every team. Only team Owners can set up workflows. Create your own team to try the template.</p>
              )}
            </div>
          </div>
        </section>
      )}

      <PopMenu open={Boolean(menu)} anchorEl={menu?.anchorEl || null} onClose={closeMenu} width={232} label="Workflow actions">
        {menu && (() => {
          const workflow = workflows.find((item) => item.id === menu.workflow.id) || menu.workflow;
          const canManage = Boolean(workflow.canManage);
          const origin = menu.origin;
          return (
            <>
              <div className="menu-title">{workflow.name}</div>
              <MenuItem
                icon={Play}
                disabled={!canManage || !workflow.active || runBusyId === workflow.id}
                hint={!canManage ? 'Owners only' : !workflow.active ? 'Off' : ''}
                onClick={() => { closeMenu(); handleRunNow(workflow, origin); }}
              >
                Run now
              </MenuItem>
              <MenuItem
                icon={Power}
                disabled={!canManage || toggleBusyId === workflow.id}
                hint={!canManage ? 'Owners only' : ''}
                onClick={() => { closeMenu(); handleToggle(workflow); }}
              >
                {workflow.active ? 'Turn off' : 'Turn on'}
              </MenuItem>
              <MenuItem icon={WorkflowIcon} onClick={(event) => { closeMenu(); openDetail(workflow, event, false); }}>
                Details
              </MenuItem>
              <MenuItem
                icon={Pencil}
                disabled={!canManage}
                hint={!canManage ? 'Owners only' : ''}
                onClick={(event) => {
                  const nextOrigin = event?.clientX ? pointerOrigin(event) : origin;
                  closeMenu();
                  setSetup({
                    mode: 'edit',
                    initial: { workflowId: workflow.id, teamId: workflow.teamId, channelId: workflow.channelId, name: workflow.name },
                    origin: nextOrigin,
                  });
                }}
              >
                Edit
              </MenuItem>
              <div className="menu-sep" role="separator" />
              <MenuItem
                icon={Trash2}
                danger
                disabled={!canManage}
                hint={!canManage ? 'Owners only' : ''}
                onClick={(event) => {
                  const nextOrigin = event?.clientX ? pointerOrigin(event) : origin;
                  closeMenu();
                  setConfirmDelete({ workflow, origin: nextOrigin });
                }}
              >
                Delete
              </MenuItem>
            </>
          );
        })()}
      </PopMenu>

      <ConfirmDialog
        open={Boolean(confirmDelete)}
        title="Delete this workflow?"
        message={confirmDelete ? `“${confirmDelete.workflow.name}” will stop working right away. Its webhook URL will be rejected, and its run history will be removed. Alerts already in #${confirmDelete.workflow.channelName} stay in the channel.` : ''}
        confirmLabel="Delete workflow"
        onCancel={() => setConfirmDelete(null)}
        onConfirm={handleDelete}
        loading={deleting}
        origin={confirmDelete?.origin || null}
      />

      <WorkflowSetupDialog
        open={Boolean(setup)}
        mode={setup?.mode || 'create'}
        initial={setup?.initial || {}}
        onClose={() => setSetup(null)}
        onSaved={handleSaved}
        origin={setup?.origin || null}
      />

      <WorkflowDetailDialog
        open={Boolean(detail)}
        workflowId={detail?.workflowId || ''}
        initialWorkflow={detail?.initialWorkflow || null}
        onClose={() => { setDetail(null); loadWorkflows({ silent: true }); }}
        onEdit={(workflow) => {
          const origin = detail?.origin || null;
          setDetail(null);
          setSetup({
            mode: 'edit',
            initial: { workflowId: workflow.id, teamId: workflow.teamId, channelId: workflow.channelId, name: workflow.name },
            origin,
          });
        }}
        onDeleted={() => {
          setDetail(null);
          loadWorkflows({ silent: true });
        }}
        onOpenChannel={(workflow) => {
          setDetail(null);
          navigate(`/app/channels/${workflow.channelId}`);
        }}
        origin={detail?.origin || null}
      />
    </div>
  );
}
