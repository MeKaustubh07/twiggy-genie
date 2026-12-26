import { requireUser } from "@/auth/request";
import { publicProfile, updateProfile, type ProfileInput } from "@/auth/users";
import { json, readJson, route } from "@/lib/http";

export const GET = route(async (request) => json({ profile: publicProfile(await requireUser(request)) }));

/** Profile edits take effect immediately: the next add_to_cart and preview use the new diet, allergens, address and budget. */
export const PATCH = route(async (request) => {
  const user = await requireUser(request);
  const profile = await updateProfile(user.userId, (await readJson(request)) as ProfileInput);
  return json({ profile: publicProfile(profile) });
});
