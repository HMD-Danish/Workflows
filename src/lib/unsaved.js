import { useEffect } from 'react';

// Small registry so the workspace Back button can ask before it drops unsaved
// form changes. Forms call useUnsavedChanges(isDirty) while they edit.
const dirtyKeys = new Set();
const listeners = new Set();

function notify() {
  for (const listener of listeners) {
    try { listener(); } catch { /* ignore */ }
  }
}

export function setUnsaved(key, dirty) {
  if (!key) return;
  if (dirty) dirtyKeys.add(key);
  else dirtyKeys.delete(key);
  notify();
}

export function clearUnsaved() {
  if (dirtyKeys.size === 0) return;
  dirtyKeys.clear();
  notify();
}

export function hasUnsavedChanges() {
  return dirtyKeys.size > 0;
}

export function useUnsavedChanges(isDirty, key = 'form') {
  useEffect(() => {
    setUnsaved(key, Boolean(isDirty));
    return () => setUnsaved(key, false);
  }, [key, Boolean(isDirty)]);
}

export function onUnsavedChange(listener) {
  listeners.add(listener);
  return () => listeners.delete(listener);
}
