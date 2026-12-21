// Backwards-compatible wrapper. The write-budget-safe cleanup engine lives in cleanup.js.
export { runDailyCleanup as runDailyRetention, resetCleanupState } from './cleanup.js';
