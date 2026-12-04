import { createHash } from "node:crypto";
import { db } from "@/lib/server/db";
import { requireBusiness, requireUser } from "@/lib/server/auth";
import { expireStalePending } from "@/lib/server/engine";
import { route } from "@/lib/server/http";
import { MAX_DAILY_CAPTURE_LIMIT, parseFilterSettings } from "@/lib/server/serializers";
import { businessDate, businessDayStartIso, msUntilNextBusinessDay } from "@/lib/businessDay";

// An open IndiaMART tab keeps the keyword rules it loaded until this number changes. It was always 1, so a
// keyword that was added, edited, switched off or deleted reached the tab only after the page was reloaded.
function rulesVersion(rules) {
  const hash = createHash("sha1");
  for (const rule of [...rules].sort((a, b) => String(a.id).localeCompare(String(b.id)))) hash.update(`${JSON.stringify(rule)}\n`);
  return parseInt(hash.digest("hex").slice(0, 12), 16) + 2;
}

export const GET = route(async (_request, { businessId }) => {
  const user = await requireUser();
  const business = requireBusiness(user, businessId);
  const settings = parseFilterSettings(business.filter_settings);

  // The limit's day starts at midnight Indian time. utc_date stays the UTC date on purpose: the extension only
  // uses it to tell that its copy of this answer is from today, and every build compares it with its own UTC date.
  const nowMs = Date.now();
  const utcToday = new Date(nowMs).toISOString().slice(0, 10);
  const startOfDay = businessDayStartIso(nowMs);

  // A purchase in progress uses up the daily limit too. A failed one gives its slot back. A purchase the extension
  // never reported on (15+ minutes) counts as failed here too, not only when someone opens the Leads page: before,
  // such purchases kept the limit full all night and the bot skipped every matching lead.
  expireStalePending(business.id);
  const boughtToday = db
    .prepare("SELECT matched_keyword, matched_rule_ids FROM leads WHERE business_id = ? AND status IN ('pending', 'retrieved') AND received_at >= ?")
    .all(business.id, startOfDay);
  const capturedToday = boughtToday.length;

  // The extension looks these counts up by rule id. The keyword text is kept for older clients.
  const keywordCapturedCounts = {};
  const countFor = (key) => {
    keywordCapturedCounts[key] = (keywordCapturedCounts[key] ?? 0) + 1;
  };
  for (const row of boughtToday) {
    if (row.matched_keyword) countFor(row.matched_keyword);
    try {
      for (const ruleId of JSON.parse(row.matched_rule_ids ?? "[]")) countFor(ruleId);
    } catch {
      // Unreadable ids only affect the per-keyword count.
    }
  }

  const rawRules = db
    .prepare("SELECT * FROM keyword_rules WHERE business_id = ? AND enabled = 1")
    .all(business.id);

  const keywordRules = rawRules.map((r) => {
    const countries = typeof r.countries === "string" ? JSON.parse(r.countries || "[]") : (r.countries ?? []);
    const states = typeof r.states === "string" ? JSON.parse(r.states || "[]") : (r.states ?? []);
    return {
      id: r.id,
      type: r.type ?? "positive",
      keyword: r.keyword,
      match_type: r.match_type ?? r.match ?? "contains",
      unit: r.unit ?? null,
      minimumQuantity: r.minimum_quantity ?? null,
      maxLeadsPerDay: r.max_leads_per_day ?? null,
      allowedCountries: countries,
      allowedStates: states,
      // The names the extension reads. Without them its per-keyword limits are silently ignored.
      minimum_quantity: r.minimum_quantity ?? null,
      max_leads_per_day: r.max_leads_per_day ?? null,
      allowed_countries: countries,
      allowed_states: states,
    };
  });

  return Response.json({
    business_id: business.id,
    version: rulesVersion(keywordRules),
    requested_at: Date.now(),
    // Tells the extension this server stores buyer_phone / buyer_email, so replaying saved contacts is safe.
    features: { buyer_contact_fields: true },
    today: {
      utc_date: utcToday,
      day: businessDate(nowMs),
      day_started_at: startOfDay,
      // How long these counts stay valid. A duration, so a PC clock that is wrong does not matter.
      resets_in_ms: msUntilNextBusinessDay(nowMs),
      captured_count: capturedToday,
      keyword_captured_counts: keywordCapturedCounts,
    },
    settings: {
      daily_capture_limit: settings.daily_capture_limit ?? settings.daily_limit ?? 10,
      max_daily_capture_limit: MAX_DAILY_CAPTURE_LIMIT,
      daily_limit: settings.daily_limit ?? 10,
      auto_buy: Boolean(settings.auto_buy),
      allowed_countries: settings.allowed_countries ?? [],
      allowed_states: settings.allowed_states ?? [],
      allowed_categories: settings.allowed_categories ?? [],
      blocked_categories: settings.blocked_categories ?? [],
      blocked_words: settings.blocked_words ?? [],
      min_quantity: settings.min_quantity ?? 0,
      require_email_verified: Boolean(settings.require_email_verified),
      require_phone_verified: Boolean(settings.require_phone_verified),
      require_gst_verified: Boolean(settings.require_gst_verified),
      min_buyer_member_months: settings.min_buyer_member_months ?? null,
      trusted_buyer_bypass: settings.trusted_buyer_bypass ?? true,
      any_contact_mode: settings.any_contact_mode ?? "off",
      email_mode: settings.email_mode ?? "off",
      phone_mode: settings.phone_mode ?? "off",
      include_retail_leads: settings.include_retail_leads ?? true,
      retail_quantity_threshold: settings.retail_quantity_threshold ?? null,
      negative_keyword_full_text: settings.negative_keyword_full_text ?? true,
      negative_keyword_stemming: settings.negative_keyword_stemming ?? true,
      max_lead_age_seconds: settings.max_lead_age_seconds ?? (settings.max_age_minutes ? settings.max_age_minutes * 60 : null),
    },
    keyword_rules: keywordRules,
  });
});
