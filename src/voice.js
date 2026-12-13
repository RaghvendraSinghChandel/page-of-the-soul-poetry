import crypto from "node:crypto";

import { displayLine } from "./render.js";
import { JobError } from "./util.js";

// The voice Reel's script: what is recited on each slide, at what pace, with which pauses.
//   cover   – the couplet (Devanagari, as printed), or the title (slower, stronger) and the hook; a post with a
//             story says the story there instead of the hook, line by line, like someone telling it softly
//   bhavarth – its meaning, when the post has a couplet
//   poem    – the title (if not said yet), then the poem like recited shers: a short pause inside a pair,
//             a longer one between pairs and stanzas, and the last line once more, slower
//   outro   – a cheerful like / share / follow, on its own closing card, with no music under it
// The Mac turns the post's Roman Hinglish into Devanagari first (Gemini), so the voice model says it right.

/**
 * About one draft in three is preferred for a manual carousel (publish-next). The daily slot is a Reel, so the
 * Mac voices every draft. Fixed per post id, so the choice never changes while the post waits in the queue.
 */
export const keptForCarousel = post => parseInt(crypto.createHash("sha1").update(post.id).digest("hex").slice(0, 8), 16) % 3 === 0;

/** Changes when any recited text changes, so a voice Reel is never used for an edited post. */
export function voiceTextHash(post) {
  // posts without a story keep the hash they always had
  const text = JSON.stringify([post.title, post.hook, post.bhavarth, post.poem, post.couplet?.lines || null, ...(post.story?.length ? [post.story] : [])]);
  return crypto.createHash("sha1").update(text).digest("hex").slice(0, 16);
}

export const OUTRO = [
  { text: "अगर ये कविता आपके दिल को छू गई हो, तो लाइक और शेयर ज़रूर कीजिए!", speed: 1.12, pause: 0.3, gain: 1.5 },
  { text: "और ऐसी ही कविताओं के लिए, पेज ऑफ़ द सोल को फ़ॉलो कीजिए!", speed: 1.12, pause: 0.6, gain: 1.5 },
];

/** deva: { title, hook, bhavarth, story[], poem[] } in Devanagari. Returns { segments, slides, outroSlide }. */
export function buildVoiceScript(post, deva) {
  const segments = [];
  const say = (slide, text, speed, pause, gain = 0) => segments.push({ slide, text, speed, pause, gain });
  const story = post.story?.length ? deva.story || [] : [];
  const tell = slide => story.forEach((line, i) => say(slide, line, 0.86, i === story.length - 1 ? 1.5 : 0.7));
  let slide = 1;
  if (post.couplet) {
    const lines = post.couplet.lines.map(displayLine);
    lines.forEach((line, i) => say(slide, line, 0.8, i === lines.length - 1 ? 1.4 : 0.7));
    say(++slide, deva.bhavarth, 0.86, 1.3);
    slide++;
    say(slide, `${deva.title}।`, 0.76, 1.1, 2.5);
    tell(slide);
  } else {
    say(slide, `${deva.title}।`, 0.76, 1.1, 2.5);
    if (story.length) tell(slide);
    else say(slide, deva.hook, 0.84, 1.4);
    slide++;
  }
  const poem = deva.poem;
  const half = poem.length >= 6 ? Math.ceil(poem.length / 2) : -1;
  poem.forEach((line, i) => {
    const last = i === poem.length - 1;
    const pause = last ? 0.9 : i + 1 === half ? 1.4 : i % 2 === 0 ? 0.55 : 1.1;
    say(slide, line, i % 2 === 0 ? 0.82 : 0.8, pause);
  });
  say(slide, poem[poem.length - 1].replace(/,\s*/, "... "), 0.72, 1.6);
  const outroSlide = slide + 1;
  for (const o of OUTRO) say(outroSlide, o.text, o.speed, o.pause, o.gain);
  return { segments, slides: slide, outroSlide };
}

const DEVA_SCHEMA = {
  type: "object",
  properties: {
    title: { type: "string" },
    hook: { type: "string" },
    bhavarth: { type: "string" },
    story: { type: "array", items: { type: "string" } },
    poem: { type: "array", items: { type: "string" } },
  },
  required: ["title", "hook", "bhavarth", "story", "poem"],
};

/** The post's Roman Hinglish, written in Devanagari word for word (Gemini), checked line for line. */
export async function toDevanagari({ gemini, post }) {
  const prompt = [
    "Neeche diye Hinglish (Roman) text ko Devanagari lipi mein likho, taaki koi Hindi bolne wala use sahi padh sake.",
    "- Har shabd wahi rakho, koi shabd na badlo, na jodo, na hatao. Sirf lipi badlo.",
    "- Urdu shabdon mein nukta lagao (waqt → वक़्त, zindagi → ज़िंदगी, khud → ख़ुद).",
    "- Comma aur full stop wahi rakho; full stop ko । likho.",
    "- poem aur story mein utni hi lines rakho jitni di gayi hain.",
    "- English ke shabd bhi Devanagari mein likho (office → ऑफ़िस, phone → फ़ोन, laptop → लैपटॉप); koi Roman akshar na bache.",
    JSON.stringify({ title: post.title, hook: post.hook || "", bhavarth: post.bhavarth || "", story: post.story || [], poem: post.poem }, null, 2),
  ].join("\n");
  const deva = await gemini.json({ system: "Tum ek saavdhan Hindi lipyantaran (transliteration) sahayak ho.", prompt, schema: DEVA_SCHEMA, maxTokens: 2000 });
  const fields = [deva.title, ...(post.hook ? [deva.hook] : []), ...(post.bhavarth ? [deva.bhavarth] : []), ...(deva.poem || []), ...(post.story?.length ? deva.story || [] : [])];
  if ((post.story || []).length !== (post.story?.length ? (deva.story || []).length : 0)) throw new JobError(`Devanagari story has ${deva.story?.length} lines, expected ${post.story.length}`, { kind: "retryable" });
  if ((deva.poem || []).length !== post.poem.length) throw new JobError(`Devanagari poem has ${deva.poem?.length} lines, expected ${post.poem.length}`, { kind: "retryable" });
  // Gemini sometimes leaves a word or two in Roman (IT, PG, a brand name): send just those lines back once
  // or twice to be rewritten fully in Devanagari before giving up.
  const roman = f => /[A-Za-z]{2,}/.test(f || "");
  for (let round = 0; round < 2 && fields.some(roman); round++) {
    const fix = { title: roman(deva.title) ? [deva.title] : [], hook: roman(deva.hook) ? [deva.hook] : [], bhavarth: roman(deva.bhavarth) ? [deva.bhavarth] : [], story: deva.story || [], poem: deva.poem || [] };
    const lines = [...fix.title, ...fix.hook, ...fix.bhavarth, ...fix.story, ...fix.poem].filter(roman);
    const { lines: fixed = [] } = await gemini.json({
      system: "Tum ek saavdhan Hindi lipyantaran (transliteration) sahayak ho.",
      prompt: ["In lines mein jo bhi Roman/English akshar ya shabd bache hain unhe Devanagari mein likho (IT → आईटी, PG → पीजी, office → ऑफ़िस). Baaki line bilkul waisi hi rakho. Utni hi lines lautao, usi kram mein.", JSON.stringify({ lines }, null, 2)].join("\n"),
      schema: { type: "object", properties: { lines: { type: "array", items: { type: "string" } } }, required: ["lines"] },
      maxTokens: 1500,
    });
    if (fixed.length !== lines.length) continue;
    const swap = new Map(lines.map((l, i) => [l, fixed[i]]));
    const put = v => (swap.has(v) ? swap.get(v) : v);
    deva.title = put(deva.title);
    deva.hook = put(deva.hook);
    deva.bhavarth = put(deva.bhavarth);
    deva.story = (deva.story || []).map(put);
    deva.poem = (deva.poem || []).map(put);
    fields.splice(0, fields.length, deva.title, ...(post.hook ? [deva.hook] : []), ...(post.bhavarth ? [deva.bhavarth] : []), ...(deva.poem || []), ...(post.story?.length ? deva.story || [] : []));
  }
  if (fields.some(f => !/[ऀ-ॿ]/.test(f || "") || roman(f))) throw new JobError("Devanagari text still has Roman words", { kind: "retryable" });
  return deva;
}
