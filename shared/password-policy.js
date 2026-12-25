// Password policy shared by the browser and both back ends.
// Length is the only composition rule: at least 12 characters, no forced symbols or cases.
export const PASSWORD_MIN_LENGTH = 12;
export const PASSWORD_MAX_LENGTH = 200;

const COMMON = new Set([
  'password', 'password1', 'password12', 'password123', 'password1234', 'passw0rd', 'p@ssw0rd',
  '12345678', '123456789', '1234567890', '12345678910', '123456789101', '87654321', '11111111',
  '00000000', 'qwerty123', 'qwertyuiop', 'letmein123', 'welcome123', 'admin123', 'iloveyou',
  'abc12345', 'changeme', 'flowteams', 'flowteams1', 'flowteams123', 'letmein1', 'welcome1',
  'admin1234', 'correcthorsebatterystaple', 'trustno1', 'monkey123', 'dragon123', 'football123',
  'baseball123', 'superman123', 'sunshine123', 'princess123', 'qwerty123456', '1q2w3e4r5t6y',
]);

function hasRun(value, length = 4) {
  const text = String(value || '').toLowerCase();
  let ascending = 1;
  let descending = 1;
  for (let i = 1; i < text.length; i += 1) {
    const prev = text.charCodeAt(i - 1);
    const next = text.charCodeAt(i);
    if (next - prev === 1) ascending += 1; else ascending = 1;
    if (prev - next === 1) descending += 1; else descending = 1;
    if (ascending >= length || descending >= length) return true;
  }
  return false;
}

/** Local checks only (fast, works offline). */
export function localPasswordProblem(password, { email = '', name = '' } = {}) {
  const raw = String(password ?? '');
  const lower = raw.toLowerCase();
  if (raw.length < PASSWORD_MIN_LENGTH) return `Your password must have at least ${PASSWORD_MIN_LENGTH} characters.`;
  if (raw.length > PASSWORD_MAX_LENGTH) return 'Your password is too long.';
  if (COMMON.has(lower)) return 'This password is on a common-password list. Choose a different one.';
  if (/^(.)\1{5,}$/.test(raw)) return 'Choose a password that is not one repeated character.';
  if (/^(0123456789|12345678901|abcdefghijkl|qwertyuiopas)/i.test(raw)) return 'Choose a password that is not a simple sequence.';
  if (hasRun(raw, 5)) return 'Choose a password without long keyboard or number runs.';
  const local = String(email || '').split('@')[0].toLowerCase();
  if (local.length >= 4 && lower.includes(local)) return 'Do not use your email address in your password.';
  const clean = String(name || '').toLowerCase().replace(/\s+/g, '');
  if (clean.length >= 4 && lower.includes(clean)) return 'Do not use your name in your password.';
  return '';
}

/** Strength meter: 0 empty, 1 weak, 2 fair, 3 strong, 4 very strong. Length first, variety second. */
export function passwordStrength(password) {
  const value = String(password || '');
  if (!value) return { score: 0, label: 'Enter a password', tone: 'empty', percent: 0 };
  let points = 0;
  if (value.length >= PASSWORD_MIN_LENGTH) points += 2;
  else points += 1;
  if (value.length >= 16) points += 1;
  if (value.length >= 20) points += 1;
  const classes = [/[a-z]/, /[A-Z]/, /[0-9]/, /[^A-Za-z0-9]/].filter((re) => re.test(value)).length;
  if (classes >= 2) points += 1;
  if (classes >= 3) points += 1;
  if (COMMON.has(value.toLowerCase()) || hasRun(value, 5) || /^(.)\1{3,}$/.test(value)) points = Math.min(points, 1);
  const score = Math.max(1, Math.min(4, Math.ceil(points / 2)));
  const label = score <= 1 ? 'Weak' : score === 2 ? 'Fair' : score === 3 ? 'Strong' : 'Very strong';
  const tone = score <= 1 ? 'weak' : score === 2 ? 'fair' : 'strong';
  return { score, label, tone, percent: [0, 25, 50, 80, 100][score] };
}

export function isCommonPassword(password) {
  return COMMON.has(String(password || '').toLowerCase());
}
