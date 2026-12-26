import { requireUser } from "@/auth/request";
import { suggestionsFor } from "@/genie/gate";
import { providers } from "@/genie/llm";
import { latestSessionId, loadSession, sessionMessages } from "@/genie/session";
import { json, route } from "@/lib/http";

/** The signed-in user's latest chat (for reloads), time-of-day starters and which planner is live. ?new=1 starts a fresh chat. */
export const GET = route(async (request) => {
  const profile = await requireUser(request);
  const fresh = new URL(request.url).searchParams.get("new") === "1";
  const id = fresh ? null : await latestSessionId(profile.userId);
  const session = id ? await loadSession(profile.userId, id) : null;
  const chain = providers();
  return json({
    session_id: session?.id ?? null,
    messages: session ? await sessionMessages(session.id, profile.userId) : [],
    awaiting_confirmation: Boolean(session?.state.pending),
    suggestions: suggestionsFor(profile.diet, new Date()),
    planner: chain.length ? `${chain[0].name}:${chain[0].model}` : "rules (no model key configured)",
  });
});
