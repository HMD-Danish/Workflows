// Shared transactional email provider: Brevo first, Resend only as fallback.
// No secrets here. Works in the Worker and in the Node server.
export const RESEND_DEFAULT_SENDER = 'FlowTeams <onboarding@resend.dev>';
export const DEFAULT_SENDER_NAME = 'FlowTeams';
export const BREVO_ACCOUNT_URL = 'https://api.brevo.com/v3/account';
export const BREVO_SEND_URL = 'https://api.brevo.com/v3/smtp/email';
export const RESEND_SEND_URL = 'https://api.resend.com/emails';

export function brevoKey(env) {
  return String(env?.BREVO_API_KEY || '').trim();
}

export function resendKey(env) {
  return String(env?.RESEND_API_KEY || '').trim();
}

export function emailConfigured(env) {
  return Boolean(brevoKey(env) || resendKey(env));
}

/** Split "Name <email>" into a Brevo sender object. */
export function parseSender(value, fallbackName = DEFAULT_SENDER_NAME) {
  const raw = String(value || '').trim();
  const match = raw.match(/^\s*"?([^"<]*?)"?\s*<([^>]+)>\s*$/);
  if (match) return { name: match[1].trim() || fallbackName, email: match[2].trim() };
  return { name: fallbackName, email: raw };
}

/** Remove e-mail addresses and URLs from a provider error before logging or returning it. */
export function sanitizeProviderError(value) {
  return String(value || '')
    .replace(/[A-Z0-9._%+-]+@[A-Z0-9.-]+\.[A-Z]{2,}/gi, '<email>')
    .replace(/https?:\/\/\S+/g, '<url>')
    .slice(0, 200);
}

export function brevoPayload({ sender, to, subject, html, text, headers }) {
  const body = { sender, to: [{ email: to }], subject };
  if (html) body.htmlContent = html;
  if (text) body.textContent = text;
  if (headers && Object.keys(headers).length) body.headers = headers;
  return body;
}

export function resendPayload({ from, to, subject, html, text, headers }) {
  const body = { from, to: [to], subject };
  if (html) body.html = html;
  if (text) body.text = text;
  if (headers && Object.keys(headers).length) body.headers = headers;
  return body;
}

async function providerError(response) {
  try {
    const data = await response.json();
    return sanitizeProviderError([data?.code, data?.name, data?.message].filter(Boolean).join(': '));
  } catch {
    return '';
  }
}

/**
 * Brevo needs a verified sender. Use EMAIL_FROM when set; otherwise use the
 * Brevo account e-mail, which is the account's default sender address.
 */
async function brevoSender(env, key) {
  const configured = String(env?.EMAIL_FROM || '').trim();
  if (configured) return { sender: parseSender(configured) };
  try {
    const response = await fetch(BREVO_ACCOUNT_URL, {
      headers: { 'api-key': key, Accept: 'application/json' },
    });
    if (!response.ok) {
      console.warn(`[flowteams] brevo account lookup failed with HTTP ${response.status}`);
      return { status: response.status, error: sanitizeProviderError(await providerError(response)) || 'account lookup failed' };
    }
    const data = await response.json();
    const email = String(data?.email || '').trim();
    if (!email) return { status: response.status, error: 'account e-mail is missing' };
    return { sender: { name: DEFAULT_SENDER_NAME, email } };
  } catch {
    console.warn('[flowteams] brevo account lookup failed: network error');
    return { status: 0, error: 'network error' };
  }
}

async function sendViaBrevo(env, key, mail) {
  const resolved = await brevoSender(env, key);
  if (!resolved.sender) {
    return { ok: false, provider: 'brevo', status: resolved.status || 0, error: resolved.error || 'sender lookup failed' };
  }
  try {
    const response = await fetch(BREVO_SEND_URL, {
      method: 'POST',
      headers: { 'api-key': key, 'Content-Type': 'application/json', Accept: 'application/json' },
      body: JSON.stringify(brevoPayload({
        sender: resolved.sender,
        to: mail.to,
        subject: mail.subject,
        html: mail.html,
        text: mail.text,
        headers: mail.headers,
      })),
    });
    if (!response.ok) {
      const error = await providerError(response);
      console.warn(`[flowteams] email provider brevo failed with HTTP ${response.status}`);
      return { ok: false, provider: 'brevo', status: response.status, error };
    }
    return { ok: true, provider: 'brevo', status: response.status };
  } catch {
    console.warn('[flowteams] email provider brevo failed: network error');
    return { ok: false, provider: 'brevo', status: 0, error: 'network error' };
  }
}

async function sendViaResend(env, key, mail) {
  const from = String(env?.EMAIL_FROM || RESEND_DEFAULT_SENDER).trim();
  try {
    const response = await fetch(RESEND_SEND_URL, {
      method: 'POST',
      headers: { Authorization: `Bearer ${key}`, 'Content-Type': 'application/json' },
      body: JSON.stringify(resendPayload({ from, ...mail })),
    });
    if (!response.ok) {
      const error = await providerError(response);
      console.warn(`[flowteams] email provider resend failed with HTTP ${response.status}`);
      return { ok: false, provider: 'resend', status: response.status, error };
    }
    return { ok: true, provider: 'resend', status: response.status };
  } catch {
    console.warn('[flowteams] email provider resend failed: network error');
    return { ok: false, provider: 'resend', status: 0, error: 'network error' };
  }
}

/**
 * Send one message. Brevo is tried first when BREVO_API_KEY is set. Resend is
 * used only when Brevo fails or is not configured.
 */
export async function sendProviderEmail(env, mail) {
  const brevo = brevoKey(env);
  const resend = resendKey(env);
  let brevoFailure = null;
  if (brevo) {
    const result = await sendViaBrevo(env, brevo, mail);
    if (result.ok) return { sent: true, provider: 'brevo', providerStatus: result.status };
    brevoFailure = result;
  }
  if (resend) {
    const result = await sendViaResend(env, resend, mail);
    if (result.ok) {
      const out = { sent: true, provider: 'resend', providerStatus: result.status };
      if (brevoFailure) {
        out.fallbackFrom = 'brevo';
        out.fallbackStatus = brevoFailure.status;
        out.fallbackError = brevoFailure.error || '';
      }
      return out;
    }
    if (brevoFailure) {
      return {
        sent: false, reason: 'send_failed', provider: 'brevo+resend',
        providerStatus: result.status, providerError: result.error || '',
        fallbackError: brevoFailure.error || '', fallbackStatus: brevoFailure.status,
      };
    }
    return { sent: false, reason: 'send_failed', provider: 'resend', providerStatus: result.status, providerError: result.error || '' };
  }
  if (brevoFailure) {
    return { sent: false, reason: 'send_failed', provider: 'brevo', providerStatus: brevoFailure.status, providerError: brevoFailure.error || '' };
  }
  return { sent: false, reason: 'not_configured' };
}
