// The story scout: finds fresh, timely story ideas for the page before the writer starts. It reads what India
// is searching for today (Google Trends), what people are talking about and feeling this week (Gemini with
// Google Search), and the season and festivals, and turns each into a small human story: a person, a moment,
// a turn, and the feeling nobody says out loud. The news itself is never the story; it is only the doorway.
// One idea per category of the run. If the scout fails, the writer works from the category topics as before.

const SYSTEM = `Tum "page_of_the__soul" (Hinglish poetry aur kahani ka Instagram page) ke story scout ho.
Tumhara kaam: aaj ke trends aur mausam se aisi chhoti kahaniyon ke ideas dhoondhna jo seedha dil ko chhu jaayein,
jinhe padh kar reader kahe "yeh toh meri kahani hai".

Niyam:
- Trend sirf darwaza hai, kahani nahi. Khabar, neta, celebrity, score ya brand ke baare mein kabhi mat likho.
  Trend se ek aam insaan ki zindagi ka pal nikalo. Misaal: "match live" → papa aur beta jo ab alag shehron mein
  hain par match ke waqt ek hi over par call karte hain; "petrol price" → papa jo apni bike ki jagah bachche ki
  fees ka hisaab pehle lagate hain; "shaadi season" → woh dost jo har shaadi mein sabse zyada naachta hai, par
  ghar jaakar akela hota hai.
- Kabhi nahi: politics, dharm ka jhagda, maut ya haadse ke asli peedit, crime, kisi asli insaan ka naam, nafrat.
- Har idea mein: ek khaas kirdaar (rishta, umar, jagah; asli naam nahi), ek khaas pal (dekhi hui chhoti details),
  ek mod (twist) jahan kahani palat jaaye, aur woh ankahi feeling jo reader ke gale mein atak jaaye.
- Fresh raho: "purani yaadein", "waqt badal gaya" jaise ghise-pite ideas nahi. Har idea alag rishta aur alag pal.
- Bhasha: Hinglish (Roman).`;

const IDEA_FIELDS = {
  categoryId: "di gayi category ids mein se ek (har category ka ek idea)",
  trend: "kis trend/mausam/tyohar se idea nikla, jaisa diya gaya (ya 'season: ...')",
  whyNow: "abhi yeh kyun dil ko lagega, 1 line",
  character: "kirdaar: rishta, umar, jagah (asli naam nahi)",
  moment: "woh khaas pal, chhoti dekhi hui details ke saath, 1-2 lines",
  twist: "kahani kahan palat-ti hai, 1 line",
  feeling: "woh ankahi feeling jo reader ke saath reh jaaye, 1 line",
  poemAngle: "poem kis nazariye se ho (kaun bol raha hai, kisse), 1 line",
};

const SCHEMA = {
  type: "object",
  properties: {
    ideas: {
      type: "array",
      items: { type: "object", properties: Object.fromEntries(Object.entries(IDEA_FIELDS).map(([k, d]) => [k, { type: "string", description: d }])), required: Object.keys(IDEA_FIELDS) },
    },
  },
  required: ["ideas"],
};

function promptFor({ categories, recent, trends, date, withSearch, performance = [] }) {
  const avoid = recent.slice(0, 30).map(p => p.topic).filter(Boolean);
  return [
    `Aaj ki tareekh: ${date} (India). Is mausam, aane wale tyohar, exam/shaadi/naukri ke season ko bhi dhyaan mein rakho.`,
    trends.length
      ? `Aaj India mein Google par yeh search ho raha hai (sabse zyada pehle):\n${trends.map(t => `- ${t.term}${t.traffic ? ` (${t.traffic})` : ""}${t.headlines.length ? `: ${t.headlines.join(" | ")}` : ""}`).join("\n")}`
      : "Aaj ke Google trends nahi mile; mausam, tyohar aur is hafte ki baaton se ideas lo.",
    withSearch ? "Google Search se yeh bhi dekho ki is hafte India mein log kis baat par emotional ho rahe hain (Instagram reels, viral kahaniyan, mausam, tyohar). Trends mein se sirf woh lo jinse sachchi insaani kahani ban sake." : "",
    `Har category ke liye ek idea do (categoryId wahi do):\n${categories.map(c => `- ${c.id}: ${c.name} (jaise: ${c.topics.slice(0, 3).join("; ")})`).join("\n")}`,
    performance.length ? `Is page ke apne Instagram numbers (inse seekho kis tarah ki kahani yahan ke log dekhte aur share karte hain; wahi bhaav naye roop mein, copy nahi):\n- ${performance.join("\n- ")}` : "",
    avoid.length ? `Yeh topics haal mein ho chuke hain, inse alag raho:\n- ${avoid.join("\n- ")}` : "",
    withSearch ? `Sirf ek JSON object lautao, is shape mein: {"ideas":[{${Object.keys(IDEA_FIELDS).map(k => `"${k}":"..."`).join(",")}}]}` : "",
  ]
    .filter(Boolean)
    .join("\n\n");
}

const clean = (ideas, categories) => {
  const byId = new Map();
  for (const idea of Array.isArray(ideas) ? ideas : []) {
    if (!idea || typeof idea !== "object") continue;
    const ok = Object.keys(IDEA_FIELDS).every(k => typeof idea[k] === "string" && idea[k].trim());
    if (ok && categories.some(c => c.id === idea.categoryId) && !byId.has(idea.categoryId)) byId.set(idea.categoryId, Object.fromEntries(Object.keys(IDEA_FIELDS).map(k => [k, idea[k].trim()])));
  }
  return byId;
};

/**
 * Returns a Map categoryId → idea for the given categories (some may be missing). Tries Gemini with Google
 * Search first; without search quota it asks Gemini with today's Google Trends only. Never throws.
 */
export async function findIdeas({ gemini, categories, recent = [], trends = [], date, logger, performance = [] }) {
  if (!categories.length) return new Map();
  try {
    const { data, sources } = await gemini.searchJson({ system: SYSTEM, prompt: promptFor({ categories, recent, trends, date, withSearch: true, performance }), effort: "high", maxTokens: 5000 });
    const ideas = clean(data?.ideas, categories);
    logger?.info("Story scout (with search)", { ideas: ideas.size, sources: sources.length, picks: [...ideas.values()].map(i => `${i.trend} → ${i.character}`) });
    if (ideas.size === categories.length) return ideas;
    const rest = categories.filter(c => !ideas.has(c.id));
    const more = await plain({ gemini, categories: rest, recent, trends, date, performance });
    return new Map([...ideas, ...more]);
  } catch (error) {
    logger?.warn("Story scout search failed; using trends only", { error: error.message });
  }
  try {
    const ideas = await plain({ gemini, categories, recent, trends, date, performance });
    logger?.info("Story scout (trends only)", { ideas: ideas.size, picks: [...ideas.values()].map(i => `${i.trend} → ${i.character}`) });
    return ideas;
  } catch (error) {
    logger?.warn("Story scout failed; the writer uses the category topics", { error: error.message });
    return new Map();
  }
}

async function plain({ gemini, categories, recent, trends, date, performance }) {
  const data = await gemini.json({ system: SYSTEM, prompt: promptFor({ categories, recent, trends, date, withSearch: false, performance }), schema: SCHEMA, effort: "high", maxTokens: 5000 });
  return clean(data?.ideas, categories);
}

/** The idea as the writer's brief, in Hinglish. */
export function describeIdea(idea) {
  return [
    `Aaj ki kahani ka idea (story scout ne aaj ke trend "${idea.trend}" se nikala; trend ka naam ya khabar post mein mat likho):`,
    `- Kirdaar: ${idea.character}`,
    `- Pal: ${idea.moment}`,
    `- Mod: ${idea.twist}`,
    `- Ankahi feeling: ${idea.feeling}`,
    `- Poem ka nazariya: ${idea.poemAngle}`,
    `- Abhi kyun: ${idea.whyNow}`,
  ].join("\n");
}
