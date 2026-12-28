import React, { lazy, Suspense, useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { api } from '../lib/api.js';
import { cx, errorText } from '../lib/utils.js';
import { Button, CopyButton, RunSteps, Spinner } from './ui.jsx';
import Switch from './ui/Switch.jsx';
import { useThemeTokens } from './ui/theme-tokens.js';
import { Icon } from './Icon.jsx';

// Stepper (React Bits, MIT + Commons Clause) is loaded lazily as its own chunk.
const Stepper = lazy(() => import('./ui/Stepper.jsx'));
const Step = lazy(() => import('./ui/Stepper.jsx').then((mod) => ({ default: mod.Step })));

const storageKey = (userId) => `ft:onboarding:${userId || 'guest'}`;

function readProgress(userId) {
  try {
    const raw = JSON.parse(localStorage.getItem(storageKey(userId)) || 'null');
    return raw && typeof raw === 'object' ? raw : {};
  } catch { return {}; }
}

function writeProgress(userId, data) {
  try { localStorage.setItem(storageKey(userId), JSON.stringify(data)); } catch { /* storage is optional */ }
}

/**
 * First-run setup Stepper for new accounts. Progress is kept in the browser;
 * one write (the onboarded flag) happens when setup completes or is skipped.
 * In replay mode the creation steps become links and nothing is created.
 */
export default function Onboarding({ user, mode = 'create', onClose, onDone, onGoHome, notificationsChecked = true, onNotificationsChange, onReplayNavigate }) {
  const tokens = useThemeTokens();
  const replay = mode === 'replay';
  const saved = useMemo(() => readProgress(user?.id), [user?.id]);
  const [step, setStep] = useState(() => {
    if (replay) return 1;
    const initial = Number(saved.step) || 1;
    if (saved.teamId && !saved.channelId) return 3;
    return Math.min(6, Math.max(1, initial));
  });
  const [teamName, setTeamName] = useState('');
  const [teamId, setTeamId] = useState(saved.teamId || '');
  const [channelId, setChannelId] = useState(saved.channelId || '');
  const [channelName, setChannelName] = useState(saved.channelName || 'General');
  const [createdChannelName, setCreatedChannelName] = useState(saved.createdChannelName || 'General');
  const [wantWorkflow, setWantWorkflow] = useState(Boolean(saved.wantWorkflow));
  const [workflowUrl, setWorkflowUrl] = useState(saved.workflowUrl || '');
  const [workflowId, setWorkflowId] = useState(saved.workflowId || '');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const [testStates, setTestStates] = useState(() => [
    { key: 'request', label: 'Test request sent', state: 'wait' },
    { key: 'workflow', label: 'Active workflow checked', state: 'wait' },
    { key: 'alert', label: 'Alert posted to the channel', state: 'wait' },
  ]);
  const [tested, setTested] = useState(false);
  const finishedRef = useRef(false);

  const persist = useCallback((patch = {}) => {
    if (replay) return;
    writeProgress(user?.id, {
      step,
      teamId,
      channelId,
      channelName,
      createdChannelName,
      wantWorkflow,
      workflowUrl,
      workflowId,
      ...patch,
    });
  }, [replay, user?.id, step, teamId, channelId, channelName, createdChannelName, wantWorkflow, workflowUrl, workflowId]);

  useEffect(() => { persist(); }, [step]); // eslint-disable-line react-hooks/exhaustive-deps

  const complete = useCallback(async () => {
    if (finishedRef.current) return;
    finishedRef.current = true;
    try {
      if (!replay) await api('/me/preferences', { method: 'PATCH', body: { onboarded: true } });
    } catch { /* the guide closes even if the flag fails; it retries on the next sign-in */ }
    try { localStorage.removeItem(storageKey(user?.id)); } catch { /* ignore */ }
    onDone?.();
    onClose?.();
  }, [replay, user?.id, onDone, onClose]);

  const go = (next) => {
    if (busy) return;
    setError('');
    setStep(next);
  };

  const createTeam = async (event) => {
    event?.preventDefault?.();
    if (replay) { go(3); return; }
    if (teamId) { go(3); return; }
    const clean = teamName.trim();
    if (!clean) { setError('Enter a team name.'); return; }
    if (clean.length > 80) { setError('Team names can have at most 80 characters.'); return; }
    if (busy) return;
    setBusy(true); setError('');
    try {
      const data = await api('/teams', {
        method: 'POST',
        body: { name: clean, description: '', privacy: 'private', channelName: 'General', members: [], generateInvite: false },
      });
      const team = data?.team;
      const firstChannel = team?.channels?.[0];
      if (!team?.id || !firstChannel?.id) throw new Error('The team was created, but its first channel is missing.');
      setTeamId(team.id);
      setChannelId(firstChannel.id);
      setCreatedChannelName(firstChannel.name || 'General');
      setChannelName(firstChannel.name || 'General');
      persist({ step: 3, teamId: team.id, channelId: firstChannel.id, createdChannelName: firstChannel.name || 'General' });
      setStep(3);
    } catch (failure) {
      setError(errorText(failure, 'The team could not be created.'));
    } finally { setBusy(false); }
  };

  const saveChannel = async (event) => {
    event?.preventDefault?.();
    if (replay) { go(4); return; }
    const clean = channelName.trim().replace(/^#+/, '');
    if (!clean) { setError('Enter a channel name.'); return; }
    if (clean.length > 80) { setError('Channel names can have at most 80 characters.'); return; }
    if (busy) return;
    setError('');
    if (clean === createdChannelName) { go(4); return; }
    setBusy(true);
    try {
      await api(`/channels/${encodeURIComponent(channelId)}`, { method: 'PATCH', body: { name: clean } });
      setCreatedChannelName(clean);
      setChannelName(clean);
      persist({ step: 4, channelName: clean, createdChannelName: clean });
      setStep(4);
    } catch (failure) {
      setError(errorText(failure, 'The channel could not be renamed.'));
    } finally { setBusy(false); }
  };

  const createWorkflow = async () => {
    if (workflowUrl) { go(5); return; }
    if (!wantWorkflow) { go(5); return; }
    if (replay) { go(5); return; }
    if (busy) return;
    setBusy(true); setError('');
    try {
      const result = await api('/workflows', { method: 'POST', body: { teamId, channelId, name: 'Webhook alerts' } });
      const wf = result?.workflow;
      if (!wf?.url) throw new Error('The workflow was created, but no webhook URL was returned.');
      setWorkflowId(wf.id || '');
      setWorkflowUrl(wf.url);
      persist({ step: 4, workflowId: wf.id || '', workflowUrl: wf.url });
    } catch (failure) {
      setError(errorText(failure, 'The workflow could not be created.'));
    } finally { setBusy(false); }
  };

  const sendTestAlert = async () => {
    if (busy || tested || !channelId) return;
    if (replay) { onReplayNavigate?.('/app/workflows'); return; }
    setBusy(true); setError('');
    const base = `/channels/${encodeURIComponent(channelId)}/test-alert`;
    const setState = (index, state) => setTestStates((items) => items.map((item, i) => (i === index ? { ...item, state } : item)));
    try {
      setState(0, 'running');
      await api(`${base}?stage=request`, { method: 'POST' });
      setState(0, 'done');
      setState(1, 'running');
      await api(`${base}?stage=workflow`, { method: 'POST' });
      setState(1, 'done');
      setState(2, 'running');
      const result = await api(`${base}?stage=deliver`, { method: 'POST' });
      if (!result?.alert) throw new Error('The API returned no alert.');
      setState(2, 'done');
      setTested(true);
    } catch (failure) {
      const failing = testStates.findIndex((item) => item.state === 'running');
      if (failing >= 0) setState(failing, 'fail');
      setError(errorText(failure, 'The test alert could not be sent.'));
    } finally { setBusy(false); }
  };

  const continueStep = async (event) => {
    event?.preventDefault?.();
    if (busy) return;
    if (step === 2) { await createTeam(); return; }
    if (step === 3) { await saveChannel(); return; }
    if (step === 4) { await createWorkflow(); return; }
    if (step === 5) { setError(''); setStep(6); }
    if (step === 6) { setError(''); setStep(7); }
  };

  const canContinue = (() => {
    if (step === 2) return replay || Boolean(teamId) || Boolean(teamName.trim());
    if (step === 3) return replay || (Boolean(channelId) && Boolean(channelName.trim()));
    if (step === 4) return true;
    return true;
  })();

  const skipForNow = () => { complete(); };

  const doneContent = (
    <div className="onboarding-done">
      <span className="reset-success-check" aria-hidden="true"><Icon name="Check" size={28} /></span>
      <h2>You are all set</h2>
      <p>{replay ? 'Use the links above any time. Nothing was created or changed.' : 'Your team, channel and workflow are ready. Alerts will show up in FlowTeams and in the notification island.'}</p>
      <Button variant="primary" size="lg" icon="Home" onClick={() => { if (!replay) complete(); else onClose?.(); onGoHome?.(); }}>Go to Home</Button>
    </div>
  );

  return (
    <div className="onboarding-layer" role="dialog" aria-modal="true" aria-label={replay ? 'Setup guide' : 'Welcome to FlowTeams'}>
      <Suspense fallback={<div className="onboarding-stepper glass" role="status"><Spinner size={18} /> Loading setup…</div>}>
        <Stepper
          className="onboarding-stepper"
          step={step}
          onStepChange={(next) => { if (!busy) { setError(''); setStep(next); } }}
          onFinalStepCompleted={() => setStep(7)}
          indicator="numbers"
          orientation="horizontal"
          transition="slide"
          linear
          frame
          radius={24}
          width={560}
          accentColor="var(--teal-strong)"
          theme={tokens.mode}
          backButtonText="Back"
          nextButtonText="Continue"
          completeButtonText="Finish setup"
          nextButtonProps={{
            disabled: !canContinue || busy,
            onClick: (event) => {
              if (step >= 2 && step <= 5) {
                event.preventDefault();
                continueStep(event);
              } else if (step === 1) {
                event.preventDefault();
                go(2);
              }
            },
          }}
          completedContent={doneContent}
        >
          <Step title="Welcome">
            <div className="onboarding-step">
              <h2>Welcome to FlowTeams, {user?.name || 'there'}</h2>
              <p>FlowTeams keeps your team channels and webhook alerts in one calm place. You will make a team, a channel, and an optional webhook workflow. It takes about a minute.</p>
            </div>
          </Step>
          <Step title="Team">
            <div className="onboarding-step">
              <h2>Name your first team</h2>
              <p>A team holds your channels, members and workflows. You can rename it later in Settings.</p>
              {replay ? (
                <>
                  <p>Your existing teams are ready to use.</p>
                  <Button variant="secondary" icon="Users" onClick={() => { onClose?.(); onReplayNavigate?.('/app/settings'); }}>Open Settings</Button>
                </>
              ) : teamId ? (
                <p className="field-note"><Icon name="Check" size="sm" /> Team created.</p>
              ) : (
                <div className="field">
                  <label className="field-label" htmlFor="onboarding-team-name">Team name</label>
                  <div className="input-shell">
                    <Icon name="Users" size={17} />
                    <input
                      id="onboarding-team-name"
                      type="text"
                      value={teamName}
                      onChange={(event) => { setTeamName(event.target.value); if (error) setError(''); }}
                      placeholder="For example: Platform Operations"
                      maxLength={80}
                      autoFocus
                      disabled={busy}
                    />
                  </div>
                </div>
              )}
            </div>
          </Step>
          <Step title="Channel">
            <div className="onboarding-step">
              <h2>Name your first channel</h2>
              <p>Channels hold your alerts. The default name is General.</p>
              {replay ? (
                <>
                  <p>Open a channel from the side menu, or make a new one.</p>
                  <Button variant="secondary" icon="Hash" onClick={() => { onClose?.(); onReplayNavigate?.('/app/alerts'); }}>Open channels</Button>
                </>
              ) : (
                <div className="field">
                  <label className="field-label" htmlFor="onboarding-channel-name">Channel name</label>
                  <div className="input-shell">
                    <Icon name="Hash" size={17} />
                    <input
                      id="onboarding-channel-name"
                      type="text"
                      value={channelName}
                      onChange={(event) => { setChannelName(event.target.value); if (error) setError(''); }}
                      placeholder="General"
                      maxLength={80}
                      autoFocus
                      disabled={busy}
                    />
                  </div>
                </div>
              )}
            </div>
          </Step>
          <Step title="Workflow">
            <div className="onboarding-step">
              <h2>Webhook workflow</h2>
              {replay ? (
                <>
                  <p>Create or edit webhook workflows from the Workflows screen.</p>
                  <Button variant="secondary" icon="Workflow" onClick={() => { onClose?.(); onReplayNavigate?.('/app/workflows'); }}>Open Workflows</Button>
                </>
              ) : (
                <>
                  <div className="onboarding-switch-row">
                    <div>
                      <strong>Create a webhook workflow for this channel</strong>
                      <p>Optional. Copy the private link into your alert tool.</p>
                    </div>
                    <Switch
                      checked={wantWorkflow}
                      onChange={(next) => { if (!workflowUrl) { setWantWorkflow(next); if (error) setError(''); } }}
                      ariaLabel="Create a webhook workflow for this channel"
                      disabled={busy || Boolean(workflowUrl)}
                    />
                  </div>
                  {workflowUrl && (
                    <>
                      <div className="field">
                        <label className="field-label" htmlFor="onboarding-webhook-url">Webhook URL</label>
                        <div className="wh-url-row">
                          <code className="wh-url" id="onboarding-webhook-url">{workflowUrl}</code>
                          <CopyButton value={workflowUrl} label="Copy" copiedLabel="Copied to clipboard" size="sm" />
                        </div>
                      </div>
                      {tested && (
                        <RunSteps label="Test alert steps" steps={testStates.map((item) => ({ ...item, state: item.state === 'done' ? 'ok' : item.state === 'running' ? 'run' : item.state === 'fail' ? 'fail' : 'wait' }))} />
                      )}
                      <Button variant="secondary" icon="Send" loading={busy && !tested} disabled={busy || tested} onClick={sendTestAlert}>
                        {tested ? 'Test alert sent' : 'Send test alert'}
                      </Button>
                    </>
                  )}
                  <button type="button" className="link-btn onboarding-skip" onClick={skipForNow} disabled={busy}>Skip for now</button>
                </>
              )}
            </div>
          </Step>
          <Step title="Notifications">
            <div className="onboarding-step">
              <h2>Notifications</h2>
              <div className="onboarding-switch-row">
                <div>
                  <strong>In-app alert notifications</strong>
                  <p>Show a notification at the top of the screen when a new alert arrives.</p>
                </div>
                <Switch
                  checked={notificationsChecked}
                  onChange={(next) => onNotificationsChange?.(next)}
                  ariaLabel="In-app alert notifications"
                  tone="accent"
                />
              </div>
              <p>Desktop notifications are optional. Your browser asks for permission the first time you turn them on, and you can turn them off at any time. In-app alerts always appear at the top of the screen.</p>
              <button type="button" className="link-btn onboarding-skip" onClick={skipForNow} disabled={busy}>Skip for now</button>
            </div>
          </Step>
          <Step title="Done">
            <div className="onboarding-step">
              <h2>Almost done</h2>
              <p>Review your setup, then press Finish setup.</p>
            </div>
          </Step>
        </Stepper>
      </Suspense>
      {error && (
        <div className="form-error onboarding-error" role="alert" style={{ position: 'fixed', bottom: '32px', left: '50%', transform: 'translateX(-50%)', zIndex: 1300 }}>
          <Icon name="AlertCircle" size="sm" /><span>{error}</span>
        </div>
      )}
    </div>
  );
}
