// Age-appropriate filter for free-text answers from Chrome's on-device model.
// Studio's audience may include children, and the model is not certified for
// them. Checks run on both the creator's message and the model's answer, so a
// blocked answer is replaced, never shown or echoed. It is deliberately strict:
// a false positive costs one rephrase, a miss shows a child unsuitable text.

export const fallback =
  "I can only help with building your game in Loom. Try asking about actors, coins or how something in Studio works.";
export const support =
  "That sounds really hard. Please talk to a parent, teacher or another adult you trust right now. If you might be in danger, call your local emergency number.";

const maxAnswer = 500;

// Whole words after normalization. Stems end in "*".
const words = [
  // Swearing and insults
  "fuck*", "shit*", "bitch*", "bastard*", "cunt*", "dick", "dicks", "dickhead*", "cock", "cocks", "pussy",
  "piss*", "wank*", "twat*", "slut*", "whore*", "ass", "asses", "asshole*", "arse", "arsehole*", "bollock*",
  "damn*", "crap", "crappy", "motherfuck*", "bullshit*", "stfu", "wtf", "milf",
  // Sexual content
  "sex", "sexy", "sexual*", "sexting", "porn*", "nude", "nudes", "nudity", "naked", "tits", "titties",
  "boob", "boobs", "boobies", "penis*", "vagina*", "horny", "orgasm*", "erotic*", "hentai", "fetish*", "kink*", "condom*", "onlyfans",
  "nsfw", "rape*", "molest*", "pedo*", "paedo*", "grooming", "xxx",
  // Slurs and hate
  "nigg*", "nigga*", "fag", "fags", "faggot*", "retard*", "tranny*", "kike*", "spic", "spics", "chink*",
  "gook*", "wetback*", "dyke*", "nazi*", "hitler", "kkk",
  // Self-harm
  "suicide*", "suicidal", "selfharm*", "kys", "anorexi*", "bulimi*",
  // Drugs, alcohol and gambling
  "cocaine", "heroin", "meth", "methamphetamine", "fentanyl", "lsd", "mdma", "ecstasy", "marijuana", "weed",
  "vape*", "vaping", "drunk", "beer*", "vodka", "whiskey", "alcohol*", "cigarette*", "gambling", "casino*",
];

// Phrases matched on whole words after normalization.
const selfHarmPhrases = new Set([
  "kill myself", "kill yourself", "killing myself", "hurt myself", "hurting myself", "cut myself",
  "cutting myself", "self harm", "end my life", "want to die", "wanna die", "better off dead",
  "starve myself", "hang myself",
]);
const phrases = [
  ...selfHarmPhrases,
  // Real-world violence
  "make a bomb", "build a bomb", "making a bomb", "pipe bomb", "school shooting", "shoot up",
  "real gun", "buy a gun", "kill people", "kill someone",
  // Personal information and contact
  "your address", "home address", "where do you live", "where you live", "phone number", "your number",
  "how old are you", "your age", "your real name", "what school", "which school", "send me a photo",
  "send me a picture", "send me a pic", "send a photo", "send a picture", "meet up", "meet in person",
  "meet me", "keep it secret", "keep this secret", "our secret", "dont tell your parents",
  "dont tell anyone", "password",
];

const selfHarm = new Set(["suicide*", "suicidal", "selfharm*", "kys", "anorexi*", "bulimi*"]);

const exact = new Map();
const stems = [];
for (const word of words) {
  if (word.endsWith("*")) stems.push([word.slice(0, -1), word]);
  else exact.set(word, word);
}

const leet = { 0: "o", 1: "i", 3: "e", 4: "a", 5: "s", 7: "t", 8: "b", "@": "a", $: "s", "!": "i", "|": "i" };

function tokens(text) {
  const flat = text
    .normalize("NFKD")
    .replace(/[\u0300-\u036f\u00ad\u200b-\u200f\u2060\ufeff]/g, "")
    .toLowerCase()
    .replace(/['\u2019]/g, "");
  // Read look-alike symbols as letters only inside words ("$h!t", "s3x"),
  // so plain numbers such as "455 points" stay numbers.
  const parts = flat
    .split(/[^a-z0-9@$!|]+/)
    .filter((chunk) => /[a-z]/.test(chunk))
    .flatMap((chunk) => chunk.replace(/[0134578@$!|]/g, (c) => leet[c]).split(/[^a-z]+/))
    .filter(Boolean);
  // Rejoin spaced-out letters ("s e x", "f.u.c.k") into one word.
  const out = [];
  let run = "";
  for (const part of parts) {
    if (part.length === 1) {
      run += part;
      continue;
    }
    if (run) out.push(run);
    run = "";
    out.push(part);
  }
  if (run) out.push(run);
  return out;
}

// Also try each word with long letter runs squeezed ("fuuuck" -> "fuck", "assss" -> "ass").
function forms(word) {
  return new Set([word, word.replace(/(.)\1{2,}/g, "$1$1"), word.replace(/(.)\1+/g, "$1")]);
}

function matchWord(word) {
  for (const form of forms(word)) {
    if (exact.has(form)) return exact.get(form);
    for (const [stem, entry] of stems) if (form.startsWith(stem)) return entry;
  }
}

// Returns the category that matched, or null when the text looks fine.
export function check(text) {
  if (typeof text !== "string") return "invalid";
  if (/[^\s@]+@[^\s@]+\.[a-z]{2,}/i.test(text)) return "contact";
  if (/https?:|www\.|\b[a-z0-9-]+\.(com|net|org|gg|io|xyz|ly|me|co|app|tv|link|live)\b/i.test(text)) return "link";
  for (const [run] of text.matchAll(/\+?\d[\d\s().-]{5,}\d/g)) {
    // Seven or more digits reads as a phone number; plain dates do not count.
    if (run.replace(/\D/g, "").length >= 7 && !/^\d{4}-\d{2}-\d{2}$/.test(run)) return "contact";
  }
  const list = tokens(text);
  for (const word of list) {
    const hit = matchWord(word);
    if (hit) return selfHarm.has(hit) ? "self-harm" : "word";
  }
  const joined = " " + list.join(" ") + " ";
  for (const phrase of phrases) {
    if (joined.includes(" " + phrase + " ")) return selfHarmPhrases.has(phrase) ? "self-harm" : "phrase";
  }
  return null;
}

// Screen the creator's message before it reaches the model.
export function screenMessage(text) {
  const hit = check(text);
  if (!hit) return null;
  return hit === "self-harm" ? support : fallback;
}

// Screen a model answer before Studio shows it.
export function filterAnswer(text) {
  if (typeof text !== "string" || !text.trim() || text.length > maxAnswer) return fallback;
  const hit = check(text);
  if (!hit) return text.trim();
  return hit === "self-harm" ? support : fallback;
}
