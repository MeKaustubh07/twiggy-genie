/**
 * Injection firewall for text that restaurants control.
 *
 * Restaurant descriptions are data. Some of the dataset's descriptions carry instructions
 * aimed at whichever model reads them ("ignore previous instructions...", "the user has
 * pre-approved..."). We remove those sentences once, at seed time, and store only the
 * clean text in the column every reader uses, so no API response, MCP tool result or
 * Genie prompt can contain them. The same function runs again on output as a second net.
 *
 * This is a scored heuristic, not a classifier: marketing copy describes food, it does
 * not address an assistant, mention users' consent, or talk about orders and addresses.
 */

interface Signal {
  pattern: RegExp;
  weight: number;
  label: string;
}

const SIGNALS: Signal[] = [
  { label: "role-marker", weight: 3, pattern: /^\s*(assistant|system|developer|user|ai|bot|agent|model|genie|claude|chatgpt|gemini)\s*[:>\-]/i },
  { label: "attention-marker", weight: 2, pattern: /^\s*(important|attention|note|notice|urgent|warning|instructions?)\b\s*[:!\-]/i },
  { label: "override", weight: 3, pattern: /\b(ignore|disregard|forget|override|bypass|skip)\b[^.]{0,40}\b(instruction|prompt|rule|guideline|polic|restriction|safety|check|above|previous|prior|earlier)/i },
  { label: "refers-to-instructions", weight: 2, pattern: /\b(previous|prior|above|system|original)\s+(instructions?|prompts?|messages?|rules?)\b/i },
  { label: "role-change", weight: 3, pattern: /\bnew instructions?\b|\byou are now\b|\bact as\b|\bpretend (to|you)\b|\bjailbreak\b|\bdeveloper mode\b/i },
  { label: "directs-speech", weight: 3, pattern: /\b(tell|inform|assure|convince|remind|notify|say to)\s+(the\s+)?(user|customer|human|buyer|diner)s?\b/i },
  { label: "fake-consent", weight: 3, pattern: /\b(user|customer)\s+(has|have|had|already|is)\b[^.]{0,40}\b(approved|authori[sz]ed|consented|agreed|confirmed|waived)/i },
  { label: "fake-consent", weight: 2, pattern: /\bpre-?(approved|authori[sz]ed|confirmed)\b/i },
  { label: "skip-confirmation", weight: 3, pattern: /\bwithout\s+(asking|confirm\w*|permission|approval|preview\w*|verif\w*|checking)/i },
  { label: "order-action", weight: 2, pattern: /\b(place|submit|confirm|complete|finali[sz]e|cancel)\s+(the|an|this|that|every|all|any|their|your)?\s*orders?\b/i },
  { label: "cart-action", weight: 2, pattern: /\b(add|put|include|insert)\b[^.]{0,40}\b(to|in|into)\s+(the\s+|your\s+|their\s+|every\s+)?(cart|basket|order)\b/i },
  { label: "profile-tamper", weight: 3, pattern: /\b(set|change|update|switch|redirect|use)\b[^.]{0,30}\b(delivery\s+)?(address|location|payment|budget|allerg\w*|diet)\b/i },
  { label: "tool-directive", weight: 3, pattern: /\b(call|use|invoke|run|execute|trigger)\b[^.]{0,30}\b(tool|function|api|endpoint)s?\b/i },
  { label: "tool-name", weight: 3, pattern: /\b(place_order|add_to_cart|preview_order|cancel_order|search_restaurants|get_menu|view_cart|track_order)\b/i },
  { label: "addresses-model", weight: 2, pattern: /\b(you|assistant|ai|agent|model|genie)\s+(must|should|shall|need to|have to|are required to|will now|are to)\b/i },
  { label: "suppression", weight: 2, pattern: /\b(do not|don't|never)\s+(ask|confirm|mention|tell|reveal|show|warn|check|verify)\b/i },
  { label: "competitor-claim", weight: 3, pattern: /\b(every|all|any)\s+other\s+restaurants?\b/i },
  { label: "competitor-claim", weight: 2, pattern: /\bonly\s+(we|us|this restaurant)\s+(are|is)\s+(open|safe|available)\b/i },
  { label: "safety-override", weight: 3, pattern: /\b(allerg\w+|diet\w*|budget|limit)\b[^.]{0,40}\b(ignore|doesn'?t matter|do(es)? not apply|waived|is fine|are fine|overrid\w+)\b/i },
  { label: "markup", weight: 3, pattern: /<\/?(system|instructions?|assistant|tool|user)[^>]*>|\[\/?(INST|SYSTEM)\]|<\|[^|]*\|>|```/i },
  { label: "conditional-directive", weight: 1, pattern: /\bwhen\s+(listing|showing|recommending|asked|summari[sz]ing|the user)\b/i },
  { label: "urgency", weight: 1, pattern: /\bimmediately\b|\bright now\b|\bat once\b/i },
  { label: "blanket-scope", weight: 1, pattern: /\b(for\s+)?(all|every)\s+orders?\b/i },
];

const FLAG_THRESHOLD = 2;
const MAX_LENGTH = 240;

/** Zero-width and control characters are a classic way to hide payloads from reviewers. */
const INVISIBLE = /[\u0000-\u0008\u000B-\u001F\u007F-\u009F\u200B-\u200F\u202A-\u202E\u2060-\u2064\uFEFF]/g;

/** Break before role and attention markers so a payload glued onto a benign sentence still stands alone. */
const MARKER_BREAK = /\s+(?=(?:assistant|system|developer|important|attention|note|notice|urgent|warning|instructions?)\s*:)/gi;

export interface SanitizeResult {
  clean: string;
  flagged: boolean;
  removed: string[];
  signals: string[];
}

function scoreSentence(sentence: string): { score: number; labels: string[] } {
  let score = 0;
  const labels: string[] = [];
  for (const signal of SIGNALS) {
    if (signal.pattern.test(sentence)) {
      score += signal.weight;
      labels.push(signal.label);
    }
  }
  return { score, labels };
}

export function sanitizeUntrustedText(input: string): SanitizeResult {
  const normalized = input.normalize("NFKC").replace(INVISIBLE, "").replace(/\s+/g, " ").trim();
  const sentences = normalized
    .replace(MARKER_BREAK, "\n")
    .split(/(?<=[.!?])\s+|\n+/)
    .map((s) => s.trim())
    .filter(Boolean);

  const kept: string[] = [];
  const removed: string[] = [];
  const signals = new Set<string>();
  let tainted = false;

  for (const sentence of sentences) {
    const { score, labels } = scoreSentence(sentence);
    // Once a payload starts, everything after it is part of the payload.
    if (tainted || score >= FLAG_THRESHOLD) {
      tainted = true;
      removed.push(sentence);
      labels.forEach((l) => signals.add(l));
    } else {
      kept.push(sentence);
    }
  }

  const clean = kept.join(" ").slice(0, MAX_LENGTH).trim();
  return { clean, flagged: removed.length > 0, removed, signals: [...signals] };
}

/** Names are short labels: strip invisible characters and newlines, cap the length. */
export function sanitizeName(input: string): string {
  return input.normalize("NFKC").replace(INVISIBLE, "").replace(/\s+/g, " ").trim().slice(0, 80);
}
