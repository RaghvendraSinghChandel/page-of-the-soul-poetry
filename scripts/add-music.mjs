#!/usr/bin/env node
import "dotenv/config";

import { execFile } from "node:child_process";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { promisify } from "node:util";

import { ffmpegPath } from "../src/reel.js";

// Puts royalty-free music (Pixabay Music: free to use, no credit needed) into the month Reels, so they can be
// posted fully automatically (Instagram's API cannot add a song from the app's library).
//
// Music goes in assets/music/ (not committed), one folder per kind of Reel; tracks directly in assets/music/
// fit any Reel:
//   assets/music/yaadein/*.mp3  "past" Reels: memories, bachpan, purana ghar (nostalgic piano, bansuri)
//   assets/music/pyaar/*.mp3    "love" Reels: longing, heartbreak, intezaar (soft guitar, emotional flute)
//   assets/music/sukoon/*.mp3   "healing" Reels: self-respect, letting go (hopeful piano, calm sitar)
// Optional assets/music/tracks.json: { "file.mp3": { "title": "Sad Piano", "artist": "Lesfm", "start": 12 } }
// (start = seconds into the track where the Reel's music begins; default 0).
//
// Each Reel keeps its silent original as reel-silent.mp4; reel.mp4 gets the music (video stream copied, not
// re-encoded). meta.json records the track. Running again re-mixes from reel-silent.mp4.
//
// Usage: npm run add-music -- [--dir output/month-reels] [--music assets/music] [--push [--from YYYY-MM-DD]]
//   --push  also publishes every Reel dated after today (or from --from YYYY-MM-DD on) to the REELS_BRANCH (default poet-reels) of the GitHub repo as
//           reels/<date>/reel.mp4 + meta.json; GitHub Actions posts each one on its date at 21:30 IST.

const run = promisify(execFile);
const ROOT = path.resolve(path.dirname(new URL(import.meta.url).pathname), "..");
const option = (name, fallback) => {
  const i = process.argv.indexOf(`--${name}`);
  return i >= 0 ? process.argv[i + 1] : fallback;
};
const outRoot = path.resolve(ROOT, option("dir", "output/month-reels"));
const musicRoot = path.resolve(ROOT, option("music", "assets/music"));
const ffmpeg = ffmpegPath(process.env.FFMPEG_PATH);
const AUDIO = /\.(mp3|m4a|wav|aac|ogg|flac)$/i;

/** "lesfm-sad-piano-ambient-113548.mp3" → "Lesfm Sad Piano Ambient" (Pixabay's download names). */
const nameFromFile = file =>
  path
    .basename(file)
    .replace(AUDIO, "")
    .replace(/[-_ ]\d{3,}$/, "")
    .replace(/[-_]+/g, " ")
    .trim()
    .replace(/\b([a-z])/g, c => c.toUpperCase());

function loadTracks() {
  if (!fs.existsSync(musicRoot)) return [];
  const info = fs.existsSync(path.join(musicRoot, "tracks.json")) ? JSON.parse(fs.readFileSync(path.join(musicRoot, "tracks.json"), "utf8")) : {};
  const tracks = [];
  const add = (file, mood) => {
    const extra = info[path.basename(file)] || {};
    const title = extra.title ? [extra.title, extra.artist].filter(Boolean).join(" — ") : nameFromFile(file);
    tracks.push({ file, mood, title, start: Number(extra.start) || 0 });
  };
  for (const entry of fs.readdirSync(musicRoot, { withFileTypes: true })) {
    if (entry.isFile() && AUDIO.test(entry.name)) add(path.join(musicRoot, entry.name), null);
    if (entry.isDirectory()) for (const f of fs.readdirSync(path.join(musicRoot, entry.name)).filter(f => AUDIO.test(f)).sort()) add(path.join(musicRoot, entry.name, f), entry.name);
  }
  return tracks;
}

const FOLDER = { past: "yaadein", love: "pyaar", healing: "sukoon" };

/** A track for the Reel's kind (category): the least used so far, never the previous Reel's. */
function pickTrack(tracks, category, used, previous) {
  const mood = FOLDER[category] || category;
  const fit = tracks.filter(t => t.mood === mood || t.mood === null);
  const base = fit.length ? fit : tracks;
  const fresh = base.filter(t => t.file !== previous);
  const pool = fresh.length ? fresh : base;
  // the least used; on a tie, one made for this mood beats an any-mood one
  return [...pool].sort((a, b) => (used.get(a.file) || 0) - (used.get(b.file) || 0) || (b.mood === mood) - (a.mood === mood))[0];
}

async function mix(silent, track, seconds, file) {
  const fadeOut = Math.max(0, seconds - 2.5).toFixed(2);
  const audio = `[1:a]atrim=0:${seconds.toFixed(2)},asetpts=PTS-STARTPTS,loudnorm=I=-16:TP=-1.5:LRA=11,aresample=44100,aformat=sample_fmts=fltp:channel_layouts=stereo,afade=t=in:d=0.6,afade=t=out:st=${fadeOut}:d=2.5[a]`;
  await run(ffmpeg, ["-v", "error", "-y", "-i", silent, "-ss", String(track.start), "-i", track.file, "-filter_complex", audio, "-map", "0:v", "-map", "[a]", "-c:v", "copy", "-c:a", "aac", "-b:a", "160k", "-t", seconds.toFixed(2), "-movflags", "+faststart", file]);
}

/** Only Reels dated after `from` (default: today in IST, so nothing is posted twice today) go to the branch. */
async function push(all) {
  const today = new Intl.DateTimeFormat("en-CA", { timeZone: process.env.TIMEZONE || "Asia/Kolkata" }).format(new Date());
  const from = option("from", "");
  const entries = all.filter(e => (from ? e.date >= from : e.date > today));
  if (!entries.length) throw new Error("No Reels dated after today to push");
  const repo = (await run("git", ["remote", "get-url", "origin"], { cwd: ROOT })).stdout.trim();
  const branch = process.env.REELS_BRANCH || "poet-reels";
  const tmp = fs.mkdtempSync(path.join(os.tmpdir(), "poet-reels-"));
  try {
    for (const e of entries) {
      const dir = path.join(tmp, "reels", e.date);
      fs.mkdirSync(dir, { recursive: true });
      fs.copyFileSync(path.join(outRoot, e.id, "reel.mp4"), path.join(dir, "reel.mp4"));
      const { id, date, title, caption, audioName, poem, topic, category, mood, hashtags, music } = e;
      fs.writeFileSync(path.join(dir, "meta.json"), `${JSON.stringify({ id, date, title, caption, audioName, poem, topic, category, mood, hashtags, music }, null, 2)}\n`);
    }
    fs.writeFileSync(path.join(tmp, "README.md"), "Ready-made Reels (music already in them). GitHub Actions posts reels/<date>/reel.mp4 at 21:30 IST on that date. Made by scripts/add-music.mjs --push.\n");
    const git = (...args) => run("git", args, { cwd: tmp, maxBuffer: 1 << 24 });
    await git("init", "-q", "-b", branch);
    await git("add", "-A");
    await git("-c", "user.name=page_of_the__soul", "-c", "user.email=poet@localhost", "commit", "-q", "-m", `Reels ${entries[0].date} to ${entries.at(-1).date}`);
    await git("push", "-q", "-f", repo, `HEAD:refs/heads/${branch}`);
    console.log(`Pushed ${entries.length} Reels to the ${branch} branch`);
  } finally {
    fs.rmSync(tmp, { recursive: true, force: true });
  }
}

async function main() {
  const tracks = loadTracks();
  if (!tracks.length) throw new Error(`No music found. Download tracks from pixabay.com/music into ${path.relative(ROOT, musicRoot)}/yaadein, /pyaar and /sukoon (see the top of this script).`);
  const dirs = fs.readdirSync(outRoot).filter(d => fs.existsSync(path.join(outRoot, d, "meta.json"))).sort();
  const used = new Map();
  let previous = null;
  const entries = [];
  for (const d of dirs) {
    const dir = path.join(outRoot, d);
    const meta = JSON.parse(fs.readFileSync(path.join(dir, "meta.json"), "utf8"));
    const silent = path.join(dir, "reel-silent.mp4");
    if (!fs.existsSync(silent)) fs.renameSync(path.join(dir, "reel.mp4"), silent);
    const track = pickTrack(tracks, meta.category, used, previous);
    used.set(track.file, (used.get(track.file) || 0) + 1);
    previous = track.file;
    await mix(silent, track, meta.seconds, path.join(dir, "reel.mp4"));
    const entry = { ...meta, title: meta.title.replace(/\b([a-z])/g, c => c.toUpperCase()), music: { file: path.relative(ROOT, track.file), title: track.title, source: "Pixabay Music" }, audioName: track.title };
    fs.writeFileSync(path.join(dir, "meta.json"), `${JSON.stringify(entry, null, 2)}\n`);
    entries.push(entry);
    console.log(`${d}  ${meta.category.padEnd(7)} ♪ ${track.title}`);
  }
  // SCHEDULE.md, schedule.csv and the "All Reels" folder, now with the music versions
  await run(process.execPath, [path.join(ROOT, "scripts", "month-reels.mjs"), "--schedule-only", "--out", outRoot], { cwd: ROOT });
  if (process.argv.includes("--push")) await push(entries);
}

main().catch(error => {
  console.error(error.message);
  process.exitCode = 1;
});
