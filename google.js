'use strict';
/* Shared by the Google voice and the Google translator. */
const TIMEOUT_MS = 20 * 1000;

async function callGoogle(url, { apiKey, body, fetchFn = fetch }) {
  const res = await fetchFn(url, {
    method: body ? 'POST' : 'GET',
    headers: { 'X-Goog-Api-Key': apiKey, ...(body ? { 'Content-Type': 'application/json; charset=utf-8' } : {}) },
    body: body ? JSON.stringify(body) : undefined,
    signal: AbortSignal.timeout(TIMEOUT_MS),
  });
  const data = await res.json().catch(() => ({}));
  if (!res.ok) throw new Error(`Google ${new URL(url).hostname} HTTP ${res.status}: ${data?.error?.message || 'no details'}`);
  return data;
}

module.exports = { callGoogle };
