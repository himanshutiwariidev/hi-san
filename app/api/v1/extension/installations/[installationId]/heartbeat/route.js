import { db } from "@/lib/server/db";
import { route } from "@/lib/server/http";
import { healthRow, shouldKeepHealth, HEALTH_KEEP_DAYS } from "@/lib/server/botHealth";

let lastPrunedAt = 0;

const handleHeartbeat = async (request, { installationId }) => {
  const now = new Date();
  const ts = now.toISOString();
  const inst = db
    .prepare("SELECT business_id FROM extension_installations WHERE id = ?")
    .get(installationId);

  if (inst) {
    db.prepare("UPDATE extension_installations SET last_heartbeat = ? WHERE id = ?").run(ts, installationId);
    db.prepare("UPDATE businesses SET last_heartbeat = ? WHERE id = ?").run(ts, inst.business_id);

    // Keep what the bot reported, so its history can be read later. A bad or missing body changes nothing above.
    const body = await request.json().catch(() => null);
    const row = healthRow(body, { businessId: inst.business_id, installationId, at: ts });
    if (row) {
      const last = db
        .prepare("SELECT * FROM bot_health WHERE business_id = ? AND COALESCE(device_id, installation_id) = ? ORDER BY at DESC LIMIT 1")
        .get(row.business_id, row.device_id ?? row.installation_id);
      if (shouldKeepHealth(last, row)) {
        db.prepare(
          `INSERT INTO bot_health (business_id, installation_id, device_id, at, version, bot_state, queue_size, dead_count, captured_count,
             skipped_count, latency_ms, last_error, browser, os) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`
        ).run(row.business_id, row.installation_id, row.device_id, row.at, row.version, row.bot_state, row.queue_size, row.dead_count,
          row.captured_count, row.skipped_count, row.latency_ms, row.last_error, row.browser, row.os);
      }
      if (row.version) {
        db.prepare("UPDATE businesses SET extension_version = ? WHERE id = ?").run(row.version, inst.business_id);
      }
    }
    if (now.getTime() - lastPrunedAt > 3600000) {
      lastPrunedAt = now.getTime();
      db.prepare("DELETE FROM bot_health WHERE at < ?").run(new Date(now.getTime() - HEALTH_KEEP_DAYS * 86400000).toISOString());
    }
  }

  return Response.json({ ok: true, timestamp: ts });
};

export const POST = route(handleHeartbeat);
export const PATCH = route(handleHeartbeat);
