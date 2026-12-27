import { one, run } from './db.js';
import { EMAIL_DAILY_CAP_DEFAULT } from '../shared/maintenance-policy.js';
import { emailConfigured, sendProviderEmail } from '../shared/email-provider.js';

export { emailConfigured };

export function dailyEmailCap(env) {
  const raw = Number.parseInt(String(env?.EMAIL_DAILY_CAP || ''), 10);
  if (Number.isFinite(raw) && raw > 0) return Math.min(raw, 500);
  return EMAIL_DAILY_CAP_DEFAULT;
}

function todayKey() {
  return new Date().toISOString().slice(0, 10);
}

export async function getDailyUsage(env) {
  const day = todayKey();
  const row = await one(env, 'SELECT count FROM email_sends WHERE day = ?', day);
  return { day, count: Number(row?.count) || 0, cap: dailyEmailCap(env) };
}

async function incrementDailySend(env, day) {
  await run(env, `INSERT INTO email_sends (day, count, updated_at) VALUES (?, 1, ?) ON CONFLICT(day) DO UPDATE SET count = count + 1, updated_at = excluded.updated_at`, day, Date.now());
}

export async function sendEmail(env, { to, subject, html, text, headers = {} }) {
  if (!emailConfigured(env)) return { sent: false, reason: 'not_configured' };
  const usage = await getDailyUsage(env);
  if (usage.count >= usage.cap) return { sent: false, reason: 'daily_cap', cap: usage.cap };
  const result = await sendProviderEmail(env, { to, subject, html, text, headers });
  if (result.sent) await incrementDailySend(env, usage.day);
  return result;
}
