import fs from "node:fs";
import path from "node:path";

import { createGemini } from "./gemini.js";
import { createHistory } from "./history.js";
import { createInstagram } from "./instagramPublisher.js";
import { safeErrorText } from "./logger.js";
import { createDatedReels, createMediaHost, createVoiceReels, validatePublicMedia } from "./mediaHost.js";
import { audioName, voiceCredit } from "./music.js";
import { SIZE, buildSlides, displayLine, formPhrase, launchBrowser, renderJpeg } from "./render.js";
import { loadCorpus } from "./sources.js";
import { pickCategories } from "./themes.js";
import { findIdeas } from "./storyScout.js";
import { performanceNotes } from "./insights.js";
import { fetchTrends } from "./trends.js";
import { planSlots } from "./slots.js";
import { CATEGORY_MOOD, songById, songLine, songsFor } from "./songs.js";
import { keptForCarousel as defaultKeptForCarousel } from "./voice.js";
import { localDate, sleep } from "./util.js";
import { writePost } from "./writer.js";

// generate: drafts POSTS_PER_RUN posts (different categories), saves slides, the Reel (slides + music) and
//           post.md under output/<date>/<post-id>/ and records them in state/history.json and posts_log.csv.
// publishNext: when PUBLISH_TO_INSTAGRAM=true, publishes the oldest draft as an Instagram carousel and,
//           right after it, its Reel in the owner's voice, if the Mac has made one (scripts/voice-worker.mjs).
// tick: what the schedule runs; publishes one Reel a day at 19:00 IST, exactly on time, never more than one post a day.

const FORM_ROMAN = { "साखी": "sakhi", "दोहा": "doha", "सोरठा": "sortha" };

export function historyFor(config) {
  return createHistory({ stateDir: config.stateDir, csvFile: "posts_log.csv" });
}

/**
 * The caption exactly as it goes to Instagram: text, the suggested Bollywood song, credits, hashtags.
 * The Reel's caption also credits its background music.
 */
export function fullCaption(post, brand, { reel = false } = {}) {
  const credits = [
    post.couplet
      ? `${FORM_ROMAN[post.couplet.form] || "doha"}: ${post.couplet.poetRoman} · ${post.couplet.workRoman} (${post.couplet.year}), ${post.couplet.number}\nKavita: mool rachna — ${brand}`
      : `Mool rachna — ${brand}`,
    reel ? voiceCredit(brand) : "",
  ].filter(Boolean);
  return [post.caption, songLine(post.song), credits.join("\n"), post.hashtags.join(" ")].filter(Boolean).join("\n\n");
}

/** Adds what older drafts lack: a mood and a suggested song. */
function ensureSong(post, { history }) {
  if (post.mood && post.song) return post;
  const mood = post.mood || CATEGORY_MOOD[post.category] || "soch";
  return history.update(post.id, { mood, song: post.song || songsFor(mood, history.recent().filter(p => p.id !== post.id))[0] || null });
}

function shuffle(items, random) {
  const out = [...items];
  for (let i = out.length - 1; i > 0; i--) {
    const j = Math.floor(random() * (i + 1));
    [out[i], out[j]] = [out[j], out[i]];
  }
  return out;
}

function postMarkdown(post, brand) {
  const c = post.couplet;
  return `# ${post.title} — ${brand} (DRAFT)

**Tareekh:** ${post.date}  ·  **Status:** ${post.status}  ·  **Category:** ${post.categoryName}
**Slides:** ${post.slides.map(s => path.basename(s)).join(", ")} (1080×1350, carousel)

## A. Aaj ka vishay
- **Topic:** ${post.topic}
- **Real-life anubhav:** ${post.realLife}
- **Reader se judaav:** ${post.audienceConnect}

## B. Source
${
  c
    ? `- **Doha (mool shabd, edition se hoobahoo):**\n  > ${c.lines.map(displayLine).join("\n  > ")}\n- **Kavi:** ${c.poet} (${c.poetRoman})\n- **Kitaab:** ${c.work} (${c.year}), ${c.editor} — ${c.form} ${c.number}\n- **Source URL:** ${c.url}\n- **Permanent link (jis version se match kiya):** ${c.permalink}\n- **Verification:** VERIFIED — text live Wikisource page (revision ${c.revid}) par hoobahoo mila, ${post.createdAt}\n- **Copyright:** ${c.rights}\n- **Bhavarth (hamari samajh, shabdsah anuvaad nahi):** ${post.bhavarth}`
    : `- Is post mein koi classical quote nahi hai. Poori rachna **Mool Rachna — ${brand}** hai.`
}

${post.idea ? `## Kahani ka idea (story scout)\n- **Trend:** ${post.idea.trend}  ·  **Abhi kyun:** ${post.idea.whyNow}\n- **Kirdaar:** ${post.idea.character}\n\n` : ""}${post.story?.length ? `## Kahani\n${post.story.map(line => `> ${line}`).join("\n")}\n\n` : ""}## C. Kavita — Mool Rachna — ${brand}${c ? ` (prerna: ${formPhrase({ form: c.form, poet: { roman: c.poetRoman } })})` : ""}
**${post.title}**

${post.poem.map(line => `> ${line}`).join("\n")}

## D. Caption (Instagram par jaisa jayega)
${fullCaption(post, brand)}

## E. Reel
- Aapki awaaz wali Reel Mac par banti hai (scripts/voice-worker.mjs) aur ${"`poet-voice`"} branch par rakhi jaati hai. Taiyaar na ho toh sirf carousel jaata hai.
- **Reel caption ka credit:** ${voiceCredit(brand)}
- **Mood:** ${post.mood || "-"}  ·  **Sujhaya gaana:** ${post.song ? `${post.song.title} — ${post.song.film} (${post.song.year}); sirf naam caption mein, gaana post mein nahi` : "-"}

## Visual
- Scene: ${post.scene}
- Cover hook: ${post.hook}
`;
}

export async function generate({ config, logger, count = config.postsPerRun, now = new Date(), deps = {} }) {
  const history = deps.history || historyFor(config);
  const gemini = deps.gemini || createGemini({ apiKey: config.geminiApiKey, model: config.geminiModel, fallbackModels: config.geminiFallbackModels });
  const random = deps.random || Math.random;
  const date = localDate(now, config.timezone);
  const recent = history.recent();
  const categories = pickCategories(count, recent, random);
  const corpus = deps.corpus || (await loadCorpus({ userAgent: `PoetryPageBot/1.0 (${config.botContact})`, logger }));
  const used = new Set(recent.map(p => p.couplet?.id).filter(Boolean));
  const sameDay = recent.filter(p => p.date === date).length;
  // The story scout turns today's trends, the season and this week's mood into one story idea per category.
  const trends = deps.trends || (await fetchTrends({ logger }));
  const ideas = deps.ideas || (await findIdeas({ gemini, categories, recent, trends, date, logger, performance: performanceNotes(history.load ? history.load() : recent) }));

  const browser = deps.browser || (await launchBrowser({ chromiumPath: config.chromiumPath }));
  const made = [];
  const runTopics = [];
  try {
    for (const [index, category] of categories.entries()) {
      const id = `${date}-${sameDay + index + 1}`;
      const log = logger.child({ post: id, category: category.id });
      try {
        // Equal share per poet; poets already used in this run sit out (while another poet is left), so one run mixes voices.
        const runPoets = new Set(made.map(p => p.couplet?.poetRoman).filter(Boolean));
        const unused = corpus.filter(c => !used.has(c.id));
        const fresh = unused.filter(c => !runPoets.has(c.source.poet.roman));
        const byPoet = Map.groupBy(fresh.length ? fresh : unused, c => c.source.poet.roman);
        const candidates = shuffle([...byPoet.values()].flatMap(group => shuffle(group, random).slice(0, 25)), random);
        const draft = await writePost({ gemini, brand: config.brandName, category, candidates, recent, runTopics, maxAttempts: config.jobMaxAttempts, logger: log, idea: ideas.get(category.id) || null });
        const c = draft.couplet;
        if (c) used.add(c.id);
        runTopics.push(draft.topic);

        const dir = path.join(config.outputDir, date, id);
        const { slides } = buildSlides(draft, { brandName: config.brandName, seed: [...id].reduce((a, ch) => a * 31 + ch.charCodeAt(0), 7) });
        const files = [];
        for (const [i, html] of slides.entries()) files.push(await renderJpeg(browser, { html, file: path.join(dir, `slide-${i + 1}.jpg`) }));

        const post = {
          id,
          date,
          createdAt: new Date().toISOString(),
          status: "draft",
          category: category.id,
          categoryName: category.name,
          topic: draft.topic,
          realLife: draft.realLife,
          audienceConnect: draft.audienceConnect,
          title: draft.title,
          hook: draft.hook,
          story: draft.story,
          idea: draft.idea || null,
          poem: draft.poem,
          bhavarth: draft.bhavarth,
          caption: draft.caption,
          hashtags: draft.hashtags,
          scene: draft.scene,
          couplet: c && {
            id: c.id,
            number: c.number,
            lines: c.lines,
            poet: c.source.poet.hi,
            poetRoman: c.source.poet.roman,
            work: c.source.work.hi,
            workRoman: c.source.work.roman,
            editor: c.source.editor,
            year: c.source.year,
            form: c.source.form,
            rights: c.source.rights,
            url: c.url,
            permalink: c.permalink,
            revid: c.revid,
          },
          slides: files,
          mood: draft.mood,
          song: songById(draft.songId),
        };
        history.add(post);
        fs.writeFileSync(path.join(dir, "post.md"), postMarkdown(post, config.brandName));
        made.push(post);
        log.info("Draft ready", { title: post.title, couplet: c?.id || "none", slides: files.length, song: post.song?.id, dir });
      } catch (error) {
        log.error("Post could not be drafted", { error });
      }
    }
  } finally {
    if (!deps.browser) await browser.close();
  }
  return made;
}

/** Re-renders the slides and post.md of every unpublished draft (after a brand or design change). */
export async function rerenderDrafts({ config, logger, deps = {} }) {
  const history = deps.history || historyFor(config);
  const drafts = history.load().filter(p => p.status === "draft");
  const browser = await launchBrowser({ chromiumPath: config.chromiumPath });
  try {
    for (const post of drafts) {
      const c = post.couplet;
      const couplet = c && { number: c.number, lines: c.lines, source: { poet: { hi: c.poet, roman: c.poetRoman }, work: { roman: c.workRoman }, year: c.year, form: c.form } };
      const { slides } = buildSlides({ ...post, couplet }, { brandName: config.brandName, seed: [...post.id].reduce((a, ch) => a * 31 + ch.charCodeAt(0), 7) });
      const dir = path.dirname(post.slides[0]);
      for (const [i, html] of slides.entries()) await renderJpeg(browser, { html, file: path.join(dir, `slide-${i + 1}.jpg`) });
      fs.writeFileSync(path.join(dir, "post.md"), postMarkdown(post, config.brandName));
      logger.info("Draft re-rendered", { post: post.id, brand: config.brandName });
    }
  } finally {
    await browser.close();
  }
  return drafts;
}

/**
 * Publishes one draft. format "reel": the oldest draft whose voice Reel the Mac has made, as a Reel; if none
 * is ready, the slot falls back to a carousel so nothing is missed. format "carousel": the oldest draft
 * that has no voice Reel (those are kept for the Reel slots), or else the oldest draft.
 * publishAt (Date): get the container ready first, then wait and publish at that moment.
 * date (YYYY-MM-DD): for a Reel slot, a ready-made Reel for that date (REELS_BRANCH, music already in it)
 * is posted before any draft.
 */
export async function publishNext({ config, logger, publishAt, format = "carousel", date = "", deps = {} }) {
  const keptForCarousel = deps.keptForCarousel || defaultKeptForCarousel;
  if (!config.publishEnabled) {
    logger.info("PUBLISH_TO_INSTAGRAM is false: drafts only, nothing published.");
    return null;
  }
  const history = deps.history || historyFor(config);
  const ig = deps.instagram || createInstagram({ host: config.instagramApiHost, version: config.graphApiVersion, userId: config.instagramUserId, token: config.instagramToken, appSecret: config.metaAppSecret });

  // A crash between media_publish and recording leaves a post in "publishing": settle it first, never post twice.
  const pending = history.load().find(p => p.status === "publishing" && p.containerId);
  if (pending) {
    const { status_code: code } = await ig.containerStatus(pending.containerId);
    if (code === "PUBLISHED") {
      const match = (await ig.recentMedia()).find(m => String(m.caption || "").startsWith(pending.caption.slice(0, 60)));
      const done = history.update(pending.id, { status: "published", mediaId: match?.id || "", permalink: match?.permalink || "", publishedAt: match?.timestamp || new Date().toISOString() });
      logger.info("Earlier publish confirmed", { post: pending.id, permalink: match?.permalink });
      return done;
    }
    if (code !== "FINISHED") {
      history.update(pending.id, { status: "draft", containerId: "" });
      logger.warn("Earlier container unusable; post goes back to draft", { post: pending.id, code });
    } else {
      return finish(pending, pending.containerId, pending.format || "carousel");
    }
  }

  // A ready-made Reel for this date comes first; it is recorded in history as reel-<date>.
  let dated = null;
  if (format === "reel" && date && config.reelsEnabled) {
    dated = await (deps.datedReels || createDatedReels(config)).find(date).catch(error => (logger.warn("Dated Reel lookup failed; using the drafts", { date, error }), null));
  }
  if (dated) {
    const id = `reel-${date}`;
    const known = history.load().find(p => p.id === id);
    if (known?.status === "published") {
      logger.info("The Reel for this date is already published", { post: id });
      return known;
    }
    if (!known) {
      const m = dated.meta;
      history.add({ id, date, createdAt: new Date().toISOString(), status: "draft", dated: true, category: m.category || "", topic: m.topic || "", title: m.title || "", poem: m.poem || [], caption: m.caption, hashtags: m.hashtags || [], mood: m.mood || "", music: m.music || null, slides: [] });
    } else if (known.status !== "draft") {
      history.update(id, { status: "draft" });
    }
  }

  // Dated Reels have no slides, so they are never picked as an ordinary draft.
  const drafts = history.load().filter(p => p.status === "draft" && !p.dated);
  if (!drafts.length && !dated) {
    logger.info("No draft waiting to be published.");
    return null;
  }
  const voices = deps.voiceReels || createVoiceReels(config);
  const voiceFor = async post => (config.reelsEnabled ? voices.find(post).catch(error => (logger.warn("Voice Reel lookup failed", { post: post.id, error }), null)) : null);

  let post = dated ? history.load().find(p => p.id === `reel-${date}`) : null;
  let voice = null;
  if (dated) {
    // nothing to choose
  } else if (format === "reel") {
    for (const candidate of drafts) if ((voice = await voiceFor(candidate))) { post = candidate; break; }
    if (!post) logger.warn("No voice Reel ready (the Mac makes them); this slot posts a carousel instead");
  } else {
    // a draft the Mac leaves for this slot, then any draft without a voice Reel (never waste a ready Reel)
    for (const candidate of drafts) if (keptForCarousel(candidate) && !(await voiceFor(candidate))) { post = candidate; break; }
    if (!post) for (const candidate of drafts) if (!(await voiceFor(candidate))) { post = candidate; break; }
  }
  post ??= drafts[0];
  const as = voice || dated ? "reel" : "carousel";
  const log = logger.child({ post: post.id, as });
  const host = deps.mediaHost || createMediaHost(config, { logger: log });
  const hosted = [];
  try {
    await ig.checkAccount();
    const limit = await ig.publishingLimit();
    if (limit.total && limit.used >= limit.total) {
      log.warn("Instagram API publishing limit reached; trying again next run", limit);
      return null;
    }
    if (!dated) post = ensureSong(post, { history });
    let containerId;
    if (dated) {
      containerId = await ig.createReel({ videoUrl: dated.url, caption: dated.meta.caption, audioName: dated.meta.audioName || "" });
      await ig.waitForContainer(containerId, { timeoutMs: 600000, intervalMs: 8000 });
    } else if (voice) {
      containerId = await ig.createReel({ videoUrl: voice.url, caption: fullCaption(post, config.brandName, { reel: true }), audioName: audioName(config.brandName, { voice: true }) });
      await ig.waitForContainer(containerId, { timeoutMs: 600000, intervalMs: 8000 });
    } else {
      const children = [];
      for (const file of post.slides) {
        const media = await host.upload(file);
        hosted.push(media.ref);
        await (deps.validateMedia || validatePublicMedia)(media.url, SIZE);
        children.push(await ig.createCarouselItem(media.url));
      }
      for (const child of children) await ig.waitForContainer(child);
      containerId = await ig.createCarousel(children, fullCaption(post, config.brandName));
      await ig.waitForContainer(containerId);
    }
    const wait = publishAt ? publishAt.getTime() - Date.now() : 0;
    if (wait > 0) {
      log.info(`${as === "reel" ? "Reel" : "Carousel"} ready; publishing exactly at the slot time`, { at: publishAt.toISOString(), waitSeconds: Math.round(wait / 1000) });
      await (deps.sleepFn || sleep)(wait);
    }
    history.update(post.id, { status: "publishing", containerId, format: as });
    return await finish(post, containerId, as);
  } catch (error) {
    if (error.kind === "ambiguous") {
      log.warn("Publish outcome unknown; the next run checks the container before doing anything else", { error });
      throw error;
    }
    const attempts = (post.attempts || 0) + 1;
    const giveUp = error.kind === "permanent" || attempts >= config.jobMaxAttempts;
    history.update(post.id, { attempts, lastError: safeErrorText(error), ...(giveUp ? { status: "failed" } : {}) });
    log.error(giveUp ? "Publish failed; post marked failed" : "Publish failed; will retry next run", { error, attempts });
    throw error;
  } finally {
    for (const ref of hosted) await host.remove(ref);
  }

  async function finish(target, containerId, as) {
    try {
      const mediaId = await ig.publishContainer(containerId);
      const info = await ig.mediaInfo(mediaId).catch(() => ({}));
      const done = history.update(target.id, { status: "published", format: as, mediaId, permalink: info.permalink || "", publishedAt: info.timestamp || new Date().toISOString() });
      logger.info(`Published on Instagram as a ${as}`, { post: target.id, permalink: info.permalink });
      return done;
    } catch (error) {
      if (error.kind !== "ambiguous") history.update(target.id, { status: "draft", containerId: "" });
      throw error;
    }
  }
}

/**
 * Runs every slot that is due now (see slots.js), then makes sure the next slot has a draft waiting.
 * Safe to trigger any number of times: a slot is published at most once.
 */
export async function tick({ config, logger, now = () => new Date(), checkOnly = false, deps = {} }) {
  const history = deps.history || historyFor(config);
  const plan = () =>
    planSlots({ now: now(), timeZone: config.timezone, prepareAheadMinutes: config.prepareAheadMinutes, runGraceMinutes: config.runGraceMinutes, maxAttempts: config.jobMaxAttempts, getState: key => history.slot(key) });

  if (checkOnly) return { work: plan().some(s => s.action === "run" || s.action === "missed") };

  const ran = [];
  const missed = [];
  const attempted = new Set();
  for (;;) {
    const current = plan();
    for (const slot of current.filter(s => s.action === "missed")) {
      history.updateSlot(slot.key, { status: "missed", scheduledFor: slot.at.toISOString() });
      logger.error("Slot missed: no run published it within the grace window", { slot: slot.key, graceMinutes: config.runGraceMinutes });
      missed.push(slot.key);
    }
    const next = current.find(s => s.action === "run" && !attempted.has(s.key));
    if (!next) break;
    attempted.add(next.key);
    ran.push({ key: next.key, status: await runSlot(next, { config, logger, history, deps }) });
  }

  // Keep DRAFT_BUFFER drafts waiting (POSTS_PER_RUN at a time): the Mac voices them ahead, so Reels keep
  // going out on days it is off, and a slow Gemini or a source outage never delays a slot.
  const waiting = history.load().filter(p => p.status === "draft").length;
  if (ran.some(r => r.status !== "skipped") && waiting < config.draftBuffer) {
    try {
      await generate({ config, logger, count: Math.min(config.postsPerRun, config.draftBuffer - waiting), deps: { ...deps, history } });
    } catch (error) {
      logger.error("Next drafts could not be written; the next slot run tries again", { error });
    }
  }
  return { ran, missed };
}

/** The post already published on local date `date` (YYYY-MM-DD), if any: the page posts at most once a day. */
export function publishedOn(history, date, timeZone) {
  return history.load().find(p => p.status === "published" && p.publishedAt && localDate(new Date(p.publishedAt), timeZone) === date);
}

async function runSlot(slot, { config, logger, history, deps }) {
  const log = logger.child({ slot: slot.key, format: slot.format });
  const already = publishedOn(history, slot.date, config.timezone);
  if (already) {
    history.updateSlot(slot.key, { status: "skipped", scheduledFor: slot.at.toISOString(), lastError: `already posted today (${already.id})` });
    log.warn("A post already went out today; skipping this slot (max one post a day)", { post: already.id, permalink: already.permalink });
    return "skipped";
  }
  history.updateSlot(slot.key, { status: "running", scheduledFor: slot.at.toISOString(), attempts: (history.slot(slot.key)?.attempts || 0) + 1 });
  try {
    if (!config.publishEnabled) {
      history.updateSlot(slot.key, { status: "dry_run" });
      log.info("PUBLISH_TO_INSTAGRAM is false: slot recorded as a dry run, nothing published.");
      return "dry_run";
    }
    if (!history.load().some(p => p.status === "draft" || p.status === "publishing")) {
      log.warn("No draft waiting for this slot; writing one now");
      await generate({ config, logger: log, count: 1, deps: { ...deps, history } });
    }
    const post = await publishNext({ config, logger: log, publishAt: slot.at, format: slot.format, date: slot.date, deps: { ...deps, history } });
    if (post?.status !== "published") {
      history.updateSlot(slot.key, { status: "pending", lastError: "nothing published (no draft, or the API limit was reached)" });
      return "pending";
    }
    history.update(post.id, { slot: slot.key });
    history.updateSlot(slot.key, { status: "published", post: post.id, format: post.format, permalink: post.permalink, publishedAt: post.publishedAt, lastError: "" });
    return "published";
  } catch (error) {
    history.updateSlot(slot.key, { status: "pending", lastError: safeErrorText(error) });
    log.error("Slot run failed; a backup run will try again", { error });
    return "error";
  }
}
