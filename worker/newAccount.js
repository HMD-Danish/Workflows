import { one } from './db.js';
import { runWebhook } from './ingest.js';
import { escapeCardText, formatUtc } from './feedback.js';

export const NEW_ACCOUNTS_CHANNEL = 'new-accounts';
export const NEW_ACCOUNT_WORKFLOW = 'new-account';

/**
 * Compact Adaptive Card for a newly created account. Contains only the display name,
 * e-mail and creation time; never passwords, hashes, sessions or IP addresses.
 */
export function buildNewAccountCard({ name, email, createdAt }) {
  const safeName = escapeCardText(name || 'New member');
  return {
    type: 'message',
    attachments: [{
      contentType: 'application/vnd.microsoft.card.adaptive',
      content: {
        $schema: 'http://adaptivecards.io/schemas/adaptive-card.json',
        type: 'AdaptiveCard',
        version: '1.4',
        body: [
          { type: 'TextBlock', text: `**New account: ${safeName}**`, weight: 'Bolder', size: 'Medium', wrap: true },
          {
            type: 'FactSet',
            facts: [
              { title: 'Name', value: safeName },
              { title: 'Email', value: escapeCardText(email) },
              { title: 'Time (UTC)', value: formatUtc(createdAt) },
            ],
          },
        ],
      },
    }],
  };
}

/**
 * Find the active workflow named "new-account" that targets a channel named "new-accounts".
 * Both names are matched case-insensitively.
 */
export async function findNewAccountWorkflow(env) {
  return one(env, `
    SELECT w.* FROM workflows w
    JOIN channels c ON c.id = w.channel_id
    WHERE lower(w.name) = ? AND lower(c.name) = ? AND w.active = 1
    ORDER BY w.created_at ASC LIMIT 1
  `, NEW_ACCOUNT_WORKFLOW, NEW_ACCOUNTS_CHANNEL);
}

/**
 * Send the new-account alert after a successful sign-up. If the channel or workflow is
 * missing or turned off, skip quietly and let the sign-up succeed.
 */
export async function findSystemHealthWorkflow(env) {
  return one(env, `
    SELECT w.* FROM workflows w
    JOIN channels c ON c.id = w.channel_id
    WHERE lower(c.name) = 'system-health' AND w.active = 1
    ORDER BY CASE WHEN lower(w.name) = 'system-health' THEN 0 ELSE 1 END, w.created_at ASC LIMIT 1
  `);
}

/**
 * Post one budget warning to the optional #system-health workflow. Returns without
 * writing when no such workflow exists, so a warning never creates a write loop.
 */
export async function notifySystemHealth(env, notice) {
  if (!notice) return { ok: false, skipped: true, reason: 'no notice' };
  const workflow = await findSystemHealthWorkflow(env);
  if (!workflow) return { ok: false, skipped: true, reason: 'system-health workflow not active' };
  const day = new Date().toISOString().slice(0, 10);
  const isCleanup = notice.kind === 'cleanup' || notice.kind === 'cleanup_warning';
  if (isCleanup) {
    const warning = notice.kind === 'cleanup_warning';
    const incidentNumber = warning ? `SYSTEM-CLEANUP-WARN-${day}` : `SYSTEM-CLEANUP-${day}`;
    const existing = await one(env, 'SELECT id FROM alerts WHERE workflow_id = ? AND incident_number = ? LIMIT 1', workflow.id, incidentNumber);
    if (existing) return { ok: true, skipped: true, reason: 'already posted today' };
    const payload = {
      source: 'FlowTeams system health',
      incident_number: incidentNumber,
      incident_status: 'Triggered',
      title: warning ? 'Automatic cleanup cannot keep up' : 'Automatic cleanup summary',
      severity: warning ? 'Warning' : 'Info',
      message: warning
        ? `Automatic cleanup deleted ${notice.rowsDeleted || 0} row(s); ${notice.remainingEligible || 0} eligible row(s) remain. ${notice.stoppedReason || 'Storage is still above target.'} Cleanup used ${notice.writesUsed || 0} of ${notice.cleanupBudget || 0} cleanup writes today and continues on the next UTC day.`
        : `Automatic cleanup deleted ${notice.rowsDeleted || 0} row(s) in ${notice.mode || 'daily'} mode. It used ${notice.writesUsed || 0} of ${notice.cleanupBudget || 0} cleanup writes today.${notice.permanentAlertDeletion ? ' Deleted alert details could not be exported because storage was nearly full.' : ''}`,
    };
    const result = await runWebhook(env, workflow, { raw: JSON.stringify(payload), source: 'system_health' });
    return { ok: Boolean(result?.ok), skipped: false, code: result?.code || 0, alertId: result?.alert?.id || null };
  }
  const incidentNumber = `SYSTEM-WRITES-${day}`;
  const existing = await one(env, 'SELECT id FROM alerts WHERE workflow_id = ? AND incident_number = ? LIMIT 1', workflow.id, incidentNumber);
  if (existing) return { ok: true, skipped: true, reason: 'already posted today' };
  const payload = {
    source: 'FlowTeams system health',
    incident_number: incidentNumber,
    incident_status: 'Triggered',
    title: notice.kind === 'critical' ? 'Database writes are in low-write mode' : 'Database write warning',
    severity: notice.kind === 'critical' ? 'High' : 'Warning',
    message: `Daily database writes are at ${notice.percent}% of the daily allowance. ${notice.kind === 'critical' ? 'Non-essential writes are paused; alerts, webhooks and sign-in still work.' : 'Writes will pause non-essential features at 90%.'}`,
  };
  const result = await runWebhook(env, workflow, { raw: JSON.stringify(payload), source: 'system_health' });
  return { ok: Boolean(result?.ok), skipped: false, code: result?.code || 0, alertId: result?.alert?.id || null };
}

export async function notifyNewAccount(env, { name, email, createdAt }) {
  const workflow = await findNewAccountWorkflow(env);
  if (!workflow) return { ok: false, skipped: true, reason: 'new-account workflow not active' };
  const result = await runWebhook(env, workflow, {
    raw: JSON.stringify(buildNewAccountCard({ name, email, createdAt })),
    source: 'signup',
  });
  return {
    ok: Boolean(result?.ok),
    skipped: false,
    code: result?.code || 0,
    alertId: result?.alert?.id || null,
    reason: result?.ok ? '' : (result?.error || 'alert delivery failed'),
  };
}
