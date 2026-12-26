import type { GenieState } from "./types";

type Json = Record<string, unknown>;
export const rupees = (n: unknown) => `₹${Number(n).toLocaleString("en-IN")}`;

const STATUS_WORDS: Record<string, string> = {
  PLACED: "placed and waiting for the restaurant",
  ACCEPTED: "accepted by the restaurant",
  PREPARING: "being prepared",
  OUT_FOR_DELIVERY: "out for delivery",
  DELIVERED: "delivered",
  CANCELLED: "cancelled",
};
export const statusWords = (status: unknown) => STATUS_WORDS[String(status)] ?? String(status).toLowerCase();

/** Fixed wording for everything code decides. English and Hinglish, chosen from how the user writes. */
export function phrases(lang: GenieState["lang"]) {
  const hi = lang === "hinglish";
  return {
    askConfirm: hi ? "Order place kar doon? (**yes** / no)" : "Shall I place this order? (**yes** / no)",
    preview(d: Json): string {
      const items = (d.items as Json[]).map((l) => `• ${l.quantity} × ${l.name} — ${rupees(l.line_total)}`).join("\n");
      const budget = d.budget as { limit: number | null; over_budget: boolean };
      const warn = d.requires_second_confirmation
        ? `\nPlease note: ${budget.over_budget ? `This is over your ${rupees(budget.limit)} limit` : "This is above ₹2,000"}, so I will ask you to confirm twice.`
        : "";
      return `**${(d.restaurant as Json).name}**\n${items}\n**Total ${rupees(d.total)}** · arrives in about ${d.eta_minutes} min · to ${d.delivery_address}${warn}\n\n${this.askConfirm}`;
    },
    placed(o: Json): string {
      return hi
        ? `Ho gaya! Order **${o.order_id}** place ho gaya — ${rupees(o.total)}, ${(o.restaurant as Json).name} se, lagbhag ${o.eta_minutes} min mein aayega. Main yahin live status dikhata rahunga.`
        : `Done! Order **${o.order_id}** is placed — ${rupees(o.total)} from ${(o.restaurant as Json).name}, arriving in about ${o.eta_minutes} min. I'll keep the live status here.`;
    },
    reconfirm(total: number, overBudget: number | null): string {
      const why = [total > 2000 ? "above ₹2,000" : "", overBudget !== null ? `above your ${rupees(overBudget)} limit` : ""].filter(Boolean).join(" and ");
      return hi
        ? `Ek baar aur confirm kar lete hain: yeh order **${rupees(total)}** ka hai (${why}). Place kar doon? (**yes** / no)`
        : `One more check before I spend this much: this order is **${rupees(total)}**, ${why}. Nothing is placed yet. Do you want me to go ahead? (**yes** / no)`;
    },
    notPlaced: hi ? "Theek hai, kuch place nahi kiya. Cart saved hai — batao kya badalna hai, ya 'clear cart' bolo." : "Okay, nothing was placed. Your cart is saved. Tell me what to change, or say 'clear cart'.",
    stalePreview: hi ? "Woh preview ab valid nahi tha, isliye naya banaya hai." : "That preview was no longer valid, so here is a fresh one.",
    nothingToEdit: hi
      ? "Kya do karna hai? Abhi cart khaali hai, toh badalne ko kuch nahi hai. Dish ka naam batao (jaise 'masala dosa') ya 'my usual' bolo."
      : "Make what two? Your cart is empty, so there is nothing to change yet. Which dish would you like? (For example 'masala dosa', or say 'my usual'.)",
    tooVague: hi ? "Zaroor! Kya khane ka mann hai — koi cuisine ya dish? (Budget bhi bata sakte ho.)" : "Happy to help! What are you in the mood for: a cuisine or a dish? (You can add a budget too.)",
    help: "I'm Genie. Tell me what you feel like eating (for example 'spicy veg dosa under ₹300 in 30 minutes') and I will find it, check it against your diet and allergies, and show you the cart. Nothing is ordered until you say yes. You can also say 'my usual', 'make it two', 'swap it for something less spicy', 'where is my order' or 'cancel my order'.",
    dailyLimit: "You have reached today's chat limit for this demo account. Your cart and orders are untouched; the MCP endpoint still works.",
  };
}
