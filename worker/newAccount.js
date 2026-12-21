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
