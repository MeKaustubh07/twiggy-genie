import { requireUser } from "@/auth/request";
import { recentGuardEvents } from "@/guard/audit";
import { json, route } from "@/lib/http";

/** The caller's own guardrail ledger: what was blocked for them and why. */
export const GET = route(async (request) => json({ events: await recentGuardEvents((await requireUser(request)).userId, 30) }));
