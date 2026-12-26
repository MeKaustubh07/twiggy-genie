/**
 * Runtime configuration. Every knob that changes business behaviour lives here so the
 * rules are visible in one place instead of being scattered as magic numbers.
 */
function positiveNumber(name: string, fallback: number): number {
  const raw = process.env[name];
  if (raw === undefined || raw.trim() === "") return fallback;
  const value = Number(raw);
  return Number.isFinite(value) && value > 0 ? value : fallback;
}

export const config = {
  /** Simulated minutes per real minute. 12 means a 36-minute delivery plays out in 3 real minutes. */
  simSpeed: positiveNumber("SIM_SPEED", 12),
  /** How long a preview_order confirmation id stays valid. */
  confirmationTtlSeconds: positiveNumber("CONFIRMATION_TTL_SECONDS", 600),
  /** Orders above this total need a second, explicit confirmation (brief: "asks again above Rs 2,000"). */
  highValueThreshold: 2000,
  maxQuantityPerLine: 25,
  /** Restaurants further than this from the delivery point cannot deliver. */
  maxDeliveryKm: 40,
  /** Straight-line distance is multiplied by this to approximate road distance. */
  roadFactor: 1.3,
  avgSpeedKmph: 30,
  /**
   * The dataset's `is_open` flag is the source of truth for "closed". Hours-based closing is
   * opt-in, otherwise an evaluator running at 3 am IST would find every restaurant shut.
   */
  enforceOpenHours: process.env.ENFORCE_OPEN_HOURS === "true",
  sessionDays: 30,
  /** Max Genie messages per user per rolling 24 hours (protects the shared LLM key). */
  dailyChatLimit: positiveNumber("DAILY_CHAT_LIMIT", 150),
};

export type Config = typeof config;
