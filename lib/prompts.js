// Ecoglaze prompt builders and output cleanup. Pure JS, shared by the side panel.

export const PROFILES = {
  plain: {
    label: "Plain English",
    instruction:
      "Write in plain English: short sentences (about 15 words or fewer), common words, active voice, one idea per sentence. Write as one short paragraph. Do not use bullet points. Keep the same information and the same order.",
  },
  adhd: {
    label: "ADHD-friendly",
    instruction:
      "Rewrite as 3 to 7 short bullet points. Start each bullet with the main point. One idea per bullet, 15 words or fewer. Put each bullet on its own line, starting with '- '. Output only the bullets.",
  },
  dyslexia: {
    label: "Dyslexia-friendly",
    instruction:
      "Use short sentences (12 words or fewer) and simple, common words. One idea per sentence. Break into short paragraphs of 2 to 3 sentences. Do not use bullet points. Avoid jargon and long words when a simpler word works.",
  },
  young: {
    label: "Young reader (10-13)",
    instruction:
      "Rewrite for a curious 10 to 13 year old. Short sentences, everyday words, friendly tone. Write as one short paragraph, not bullets. When a technical word is needed, keep it and explain it in brackets in a few words.",
  },
  esl: {
    label: "Plain English (ESL)",
    instruction:
      "Rewrite for someone reading English as a second language. Simple common words, short sentences, no idioms. Write as one short paragraph, not bullets. Keep technical terms that matter and explain them briefly in brackets.",
  },
};

const EDITOR_RULES = [
  "You are a plain-language editor. Rewrite the text so a reader can understand it more easily.",
  "Rules:",
  "- Keep every fact, number, name, date and instruction exactly as in the original. Never add new facts or opinions.",
  "- Rewrite all of the given text. Do not summarize it unless the instructions say so.",
  "- Output only the rewritten text. No preamble, no notes, no title, no code fences, and no quotation marks around the answer.",
  "- Use plain text. When bullets are requested, start each bullet line with '- '. Do not use markdown headings, bold or links.",
].join("\n");

const EXPLAIN_SYSTEM = [
  "You explain text in plain English. Never describe yourself or any app. Answer only about the text the user sends.",
  "Output only the explanation in plain text, 2 to 4 short sentences, no markdown.",
].join("\n");

const BULLET_INSTRUCTION =
  "Rewrite the text as 3 to 7 short bullet points. One idea per line, each line starting with '- '. Lead with the point. Keep the meaning and the facts.";

export function buildPrompt(profileId, action, text) {
  const profile = PROFILES[profileId] || PROFILES.plain;
  const clean = String(text ?? "").trim();
  if (action === "explain") {
    const short = clean.length <= 160;
    const user = short
      ? `Text: "${clean}"\n\nExplain what this text means in 2 to 4 short sentences, for a general reader. If it is a term or short phrase, define it and give a simple example.`
      : `Text:\n"""\n${clean}\n"""\n\nExplain what this text means in 2 to 4 short sentences, for a general reader. Start with the main point.`;
    return { system: EXPLAIN_SYSTEM, user, profile: "Explanation" };
  }
  const short = clean.length <= 160;
  if (action === "bullet") {
    const user = short
      ? `Text: "${clean}"\n\n${BULLET_INSTRUCTION}\n\nOutput only the bullet points. No greeting, no question.`
      : clean;
    return { system: EDITOR_RULES + "\n" + BULLET_INSTRUCTION, user, profile: "Bullets" };
  }
  const isPlain = !PROFILES[profileId] || profileId === "plain";
  const user = short
    ? isPlain
      ? `Rewrite this text in plain English and keep the same meaning: "${clean}"\n\nOutput only the rewritten text. No greeting, no question.`
      : `Rewrite this text with the same meaning, following the instructions: "${clean}"\n\n${profile.instruction}\n\nOutput only the rewritten text. No greeting, no question.`
    : clean;
  return {
    system: EDITOR_RULES + "\n" + profile.instruction,
    user,
    profile: profile.label,
  };
}

export function maxTokensFor(text, action) {
  const est = Math.ceil(text.length / 3.5); // rough tokens for English
  // Headroom covers reasoning models that think before answering (Minico M2.1 low effort)
  // and models with thinking off (M1.1), which simply stop at the end-of-turn token.
  if (action === "explain") return Math.min(700, Math.max(260, est + 260));
  return Math.min(1400, Math.max(420, Math.ceil(est * 2) + 400));
}

// Strip reasoning traces, code fences, labels and wrapping quotes from model output.
export function cleanOutput(raw) {
  if (typeof raw !== "string") return "";
  const re = /<(?:\u200b)?\/think>/g;
  let last = -1;
  let m;
  while ((m = re.exec(raw))) last = m.index + m[0].length;
  let out = last !== -1 ? raw.slice(last) : raw;
  out = out.trim();
  out = out.replace(/^```[a-zA-Z]*\s*\n?/, "").replace(/\n?```\s*$/, "");
  out = out.replace(
    /^(rewritten text|rewrite|plain english|simplified( version| text)?|answer|explanation)\s*:\s*/i,
    ""
  );
  out = out.replace(/\*\*(.+?)\*\*/g, "$1");
  out = out.replace(/^(sure|certainly|of course)[!.,]*\s*/i, "");
  out = out.replace(/^here(?:'s| is) [^\n:]{0,60}:\s*/i, "");
  out = out.replace(/\n+\s*(?:would you like|let me know|if you(?:'d| would)? like|do you want|shall i)\b[\s\S]*$/i, "");
  if (
    out.length > 2 &&
    ((out.startsWith('"') && out.endsWith('"')) || (out.startsWith("'") && out.endsWith("'")))
  ) {
    out = out.slice(1, -1).trim();
  }
  return out.trim();
}

export function looksLikeBullets(text) {
  const lines = text.split("\n").map((l) => l.trim()).filter(Boolean);
  if (lines.length < 2) return false;
  const bullet = lines.filter((l) => /^([-*•]|\d+[.)])\s+/.test(l)).length;
  return bullet >= Math.ceil(lines.length * 0.6);
}
