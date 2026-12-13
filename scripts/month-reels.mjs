#!/usr/bin/env node
import "dotenv/config";

import { execFile } from "node:child_process";
import fs from "node:fs";
import path from "node:path";
import { promisify } from "node:util";

import { frameHtml, renderCinematicReel, textCards } from "../src/cinema.js";
import { loadConfig, secretValues } from "../src/config.js";
import { createFootage } from "../src/footage.js";
import { createGemini } from "../src/gemini.js";
import { createLogger, registerSecrets } from "../src/logger.js";
import { launchBrowser, overlayPage, renderPng } from "../src/render.js";
import { CATEGORIES } from "../src/themes.js";
import { VIRAL_CHECKED_ON, VIRAL_SONGS, songLabel } from "../src/viralSongs.js";
import { writePost } from "../src/writer.js";

// Makes a batch of silent Reels for the page owner to post from the Instagram app: a new Hinglish poem on
// real photos (cinematic style), no narration, no classical doha, no closing like/share card, and NO music. The owner adds a song from
// Instagram's own (licensed) music library and schedules each Reel in the app for its day at 19:00 IST.
// Output: output/month-reels/<NN>-<date>/reel.mp4 + post.txt, and SCHEDULE.md / schedule.csv listing for every
// Reel its date, caption (with hashtags) and the song to add (a currently viral one first, then a backup).
//
// Usage: npm run month-reels -- [--count 2] [--start 2026-11-07] [--out output/month-reels] [--schedule-only]

const run = promisify(execFile);
const ROOT = path.resolve(path.dirname(new URL(import.meta.url).pathname), "..");
const option = (name, fallback) => {
  const i = process.argv.indexOf(`--${name}`);
  return i >= 0 ? process.argv[i + 1] : fallback;
};

const config = loadConfig();
registerSecrets(secretValues(config));
const logger = createLogger({ level: config.logLevel, logDir: config.logDir, context: { cmd: "month-reels" } });

const tomorrow = () => {
  const d = new Date(Date.now() + 86400000);
  return new Intl.DateTimeFormat("en-CA", { timeZone: config.timezone }).format(d);
};
const count = Math.max(1, Math.min(31, Number(option("count", "2"))));
const start = option("start", tomorrow());
const outRoot = path.resolve(ROOT, option("out", "output/month-reels"));
const addDays = (date, n) => new Date(Date.parse(`${date}T12:00:00Z`) + n * 86400000).toISOString().slice(0, 10);
// Viral songs only, so the poems stay with the moods those songs carry: yaadein, pyaar, dard and healing.
const SONG_POOL = VIRAL_SONGS;
const BATCH_CATEGORIES = CATEGORIES.filter(c => ["past", "love", "healing"].includes(c.id));
const normTitle = t => String(t).toLowerCase().replace(/[^a-z\s]/g, "").replace(/\s+/g, " ").trim();
const titleCase = t => String(t).trim().replace(/\b([a-z])/g, c => c.toUpperCase());
const sleep = ms => new Promise(resolve => setTimeout(resolve, ms));

/** fetch for Unsplash that waits out its hourly request limit (50/hour on a demo key) instead of failing. */
function unsplashFetch() {
  let remaining = Infinity;
  // a slow photo download is tried again (3 times, with a longer timeout) instead of failing the Reel
  const patient = async (url, options) => {
    for (let attempt = 1; ; attempt++) {
      try {
        return await fetch(url, attempt === 1 ? options : { ...options, signal: AbortSignal.timeout(120000) });
      } catch (error) {
        if (attempt >= 4 || !["TimeoutError", "AbortError", "TypeError"].includes(error.name)) throw error;
        logger.info("Photo request timed out; trying again", { attempt });
        await sleep(5000 * attempt);
      }
    }
  };
  return async function throttled(url, options) {
    if (!String(url).includes("api.unsplash.com")) return patient(url, options);
    for (;;) {
      if (remaining <= 1) {
        logger.info("Unsplash hourly limit reached; waiting 61 minutes, then going on");
        await sleep(61 * 60000);
        remaining = Infinity;
      }
      const res = await patient(url, options);
      const left = res.headers.get("x-ratelimit-remaining");
      if (left !== null) remaining = Number(left);
      if (res.status === 403 && remaining <= 1) continue; // rate-limited: wait and repeat this request
      return res;
    }
  };
}

/** Seconds a card stays up: enough to read it twice at an easy pace. */
const readSeconds = (text, base, perChar) => Math.max(3.5, base + String(text).length * perChar);

/**
 * Card times (seconds) and photo sections for a doha-free post, paced for reading instead of a voice.
 * No closing like/share card: the Reel ends on the poem's last lines, held a little longer.
 */
function timeline(post) {
  const cards = textCards({ ...post, couplet: null, brand: config.brandName }).filter(card => card.name !== "outro");
  let t = 0.3;
  const timed = cards.map((card, i) => {
    const k = Number(card.name.split("-")[1]);
    const text = card.name === "cover" ? `${post.title} ${post.hook}` : post.poem.slice((k - 1) * 2, k * 2).join(" ");
    const seconds = readSeconds(text, card.name === "cover" ? 2.4 : 1.8, 0.058) + (i === cards.length - 1 ? 1.2 : 0);
    const out = { ...card, from: t, to: t + seconds };
    t += seconds + 0.25;
    return out;
  });
  const total = timed.at(-1).to + 0.4;
  const pairs = timed.filter(c => c.name.startsWith("pair-"));
  const half = pairs[Math.ceil(pairs.length / 2) - 1];
  const cuts = [0, pairs[0].from - 0.2, ...(pairs.length > 1 ? [half.to + 0.05] : [])];
  const sections = cuts.map((from, i) => ({ from, to: cuts[i + 1] ?? total }));
  return { cards: timed, sections, total };
}

/** The caption to paste in the app: the post's caption, the original-writing credit and the hashtags. */
const appCaption = post => [post.caption, `Mool rachna — ${config.brandName}`, post.hashtags.join(" ")].join("\n\n");

/** The chosen song, plus a backup of the same mood (viral ones first) in case the first is not in the app. */
function songsFor(post, taken) {
  const first = SONG_POOL.find(s => s.id === post.songId);
  const others = SONG_POOL.filter(s => s.id !== first?.id);
  const backup = others.find(s => s.moods.includes(post.mood) && !taken.has(s.id)) || others.find(s => s.moods.includes(post.mood)) || others.find(s => !taken.has(s.id));
  return { first, backup };
}

async function main() {
  if (process.argv.includes("--schedule-only")) return writeSchedule();
  const history = JSON.parse((await run("git", ["show", "origin/poet-state:state/history.json"], { cwd: ROOT, maxBuffer: 1 << 26 })).stdout);
  const recent = [...(history.posts || [])].sort((a, b) => String(b.createdAt).localeCompare(String(a.createdAt)));
  const gemini = createGemini({ apiKey: config.geminiApiKey, model: config.geminiModel, fallbackModels: config.geminiFallbackModels });
  const footage = createFootage({ accessKey: (process.env.UNSPLASH_ACCESS_KEY || "").trim(), usedFile: path.join(ROOT, ".voice-work", "used-photos.json"), fetchImpl: unsplashFetch() });
  if (!footage.available) throw new Error("UNSPLASH_ACCESS_KEY is missing in .env: the Reels need real photos");
  fs.mkdirSync(path.join(ROOT, ".voice-work"), { recursive: true });

  const browser = await launchBrowser({ chromiumPath: config.chromiumPath });
  // Reels already in the folder (an earlier, interrupted run) are kept and count as made.
  const metaOf = d => JSON.parse(fs.readFileSync(path.join(outRoot, d, "meta.json"), "utf8"));
  const existing = fs.existsSync(outRoot) ? fs.readdirSync(outRoot).filter(d => fs.existsSync(path.join(outRoot, d, "meta.json"))).sort() : [];
  const made = existing.map(metaOf).map(m => ({ id: m.id, title: m.title, topic: m.topic, poem: m.poem, caption: m.caption_raw, category: m.category, songId: m.songId, createdAt: m.createdAt }));
  const failed = [];
  // Songs are rotated by us (no song in the last 3 Reels again), so the writer is not told about older songs.
  const forWriter = posts => posts.map(({ song, ...rest }) => rest);
  try {
    for (let i = 0; i < count; i++) {
      const date = addDays(start, i);
      const id = `${String(i + 1).padStart(2, "0")}-${date}`;
      if (existing.includes(id)) continue;
      const category = BATCH_CATEGORIES[i % BATCH_CATEGORIES.length];
      const log = logger.child({ reel: id, category: category.id });
      const lastSongs = made.slice(-3).map(p => p.songId);
      const songs = SONG_POOL.filter(s => !lastSongs.includes(s.id));
      const avoid = made.flatMap(p => [p.topic, `Title "${p.title}" jaisa ya isi shabd se shuru hone wala title nahi`]);
      try {
        // a title already used in this batch is not allowed: write again (up to 3 times)
        const usedTitles = new Set(made.map(p => normTitle(p.title)));
        let draft;
        for (let attempt = 1; attempt <= 3; attempt++) {
          draft = await writePost({ gemini, brand: config.brandName, category, candidates: [], recent: forWriter([...made].reverse().concat(recent)), runTopics: avoid, maxAttempts: config.jobMaxAttempts, logger: log, songs });
          if (!usedTitles.has(normTitle(draft.title))) break;
          log.info("Title already used in this batch; writing again", { title: draft.title });
          if (attempt === 3) throw new Error(`Title "${draft.title}" repeats an earlier Reel`);
        }
        draft.title = titleCase(draft.title);
        const post = { ...draft, id, date, category: category.id, couplet: null, bhavarth: "" };
        const { first, backup } = songsFor(post, new Set(lastSongs));

        const dir = path.join(outRoot, id);
        const tmp = fs.mkdtempSync(path.join(ROOT, ".voice-work", `month-${id}-`));
        try {
          const { cards, sections, total } = timeline(post);
          const photos = await footage.photosFor(post, sections.length, path.join(tmp, "photos"));
          const cardFiles = [];
          for (const card of cards) cardFiles.push({ file: await renderPng(browser, { html: overlayPage(card.html), file: path.join(tmp, `card-${card.name}.png`) }), from: card.from, to: card.to });
          const frame = await renderPng(browser, { html: overlayPage(frameHtml(config.brandName)), file: path.join(tmp, "frame.png") });
          // a silent track: the song is added in the Instagram app
          const silence = path.join(tmp, "silence.m4a");
          await run("ffmpeg", ["-v", "error", "-y", "-f", "lavfi", "-i", "anullsrc=r=44100:cl=stereo", "-t", total.toFixed(2), "-c:a", "aac", "-b:a", "64k", silence]);
          fs.mkdirSync(dir, { recursive: true });
          const { seconds } = await renderCinematicReel({ photos: sections.map((s, k) => ({ ...s, file: photos[k].file })), cards: cardFiles, frame, audio: silence, total, file: path.join(dir, "reel.mp4") });
          const entry = { id, date, category: category.id, title: post.title, hook: post.hook, scene: post.scene, mood: post.mood, seconds, caption: appCaption(post), song: songLabel(first), songViral: Boolean(first?.viral), backup: songLabel(backup), poem: post.poem, topic: post.topic, caption_raw: post.caption, hashtags: post.hashtags, songId: post.songId, createdAt: new Date().toISOString() };
          fs.writeFileSync(path.join(dir, "post.txt"), `${post.title}\nPost: ${date}, 19:00 IST\nSong: ${entry.song}${entry.songViral ? " (viral)" : ""}\nBackup song: ${entry.backup}\n\n--- Caption (copy below) ---\n${entry.caption}\n`);
          fs.writeFileSync(path.join(dir, "meta.json"), `${JSON.stringify(entry, null, 2)}\n`);
          made.push({ ...post, songId: post.songId, createdAt: entry.createdAt });
          log.info(`Reel ${i + 1}/${count} ready`, { title: post.title, seconds, song: entry.song });
        } finally {
          fs.rmSync(tmp, { recursive: true, force: true });
        }
      } catch (error) {
        failed.push(id);
        log.error("Reel failed; run the same command again to make only the missing ones", { error });
      }
    }
  } finally {
    await browser.close();
  }
  writeSchedule();
  if (failed.length) {
    logger.error("Some Reels are missing; run the same command again", { failed });
    process.exitCode = 1;
  }
}

/** SCHEDULE.md and schedule.csv for every Reel in the folder (earlier batches included). */
function writeSchedule() {
  const entries = fs
    .readdirSync(outRoot)
    .filter(d => fs.existsSync(path.join(outRoot, d, "meta.json")))
    .sort()
    .map(d => JSON.parse(fs.readFileSync(path.join(outRoot, d, "meta.json"), "utf8")))
    .map(e => ({ ...e, title: titleCase(e.title) }));
  // After npm run add-music the Reels carry Pixabay music and GitHub Actions posts them: nothing to do in the app.
  const withMusic = entries.length > 0 && entries.every(e => e.music);
  const intro = withMusic
    ? [`# ${config.brandName}: Reels posted automatically`, "", "Every Reel already has its music (Pixabay, royalty-free). GitHub Actions posts each one on its date at **19:00 IST** with the caption below: nothing to do in the app.", ""]
    : [
        `# ${config.brandName}: Reels to schedule in the Instagram app`,
        "",
        `Every Reel is silent. Song list checked on ${VIRAL_CHECKED_ON}: trends move fast, so if a song marked ↗ (trending) in Instagram's music picker fits better, use it.`,
        "",
        "**For each Reel:** Instagram → + → Reel → pick `reel.mp4` → Next → **Add audio** → search the song → choose the part that fits → turn the original audio down to 0 → Next → paste the caption → **More options → Schedule** → the date, **9:30 PM** → Schedule.",
        "",
      ];
  const songLines = e => (e.music ? [`- Music (in the video): **${e.music.title}** (Pixabay)`] : [`- Song: **${e.song}**${e.songViral ? " (viral now)" : ""}`, `- Backup song: ${e.backup}`]);
  const md = [...intro, ...entries.flatMap(e => [`## ${e.id.slice(0, 2)} · ${e.date} · 19:00 — ${e.title}`, "", `- File: \`${e.id}/reel.mp4\` (${Math.round(e.seconds)} s)`, ...songLines(e), "", "```", e.caption, "```", ""])].join("\n");
  fs.writeFileSync(path.join(outRoot, "SCHEDULE.md"), md);
  const csv = (v) => `"${String(v).replace(/"/g, '""')}"`;
  fs.writeFileSync(path.join(outRoot, "schedule.csv"), ["#,date,time,title,file,song,backup_song,caption", ...entries.map(e => [e.id.slice(0, 2), e.date, "19:00", e.title, `${e.id}/reel.mp4`, e.music ? `${e.music.title} (Pixabay, in the video)` : e.song, e.music ? "" : e.backup, e.caption].map(csv).join(","))].join("\n") + "\n");
  // Every video in one folder, named in posting order, with the schedule beside them: easy to AirDrop.
  const all = path.join(outRoot, "All Reels");
  fs.rmSync(all, { recursive: true, force: true });
  fs.mkdirSync(all, { recursive: true });
  const day = date => new Date(`${date}T12:00:00Z`).toLocaleDateString("en-GB", { day: "numeric", month: "short", timeZone: "UTC" });
  for (const e of entries) {
    const name = `${e.id.slice(0, 2)} - ${day(e.date)} - ${e.title.replace(/[\\/:*?"<>|]/g, "")}.mp4`;
    fs.copyFileSync(path.join(outRoot, e.id, "reel.mp4"), path.join(all, name));
  }
  fs.copyFileSync(path.join(outRoot, "SCHEDULE.md"), path.join(all, "SCHEDULE.md"));
  logger.info("Schedule written", { reels: entries.length, file: path.join(outRoot, "SCHEDULE.md"), folder: all });
}

main().catch(error => {
  logger.error("Month Reels failed", { error });
  process.exitCode = 1;
});
