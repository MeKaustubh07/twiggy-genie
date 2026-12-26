import { requireUser } from "@/auth/request";
import { revokeApiToken } from "@/auth/tokens";
import { json, route } from "@/lib/http";

export const DELETE = route<{ params: Promise<{ id: string }> }>(async (request, { params }) => {
  const user = await requireUser(request);
  await revokeApiToken(user.userId, (await params).id);
  return json({ ok: true });
});
