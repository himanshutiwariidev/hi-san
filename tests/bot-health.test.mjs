// The bot health log: what is kept from each heartbeat, and how often.
import assert from "node:assert/strict";
import { test } from "node:test";
import { healthRow, shouldKeepHealth } from "../lib/server/botHealth.js";

const at = (minutes) => new Date(Date.UTC(2026, 11, 4, 10, minutes)).toISOString();
const beat = (extra = {}) => ({ extension_version: "1.0.23", bot_state: "running", queue_size: 0, dead_count: 0, captured_count: 5, skipped_count: 9, latency_ms: 40, device_id: "dev-1", browser: "Chrome", os: "Windows", last_error: "", ...extra });
const row = (minutes, extra) => healthRow(beat(extra), { businessId: "biz", installationId: "inst", at: at(minutes) });

test("a heartbeat is cleaned for storing, and a bad body is ignored", () => {
  const r = row(0, { last_error: "  Server unreachable  ", queue_size: "3", latency_ms: -5, os: "x".repeat(99) });
  assert.equal(r.version, "1.0.23");
  assert.equal(r.bot_state, "running");
  assert.equal(r.queue_size, 3);
  assert.equal(r.latency_ms, null, "a negative number is dropped");
  assert.equal(r.last_error, "Server unreachable");
  assert.equal(r.os.length, 30);
  assert.equal(row(0).last_error, null, "an empty error is stored as none");
  assert.equal(healthRow(null, { businessId: "biz", installationId: "inst", at: at(0) }), null);
  assert.equal(healthRow([1], { businessId: "biz", installationId: "inst", at: at(0) }), null);
});

test("a row is kept when something changed, and otherwise every 5 minutes", () => {
  assert.equal(shouldKeepHealth(null, row(0)), true, "the first one");
  assert.equal(shouldKeepHealth(row(0), row(1)), false, "nothing changed a minute later");
  assert.equal(shouldKeepHealth(row(0), row(5)), true, "5 minutes later");
  assert.equal(shouldKeepHealth(row(0), row(1, { bot_state: "stale" })), true, "the bot stopped polling");
  assert.equal(shouldKeepHealth(row(0), row(1, { extension_version: "1.0.25" })), true, "a new version");
  assert.equal(shouldKeepHealth(row(0), row(1, { last_error: "Server unreachable" })), true, "a new error");
  assert.equal(shouldKeepHealth(row(0), row(1, { queue_size: 4 })), true, "leads started waiting");
  assert.equal(shouldKeepHealth(row(1, { queue_size: 4 }), row(2, { queue_size: 6 })), false, "a few more waiting is not news");
  assert.equal(shouldKeepHealth(row(1, { queue_size: 4 }), row(2, { queue_size: 25 })), true, "many waiting is");
  assert.equal(shouldKeepHealth(row(0), row(1, { dead_count: 1 })), true, "a lead the bot gave up sending");
});
