import { one, run } from './db.js';
import { RESET_SENDER } from '../shared/reset-policy.js';
import { EMAIL_DAILY_CAP_DEFAULT } from '../shared/maintenance-policy.js';

export function emailConfigured(env) {
  return Boolean(String(env?.RESEND_API_KEY || '').trim());
}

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
  const from = String(env?.EMAIL_FROM || RESET_SENDER).trim();
  try {
    const response = await fetch('https://api.resend.com/emails', {
      method: 'POST',
      headers: { Authorization: `Bearer ${String(env.RESEND_API_KEY).trim()}`, 'Content-Type': 'application/json' },
      body: JSON.stringify({ from, to: [to], subject, html, text, headers }),
    });
    if (!response.ok) {
      console.warn(`[flowteams] update email failed with HTTP ${response.status}`);
      return { sent: false, reason: 'send_failed', providerStatus: response.status };
    }
    await incrementDailySend(env, usage.day);
    return { sent: true, providerStatus: response.status };
  } catch {
    console.warn('[flowteams] update email failed: network error');
    return { sent: false, reason: 'send_failed', providerStatus: 0 };
  }
}
