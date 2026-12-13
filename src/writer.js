import { MOODS, SONGS } from "./songs.js";
import { describeIdea } from "./storyScout.js";
import { SCENES } from "./themes.js";
import { JobError, similarity } from "./util.js";

// Writes one post with Gemini: topic, an optional classical couplet chosen by id from the verified corpus,
// its Hinglish bhavarth, an original Hinglish poem, caption, hashtags and a scene. Every draft is checked
// (language, length, couplet id, repetition) and rewritten with the reasons when it fails.

const systemFor = brand => `Tum "${brand}" naam ke Instagram page ke liye likhte ho: ek Hinglish poetry aur thoughts page.
Core concept: zindagi ke un emotions ko shabd dena jinhe log mehsoos toh karte hain, lekin keh nahi paate.
Readers: log jo past, rishton, family ki zimmedariyon, kaam ke pressure, heartbreak, regret, akelepan aur personal growth se guzre hain.
Reader ko lagna chahiye: "Yeh toh meri life ki baat hai."

LANGUAGE (sabse zaroori):
- Har field natural Hinglish mein likho: Hindi/Urdu, Roman (English) alphabets mein. Jaise: "Kuch yaadein waqt ke saath dhundhli nahi hoti, bas hum unke saath jeena seekh jaate hain."
- English sentences ya English phrases bilkul nahi. "and, you, your, with, this, that, what, when, have, will, from, they, about, because, never, always" jaise English shabd mat likho.
- Roz-marra ke chhote English nouns jo Hindi bolchaal ka hissa hain (office, phone, call) theek hain, lekin kam se kam.
- Devanagari sirf tab, jab field ka description kahe. Poem, caption, bhavarth Roman Hinglish mein.

TONE: gehra, sachcha, relatable; literary lekin simple. Drama, clichés ("time heals everything", "stay strong"), manipulation ya dard ko exploit karna nahi.
HAR POST = KAHANI + KAVITA. Reader pehle ek chhoti kahani sunta hai, phir kavita us kahani ka dil kholti hai.
STORY (kahani): 2–4 chhoti lines, jaise koi dheemi awaaz mein kisi ka sach suna raha ho. Ek khaas kirdaar (rishta, umar; asli naam nahi),
  ek khaas pal, dekhi hui details (ghadi, chai ka cup, bus stop, maa ki call). Present ya past tense, seedhi bolchaal.
  Kahani mod tak le jaaye lekin feeling khud na bole: "Papa ne kabhi nahi kaha ki thak gaye hain. Bas us din unki chai thandi reh gayi."
  Har line 25–95 characters. Upadesh (moral) nahi.
POEM (kavita): asli kavita, gadya (prose) ke tukde nahi. Kahani ke usi kirdaar ya pal se aage badhe aur woh kahe jo kahani mein ankaha raha.
  - 6–12 lines, do-do lines ke sher/jode. Har jode ki dono lines ka ant tukant ho (qafiya: raat/baat, gaya/naya, dil/mil),
    ya ghazal ki tarah har jode ki doosri line ek hi qafiya/radif par khatam ho. Tukbandi natural ho, zabardasti nahi.
  - Lay (rhythm): har line bolne mein lagbhag barabar lambi, ek dhun mein padhi ja sake. Har line 46 characters se chhoti.
  - Bimb aur upma (imagery, metaphor): "ghar ki deewaron ne bhi seekh liya chup rehna" jaisi lines, seedhe bayan nahi.
  - Shuruaat kahani ke pal se, beech mein gehrai, aakhri jode mein mod ya ehsaas jo reader ke gale mein atak jaaye.
CAPTION: chhota aur matlab bhara, 25–60 shabd: 2–3 vaakya jo poem ka gehra matlab kholein aur reader ko apni life se jodein (poem dohraana nahi), aakhir mein ek sochne wala sawaal. 2–4 emojis jo isi post ke bhaav aur cheezon se mel khayein (yaadein 🍂📷, raat 🌙, baarish 🌧️, chai ☕, safar 🛤️, ghar 🏡, maa-papa 👨‍👩‍👦, dosti 🤝, sukoon 🕊️, umeed 🌅, dil 💔/🤍), vaakyon ke beech jahan bhaav ho; har post mein wahi emojis mat dohraao, aur sab ek jagah dher mat karo. Poem mein emojis nahi.
AUTHENTICITY: classical doha sirf diye gaye candidates mein se id se chuno, apni yaad se kabhi nahi. Doha tabhi lo jab uska seedha arth (upma nahi) topic se aam reader ko turant jude; warna coupletId "" rakho. Bina doha ki mool rachna bilkul theek hai. Apni poem ko kisi kavi ke naam se kabhi mat jodo.`;

const SCHEMA = {
  type: "object",
  properties: {
    topic: { type: "string", description: "Aaj ka emotional topic, Hinglish, ek line" },
    realLife: { type: "string", description: "Kis real-life anubhav ki baat hai, Hinglish, 1-2 lines" },
    audienceConnect: { type: "string", description: "Reader isse kaise judega, Hinglish, 1 line" },
    coupletId: { type: "string", description: "Candidate couplet ki id, ya \"\" agar koi sach mein fit nahi" },
    bhavarth: { type: "string", description: "Sirf chune gaye doha ka saral Hinglish arth (2-3 lines), apne topic par apply kiye bina. coupletId khaali ho toh \"\"" },
    title: { type: "string", description: "Poem ka chhota Hinglish title, 2-5 shabd" },
    hook: { type: "string", description: "Cover image ke liye ek dil chhoo lene wali Hinglish line, 60-110 characters" },
    story: { type: "array", items: { type: "string" }, description: "Kahani: 2-4 chhoti Hinglish lines (har line 25-95 characters), ek kirdaar ka ek khaas pal, mod tak, bina moral ke" },
    poem: { type: "array", items: { type: "string" }, description: "Kavita: 6-12 Hinglish lines, do-do lines ke tukant jode (qafiya), ek lay mein, har line 46 characters se kam" },
    caption: { type: "string", description: "25-60 shabd ka chhota, matlab bhara Hinglish caption, 2-4 emojis, ek sawaal ke saath khatam" },
    hashtags: { type: "array", items: { type: "string" }, description: "3-6 hashtags, topic ke hisaab se, Hindi/Hinglish shabdon se bane" },
    scene: { type: "string", description: "Diye gaye scenes mein se ek key" },
    mood: { type: "string", enum: MOODS, description: "Poem ka mood (Reel ka music isi se chuna jaata hai)" },
    songId: { type: "string", description: "Di gayi Bollywood list mein se us gaane ki id jo is poem ke bhaav se sabse mel khaye" },
  },
  required: ["topic", "realLife", "audienceConnect", "coupletId", "bhavarth", "title", "hook", "story", "poem", "caption", "hashtags", "scene", "mood", "songId"],
};

// English function words that never occur in Hinglish. Homographs of Hindi words are left out:
// the (thhe), is, to, in, me, do, so, us, has (hasna), had (hadd), are (arre).
const ENGLISH = new Set(
  "and you your yours with this that what when where which who whom whose have will would should could from they them their theirs about into been were because never always every our we its it's isn't don't can't won't doesn't of for but not can just only how why was being does did than then there these those very really something anything everything nothing someone everyone".split(" ")
);

export function englishWords(text) {
  return String(text || "")
    .toLowerCase()
    .replace(/#\S+/g, " ")
    .split(/[^a-z']+/)
    .filter(word => ENGLISH.has(word));
}

/** The last word of a line, letters only, for rhyme checks. */
const lastWord = line => (String(line).toLowerCase().match(/[a-z\u0900-\u097f]+/g) || []).pop() || "";
const rhymes = (a, b) => {
  const x = lastWord(a);
  const y = lastWord(b);
  if (!x || !y) return false;
  if (x === y) return true; // radif
  return x.length >= 2 && y.length >= 2 && x.slice(-2) === y.slice(-2);
};

/** Pairs of the poem (lines 1-2, 3-4, ...) that rhyme in themselves, or whose 2nd line keeps the poem's qafiya. */
export function rhymedPairs(poem) {
  const pairs = [];
  for (let i = 0; i + 1 < poem.length; i += 2) pairs.push([poem[i], poem[i + 1]]);
  const rhymed = pairs.filter(([a, b], k) => rhymes(a, b) || (k > 0 && rhymes(b, pairs[0][1])) || (k > 0 && rhymes(b, pairs[k - 1][1])));
  return { pairs: pairs.length, rhymed: rhymed.length };
}

const wordCount = text => String(text || "").split(/\s+/).filter(Boolean).length;
const DEVANAGARI = /[ऀ-ॿ]/;

/** Problems with a draft, in Hinglish-neutral plain words the model can act on. Empty = publishable. */
export function reviewDraft(draft, { candidates, category, recent = [], songs = SONGS }) {
  const problems = [];
  const fields = { topic: draft.topic, hook: draft.hook, title: draft.title, bhavarth: draft.bhavarth, caption: draft.caption, story: (draft.story || []).join("\n"), poem: (draft.poem || []).join("\n") };
  for (const [name, value] of Object.entries(fields)) {
    const english = englishWords(value);
    if (english.length >= 2) problems.push(`${name} mein English shabd hain (${[...new Set(english)].join(", ")}). Poora Hinglish likho.`);
    if (DEVANAGARI.test(value || "")) problems.push(`${name} Roman Hinglish mein likho, Devanagari mein nahi.`);
  }
  const poem = draft.poem || [];
  if (poem.length < 6 || poem.length > 12) problems.push(`Poem mein ${poem.length} lines hain; 6-12 chahiye (do-do lines ke jode).`);
  const { pairs, rhymed } = rhymedPairs(poem);
  if (pairs && rhymed < Math.ceil((pairs * 2) / 3)) problems.push(`Poem kavita jaisi nahi lagti: ${pairs} jodon mein se sirf ${rhymed} tukant hain. Har jode ki lines ka ant mile (qafiya, jaise raat/baat, gaya/naya) aur ek lay mein ho.`);
  const story = draft.story || [];
  if (story.length < 2 || story.length > 4) problems.push(`Kahani mein ${story.length} lines hain; 2-4 chahiye.`);
  const badStory = story.filter(line => line.length < 20 || line.length > 100);
  if (badStory.length) problems.push(`Kahani ki har line 25-95 characters ki ho: ${badStory.map(l => `"${l}"`).join("; ")}`);
  const long = poem.filter(line => line.length > 48);
  if (long.length) problems.push(`Ye lines 46 characters se lambi hain, chhoti karo: ${long.map(l => `"${l}"`).join("; ")}`);
  const words = wordCount(draft.caption);
  if (words < 20 || words > 70) problems.push(`Caption ${words} shabd ka hai; 25-60 chahiye (chhota aur matlab bhara).`);
  const captionText = String(draft.caption || "").trim();
  if (!/\?[\s\p{Extended_Pictographic}\u{FE0F}\u{200D}]*$/u.test(captionText)) problems.push("Caption ek sawaal (?) par khatam karo (emoji uske baad aa sakta hai).");
  const emojis = captionText.match(/\p{Extended_Pictographic}/gu) || [];
  if (emojis.length < 1 || emojis.length > 5) problems.push(`Caption mein 2-4 emojis do (abhi ${emojis.length}).`);
  if (/\p{Extended_Pictographic}/u.test(fields.poem)) problems.push("Poem se emojis hata do.");
  const hook = String(draft.hook || "");
  if (hook.length < 30 || hook.length > 130) problems.push("Hook 60-110 characters ka rakho.");
  const tags = draft.hashtags || [];
  if (tags.length < 3 || tags.length > 6 || tags.some(tag => !/^#[A-Za-z0-9_\u0900-\u097F]+$/.test(tag))) problems.push("3-6 sahi hashtags do (#Shabd, bina space ke).");
  if (!category.scenes.includes(draft.scene)) problems.push(`scene in mein se ek ho: ${category.scenes.join(", ")}.`);
  if (!MOODS.includes(draft.mood)) problems.push(`mood in mein se ek ho: ${MOODS.join(", ")}.`);
  if (!songs.some(s => s.id === draft.songId)) problems.push(`songId "${draft.songId}" list mein nahi hai. Sirf di gayi id do.`);
  if (draft.coupletId) {
    if (!candidates.some(c => c.id === draft.coupletId)) problems.push(`coupletId "${draft.coupletId}" candidates mein nahi hai. Sirf di gayi id ya "" do.`);
    if (wordCount(draft.bhavarth) < 8) problems.push("Doha chuna hai toh uska bhavarth 2-3 lines mein do.");
  } else if (draft.bhavarth) {
    draft.bhavarth = "";
  }
  for (const post of recent) {
    if (similarity(fields.poem, (post.poem || []).join("\n")) > 0.45) problems.push(`Poem ek purani post ("${post.title}") se bahut milti hai. Naya angle lo.`);
    if (post.story && similarity(fields.story, post.story.join("\n")) > 0.45) problems.push(`Kahani purani post ("${post.title}") se bahut milti hai. Naya kirdaar aur pal lo.`);
    if (similarity(draft.caption, post.caption) > 0.45) problems.push(`Caption purani post ("${post.title}") se bahut milta hai.`);
  }
  return problems;
}

function describeSongs(recent, songs = SONGS) {
  const used = new Set(recent.slice(0, 15).map(p => p.song?.id).filter(Boolean));
  return songs
    .filter(s => !used.has(s.id))
    .map(s => `${s.id} | "${s.title}" — ${s.artist || `${s.film} (${s.year})`} | ${s.moods.join(", ")}${s.viral ? " | ABHI VIRAL (pehle inme se chuno, agar bhaav mile)" : ""}`)
    .join("\n");
}

function describeCandidates(candidates) {
  return candidates.map(c => `${c.id} | ${c.source.poet.roman} | ${c.lines.join(" / ")}`).join("\n");
}

export async function writePost({ gemini, brand = "page_of_the__soul", category, candidates, recent, runTopics = [], maxAttempts = 3, logger, songs = SONGS, idea = null }) {
  const avoid = [...recent.slice(0, 20).map(p => p.topic), ...runTopics].filter(Boolean);
  const scenes = category.scenes.map(key => `${key}: ${SCENES[key]}`).join("\n");
  let feedback = [];
  for (let attempt = 1; attempt <= maxAttempts; attempt++) {
    const prompt = [
      `Category: ${category.name}`,
      idea ? describeIdea(idea) : `Is category ke kuch topics (inme se ek chuno ya inke paas ka koi sachcha angle): ${category.topics.join("; ")}`,
      avoid.length ? `In topics ko dobara mat lo (haal hi mein ho chuke hain):\n- ${avoid.join("\n- ")}` : "",
      `Scenes (ek key chuno jo mood se mile):\n${scenes}`,
      `Mood (${MOODS.join(", ")}) chuno, phir is list se ek Bollywood gaana jo poem ke bhaav se sabse mel khaye (sirf id do; apni yaad se koi gaana nahi):\n${describeSongs(recent, songs)}`,
      candidates.length
        ? `Verified classical couplets (Hindi Wikisource ke public-domain editions se). Agar koi topic se gehrai se jude toh uski id do, warna "":\n${describeCandidates(candidates)}`
        : 'Is baar koi classical couplet nahi diya gaya: coupletId "" rakho.',
      feedback.length ? `Pichhla draft in wajahon se reject hua, theek karke dobara likho:\n- ${feedback.join("\n- ")}` : "",
    ]
      .filter(Boolean)
      .join("\n\n");
    const draft = await gemini.json({ system: systemFor(brand), prompt, schema: SCHEMA, effort: "high", maxTokens: 3000 });
    draft.poem = (draft.poem || []).map(line => String(line).trim()).filter(Boolean);
    draft.story = (draft.story || []).map(line => String(line).trim()).filter(Boolean);
    draft.hashtags = [...new Set((draft.hashtags || []).map(tag => `#${String(tag).replace(/^#+/, "").replace(/\s+/g, "")}`))];
    const problems = reviewDraft(draft, { candidates, category, recent, songs });
    if (!problems.length) {
      const final = await polish({ gemini, brand, draft, candidates, category, recent, logger, songs });
      const couplet = final.coupletId ? candidates.find(c => c.id === final.coupletId) : null;
      return { ...final, couplet, idea, attempts: attempt };
    }
    logger?.info("Draft rejected, rewriting", { category: category.id, attempt, problems });
    feedback = problems;
  }
  throw new JobError(`No acceptable draft for "${category.name}" after ${maxAttempts} attempts: ${feedback.join(" | ")}`, { kind: "retryable" });
}

const EDIT_SCHEMA = {
  type: "object",
  properties: {
    coupletFit: { type: "integer", description: "1-5: doha ka asli arth is poem ke emotion se kitna sachcha judta hai (5 = gehra, 1 = zabardasti). Doha na ho toh 0." },
    coupletFitReason: { type: "string" },
    editNotes: { type: "array", items: { type: "string" }, description: "Kya badla, chhote points mein" },
    ...Object.fromEntries(["title", "hook", "story", "poem", "bhavarth", "caption", "hashtags"].map(key => [key, SCHEMA.properties[key]])),
  },
  required: ["coupletFit", "coupletFitReason", "editNotes", "title", "hook", "story", "poem", "bhavarth", "caption", "hashtags"],
};

/**
 * Editor pass: an independent read of the draft that fixes Hinglish typos, punctuation and title/hook/poem
 * mismatches, and scores how honestly the couplet fits. A weak fit (< 4) drops the couplet: the post then
 * goes out as original writing only. If the edited version fails the checks, the accepted draft is kept.
 */
async function polish({ gemini, brand, draft, candidates, category, recent, logger, songs }) {
  const couplet = draft.coupletId ? candidates.find(c => c.id === draft.coupletId) : null;
  const prompt = [
    "Tum is page ke editor ho. Neeche ka draft dhyaan se padho aur behtar karo, bina uska bhaav badle:",
    "- Hinglish spelling ki galtiyan aur typos theek karo (aam spelling: nahi, hai, mein, kya, toh, bhi).",
    "- Kahani (story) 2-4 lines: ek kirdaar, ek pal, dekhi hui details, mod tak; feeling khud na bole, moral nahi. Dheemi awaaz mein sunane layak.",
    "- Poem ko sachchi kavita banao: do-do lines ke jode, har jode ka ant tukant (qafiya), ek lay, bimb aur upma; gadya jaisi seedhi lines ko kavita mein dhaalo. Natural punctuation; har line 46 characters se chhoti; 6-12 lines.",
    "- Kavita kahani ke usi pal se jude aur aakhri jode mein woh ehsaas de jo kahani mein ankaha tha.",
    "- Title aur hook poem ki asli baat se mel khayein; koi aisi cheez na ho jo poem mein hai hi nahi.",
    "- Bhavarth sirf doha ka arth bataye, topic par apply na kare. Doha ke shabdon se aage ka daava mat karo.",
    "- Caption chhota aur matlab bhara: 25-60 shabd, 2-4 bhaav se milte emojis, ek sawaal par khatam, English sentences nahi.",
    "- Har line ki grammar aur bolchaal jaanch lo: aisi ho jaise koi sach mein bolta hai. Zabardasti ki tukbandi (rhyme) se behtar hai seedhi, sachchi line.",
    "- coupletFit sakhti se do: 4-5 sirf tab jab ek aam reader bina samjhaye doha aur poem ka rishta mehsoos kare. Agar doha sirf ek shabd ya door ki upma se juda hai, ya uska arth aam reader ko ajeeb lagega, toh 3 ya kam.",
    couplet ? `Doha (${couplet.source.poet.roman}): ${couplet.lines.join(" / ")}` : "Is draft mein koi doha nahi hai: coupletFit 0, bhavarth \"\".",
    `Draft:\n${JSON.stringify({ title: draft.title, hook: draft.hook, story: draft.story, poem: draft.poem, bhavarth: draft.bhavarth, caption: draft.caption, hashtags: draft.hashtags }, null, 2)}`,
  ].join("\n");
  let edited;
  try {
    edited = await gemini.json({ system: systemFor(brand), prompt, schema: EDIT_SCHEMA, effort: "high", maxTokens: 3000 });
  } catch (error) {
    logger?.warn("Editor pass failed; keeping the accepted draft", { error });
    return draft;
  }
  const dropCouplet = couplet && Number(edited.coupletFit) < 4;
  const candidate = {
    ...draft,
    ...Object.fromEntries(["title", "hook", "bhavarth", "caption"].map(key => [key, String(edited[key] ?? draft[key]).trim()])),
    poem: (edited.poem || draft.poem).map(line => String(line).trim()).filter(Boolean),
    story: (edited.story || draft.story || []).map(line => String(line).trim()).filter(Boolean),
    hashtags: [...new Set((edited.hashtags || draft.hashtags).map(tag => `#${String(tag).replace(/^#+/, "").replace(/\s+/g, "")}`))],
    ...(dropCouplet ? { coupletId: "", bhavarth: "" } : {}),
  };
  const problems = reviewDraft(candidate, { candidates, category, recent, songs });
  logger?.info("Editor pass", { coupletFit: edited.coupletFit, reason: edited.coupletFitReason, droppedCouplet: Boolean(dropCouplet), notes: edited.editNotes, kept: problems.length ? "original" : "edited", problems });
  if (!problems.length) return candidate;
  return dropCouplet ? { ...draft, coupletId: "", bhavarth: "" } : draft;
}
