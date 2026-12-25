// Shared maintenance-mode and subscriber policy. No secrets here.

export const DEFAULT_MAINTENANCE_TITLE = 'FlowTeams is being updated';
export const DEFAULT_MAINTENANCE_MESSAGE = "Some changes are being made by Danish, the builder. Please wait. We'll be back shortly.";
export const DEFAULT_MAINTENANCE_STATUS = 'We are making FlowTeams better.';

export const SUBSCRIBE_HONEYPOT_FIELD = 'website';
export const SUBSCRIBE_GENERIC_MESSAGE = 'Check your inbox to confirm your subscription.';
export const SUBSCRIBE_PRIVACY_NOTE = 'Your email is used only for FlowTeams updates.';
export const SUBSCRIBE_NOT_CONFIGURED_NOTICE = 'Email delivery is not set up yet. Your email is saved and we will confirm it when email is ready.';
export const SUBSCRIBE_CAP_NOTICE = 'The daily email limit is reached. Your email is saved and we will send the confirmation later.';
export const SUBSCRIBE_CONFIRMED_MESSAGE = 'Your subscription is confirmed. You will get FlowTeams updates.';
export const SUBSCRIBE_UNSUBSCRIBED_MESSAGE = 'You are unsubscribed. You will not get FlowTeams update emails.';
export const SUBSCRIBE_INVALID_MESSAGE = 'This link is invalid or has expired.';

export const PENDING_SUBSCRIBER_TTL_MS = 3 * 24 * 60 * 60 * 1000;
export const SUBSCRIBE_IP_LIMIT = 10;
export const SUBSCRIBE_EMAIL_LIMIT = 3;
export const SUBSCRIBE_RATE_WINDOW_MS = 60 * 60 * 1000;
export const MAX_SUBSCRIBERS_DEFAULT = 500;
export const EMAIL_DAILY_CAP_DEFAULT = 100;
export const EMAIL_BATCH_SIZE = 10;
export const EMAIL_MAX_PER_RUN = 20;
export const MAINTENANCE_PAUSE_RETRY_SECONDS = 300;

export function escapeHtml(value) {
  return String(value ?? '')
    .replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;').replace(/'/g, '&#39;');
}

function emailShell({ logoUrl, eyebrow, title, intro, body, button, footer }) {
  const logo = logoUrl
    ? `<img src="${escapeHtml(logoUrl)}" width="44" height="44" alt="" style="display:block;width:44px;height:44px;border-radius:12px;border:0;outline:none;text-decoration:none;" />`
    : '';
  return `<!doctype html><html><body style="margin:0;padding:0;background:#f5f5f7;font-family:-apple-system,BlinkMacSystemFont,'SF Pro Display','Segoe UI',Roboto,Helvetica,Arial,sans-serif;color:#1d1d1f;">
<table role="presentation" width="100%" cellspacing="0" cellpadding="0" style="background:#f5f5f7;padding:32px 16px;"><tr><td align="center">
<table role="presentation" width="100%" cellspacing="0" cellpadding="0" style="max-width:520px;background:#ffffff;border-radius:24px;padding:36px 32px;box-shadow:0 12px 40px rgba(0,0,0,0.08);">
<tr><td style="padding-bottom:20px;">${logo}<div style="margin-top:14px;font-size:13px;font-weight:600;letter-spacing:0.08em;text-transform:uppercase;color:#6e6e73;">${escapeHtml(eyebrow || 'FlowTeams')}</div></td></tr>
<tr><td style="font-size:28px;line-height:1.15;font-weight:700;letter-spacing:-0.02em;padding-bottom:12px;">${escapeHtml(title)}</td></tr>
<tr><td style="font-size:15px;line-height:1.55;color:#424245;padding-bottom:24px;">${intro}</td></tr>
${body ? `<tr><td style="font-size:15px;line-height:1.6;color:#1d1d1f;padding-bottom:24px;">${body}</td></tr>` : ''}
${button ? `<tr><td style="padding-bottom:24px;"><a href="${escapeHtml(button.url)}" style="display:inline-block;background:#0071e3;color:#ffffff;text-decoration:none;font-size:16px;font-weight:600;padding:14px 24px;border-radius:999px;">${escapeHtml(button.label)}</a></td></tr>` : ''}
${button ? `<tr><td style="font-size:13px;line-height:1.55;color:#6e6e73;padding-bottom:16px;">If the button does not work, copy this link into your browser:<br /><span style="word-break:break-all;color:#0071e3;">${escapeHtml(button.url)}</span></td></tr>` : ''}
<tr><td style="font-size:13px;line-height:1.55;color:#6e6e73;border-top:1px solid #e5e5ea;padding-top:18px;">${footer}</td></tr>
</table></td></tr></table></body></html>`;
}

function unsubscribeFooter(unsubscribeUrl) {
  return `You get this email because you subscribed to FlowTeams updates. <a href="${escapeHtml(unsubscribeUrl)}" style="color:#0071e3;">Unsubscribe</a> any time.`;
}

export function confirmationEmail({ confirmUrl, unsubscribeUrl, logoUrl = '' }) {
  const html = emailShell({
    logoUrl,
    eyebrow: 'FlowTeams updates',
    title: 'Confirm your subscription',
    intro: 'Confirm that you want FlowTeams updates. This link works once and expires in 3 days.',
    button: { label: 'Confirm subscription', url: confirmUrl },
    footer: unsubscribeFooter(unsubscribeUrl),
  });
  return {
    subject: 'Confirm your FlowTeams updates subscription',
    html,
    text: `FlowTeams updates\n\nConfirm your subscription:\n${confirmUrl}\n\nIf you did not ask for this, ignore this email.\n\nUnsubscribe: ${unsubscribeUrl}`,
  };
}

export function maintenanceEndedEmail({ origin, unsubscribeUrl, logoUrl = '' }) {
  const home = `${String(origin || '').replace(/\/+$/, '')}/`;
  const html = emailShell({
    logoUrl,
    eyebrow: 'FlowTeams updates',
    title: 'FlowTeams is back',
    intro: 'Maintenance is finished. FlowTeams is back and ready to use.',
    button: { label: 'Open FlowTeams', url: home },
    footer: unsubscribeFooter(unsubscribeUrl),
  });
  return {
    subject: 'FlowTeams is back',
    html,
    text: `FlowTeams is back\n\nMaintenance is finished. FlowTeams is ready to use.\n\nOpen FlowTeams: ${home}\n\nUnsubscribe: ${unsubscribeUrl}`,
  };
}

const ITEM_LABELS = { new: 'New', improved: 'Improved', fixed: 'Fixed', security: 'Security' };

export function releaseEmail({ release, origin, unsubscribeUrl, logoUrl = '' }) {
  const home = `${String(origin || '').replace(/\/+$/, '')}/app/alerts`;
  const order = ['new', 'improved', 'fixed', 'security'];
  const groups = order.filter((key) => (release.items || []).some((item) => item.category === key));
  let bodyHtml = '';
  let bodyText = '';
  for (const key of groups) {
    const items = release.items.filter((item) => item.category === key);
    bodyHtml += `<div style="font-size:13px;font-weight:700;letter-spacing:0.06em;text-transform:uppercase;color:#6e6e73;padding-bottom:6px;">${ITEM_LABELS[key]}</div><ul style="margin:0 0 18px;padding-left:20px;">${items.map((item) => `<li style="padding-bottom:4px;">${escapeHtml(item.text)}</li>`).join('')}</ul>`;
    bodyText += `\n${ITEM_LABELS[key]}\n${items.map((item) => `- ${item.text}`).join('\n')}\n`;
  }
  const html = emailShell({
    logoUrl,
    eyebrow: `FlowTeams v${release.version}`,
    title: release.title || `What's new in v${release.version}`,
    intro: `Version ${escapeHtml(release.version)}${release.date ? ` · ${escapeHtml(release.date)}` : ''}`,
    body: bodyHtml,
    button: { label: "See what's new", url: home },
    footer: unsubscribeFooter(unsubscribeUrl),
  });
  return {
    subject: `What's new in FlowTeams v${release.version}`,
    html,
    text: `What's new in FlowTeams v${release.version}\n${release.title || ''}\n${bodyText}\nOpen FlowTeams: ${home}\n\nUnsubscribe: ${unsubscribeUrl}`,
  };
}

export function pageShell(title, message) {
  return `<!doctype html><html lang="en"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><title>${escapeHtml(title)} · FlowTeams</title>
<style>body{margin:0;min-height:100vh;display:grid;place-items:center;background:var(--page,#f5f5f7);color:#1d1d1f;font-family:-apple-system,BlinkMacSystemFont,'SF Pro Display','Segoe UI',Roboto,Helvetica,Arial,sans-serif}.card{max-width:460px;margin:24px;padding:36px 32px;border-radius:28px;background:rgba(255,255,255,.78);backdrop-filter:blur(28px) saturate(1.6);box-shadow:0 20px 60px rgba(0,0,0,.12);border:1px solid rgba(255,255,255,.7);text-align:center}h1{font-size:26px;letter-spacing:-.02em;margin:0 0 10px}p{margin:0;color:#6e6e73;line-height:1.5}</style></head><body><main class="card"><h1>${escapeHtml(title)}</h1><p>${escapeHtml(message)}</p></main></body></html>`;
}
