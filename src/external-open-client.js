// Renderer-side hand-off for files opened through the Windows association.
// main.jsx polls the host and uses the layout service to bring this panel up;
// App subscribes here and decides whether to open the PDF or import a citation.
let pending = [];
const listeners = new Set();

export function deliverExternalOpen(request) {
  if (!request || typeof request.path !== 'string') return;
  pending.push(request);
  for (const listener of Array.from(listeners)) {
    try { listener(request); } catch { /* one consumer must not block others */ }
  }
}

export function consumePendingExternalOpen() {
  return pending.length ? pending.shift() : null;
}

export function subscribeExternalOpen(listener) {
  listeners.add(listener);
  return () => listeners.delete(listener);
}

export async function pollExternalOpenOnce() {
  const response = await fetch('/api/pdf-studio/external-open/next', { cache: 'no-store' });
  if (response.status === 204) return null;
  if (!response.ok) return null;
  const body = await response.json().catch(() => null);
  if (!body?.request?.path) return null;
  deliverExternalOpen(body.request);
  return body.request;
}
