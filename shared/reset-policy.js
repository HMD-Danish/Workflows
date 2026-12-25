// Shared password-reset policy and branded email template. No secrets here.
export const RESET_TTL_MS = 30 * 60 * 1000;
export const RESET_TTL_MINUTES = 30;
export const FORGOT_MESSAGE = "If an account exists, we've sent a reset link";
export const RESET_GENERIC_ERROR = 'This reset link is invalid or has expired. Request a new link.';
export const RESET_RATE_LIMIT = 5;
export const RESET_RATE_WINDOW_MS = 60 * 60 * 1000;
export const RESET_HONEYPOT_FIELD = 'website';
export const RESET_SENDER = 'FlowTeams <onboarding@resend.dev>';

// Same password rules as sign-up, plus a small breached-password list.
export function resetPasswordProblem(password) {
  const value = String(password ?? '');
  if (value.length < 12) return 'Your new password must have at least 12 characters.';
  if (value.length > 200) return 'Your password is too long.';
  const lower = value.toLowerCase();
  const breached = ['password', 'qwerty123', 'letmein1', 'welcome1', 'admin1234', 'iloveyou', '123456789', 'flowteams'];
  if (breached.some((item) => lower === item || lower.includes(item))) {
    return 'This password is too common or has appeared in a breach. Choose a different strong password.';
  }
  return '';
}

export function normalizeResetOrigin(raw) {
  let value = String(raw || '').trim();
  if (!value) return '';
  try {
    const url = new URL(value);
    const local = url.hostname === 'localhost' || url.hostname === '127.0.0.1';
    if (url.protocol !== 'https:' && !(local && url.protocol === 'http:')) return '';
    return url.origin;
  } catch { return ''; }
}

export function buildResetUrl(origin, token) {
  return `${String(origin).replace(/\/+$/, '')}/reset-password?token=${encodeURIComponent(token)}`;
}

export function passwordResetEmail({ resetUrl, logoUrl = '', expiresMinutes = RESET_TTL_MINUTES }) {
  const safeUrl = String(resetUrl).replace(/&/g, '&amp;').replace(/"/g, '&quot;').replace(/</g, '&lt;');
  const safeLogo = logoUrl ? String(logoUrl).replace(/&/g, '&amp;').replace(/"/g, '&quot;').replace(/</g, '&lt;') : '';
  const logo = safeLogo
    ? `<img src="${safeLogo}" width="44" height="44" alt="" style="display:block;width:44px;height:44px;border-radius:12px;border:0;outline:none;text-decoration:none;" />`
    : '';
  const html = `<!doctype html><html><body style="margin:0;padding:0;background:#f5f5f7;font-family:-apple-system,BlinkMacSystemFont,'SF Pro Display','Segoe UI',Roboto,Helvetica,Arial,sans-serif;color:#1d1d1f;">
<table role="presentation" width="100%" cellspacing="0" cellpadding="0" style="background:#f5f5f7;padding:32px 16px;"><tr><td align="center">
<table role="presentation" width="100%" cellspacing="0" cellpadding="0" style="max-width:520px;background:#ffffff;border-radius:24px;padding:36px 32px;box-shadow:0 12px 40px rgba(0,0,0,0.08);">
<tr><td style="padding-bottom:20px;">${logo}<div style="margin-top:14px;font-size:13px;font-weight:600;letter-spacing:0.08em;text-transform:uppercase;color:#6e6e73;">FlowTeams</div></td></tr>
<tr><td style="font-size:28px;line-height:1.15;font-weight:700;letter-spacing:-0.02em;padding-bottom:12px;">Reset your password</td></tr>
<tr><td style="font-size:15px;line-height:1.55;color:#424245;padding-bottom:24px;">We received a request to reset the password for your FlowTeams account. This link expires in ${Number(expiresMinutes) || 30} minutes and works only once.</td></tr>
<tr><td style="padding-bottom:24px;"><a href="${safeUrl}" style="display:inline-block;background:#0071e3;color:#ffffff;text-decoration:none;font-size:16px;font-weight:600;padding:14px 24px;border-radius:999px;">Reset password</a></td></tr>
<tr><td style="font-size:13px;line-height:1.55;color:#6e6e73;padding-bottom:16px;">If the button does not work, copy this link into your browser:<br /><span style="word-break:break-all;color:#0071e3;">${safeUrl}</span></td></tr>
<tr><td style="font-size:13px;line-height:1.55;color:#6e6e73;border-top:1px solid #e5e5ea;padding-top:18px;">If you didn't request this, ignore this email. Your password will stay the same.</td></tr>
</table>
</td></tr></table></body></html>`;
  const text = `FlowTeams\n\nReset your password\n\nWe received a request to reset your FlowTeams account password. This link expires in ${Number(expiresMinutes) || 30} minutes and works only once.\n\n${resetUrl}\n\nIf you didn't request this, ignore this email. Your password will stay the same.`;
  return { subject: 'Reset your FlowTeams password', html, text };
}
