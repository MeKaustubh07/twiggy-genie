import { connection } from "next/server";
import { getCatalogue } from "@/commerce/catalog";
import { json, route } from "@/lib/http";
import { providers } from "@/genie/llm";
import { config } from "@/lib/config";

/** Liveness and seed check. Always answered at request time: a health check that was prerendered at build would prove nothing. */
export const GET = route(async () => {
  await connection();
  const catalogue = await getCatalogue();
  return json({
    ok: true,
    restaurants: catalogue.restaurants.size,
    dishes: catalogue.dishes.size,
    database: process.env.DATABASE_URL ? "postgres" : "pglite",
    sim_speed: config.simSpeed,
    planner: providers().map((p) => `${p.name}:${p.model}`).concat("rules"),
  });
});
