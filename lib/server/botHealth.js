// The bot's health heartbeat (sent every ~30 s), cleaned for storing. A row is kept when anything that matters changed,
// or every 5 minutes, so a day is a few hundred rows per bot, not thousands.

export const HEALTH_KEEP_DAYS = 14;
export const HEALTH_SAME_STATE_EVERY_MS = 5 * 60000;

const text = (value, max) => (typeof value === "string" && value.trim() ? value.trim().slice(0, max) : null);
const count = (value) => {
  const number = Number(value);
  return value === null || value === undefined || value === "" || !Number.isFinite(number) || number < 0 ? null : Math.round(number);
};

export function healthRow(body, { businessId, installationId, at }) {
  if (!body || typeof body !== "object" || Array.isArray(body)) return null;
  return {
    business_id: businessId,
    installation_id: installationId,
    device_id: text(body.device_id, 80),
    at,
    version: text(body.extension_version, 20),
    bot_state: text(body.bot_state, 20),
    queue_size: count(body.queue_size),
    dead_count: count(body.dead_count),
    captured_count: count(body.captured_count),
    skipped_count: count(body.skipped_count),
    latency_ms: count(body.latency_ms),
    last_error: text(body.last_error, 300),
    browser: text(body.browser, 30),
    os: text(body.os, 30),
  };
}

// What makes a new row worth keeping: the bot's state, version, error, or a change in leads waiting to be sent.
export function shouldKeepHealth(last, row) {
  if (!last) return true;
  if (Date.parse(row.at) - Date.parse(last.at) >= HEALTH_SAME_STATE_EVERY_MS) return true;
  const waiting = (value) => (value ? (value >= 20 ? "many" : "some") : "none");
  return (
    last.bot_state !== row.bot_state ||
    last.version !== row.version ||
    (last.last_error ?? null) !== (row.last_error ?? null) ||
    waiting(last.queue_size) !== waiting(row.queue_size) ||
    (last.dead_count ?? 0) !== (row.dead_count ?? 0)
  );
}
