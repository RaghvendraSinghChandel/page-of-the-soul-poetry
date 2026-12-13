import fs from "node:fs";
import path from "node:path";

import { CATEGORIES } from "./themes.js";
import { findIdeas } from "./storyScout.js";
import { localDate } from "./util.js";

// Morning report (mode `morning`, 08:00 IST): reads how every post of the last DAYS days did on Instagram,
// stores the numbers on each post in history (post.stats), asks Gemini what is working and what to change,
// and brings fresh story ideas from today's trends. The report is saved as state/reports/<date>.md and shown
// as a GitHub issue. The numbers also feed back into the story scout (performanceNotes), so new drafts lean
// towards what the audience actually watches.

const DAYS = 30;
const REEL_METRICS = ["views", "reach", "likes", "comments", "shares", "saved", "total_interactions", "ig_reels_avg_watch_time"];
const POST_METRICS = ["views", "reach", "likes", "comments", "shares", "saved", "total_interactions"];

const ANALYSIS_SCHEMA = {
  type: "object",
  properties: {
    summary: { type: "string", description: "2-3 sentences in simple English: how the page is doing" },
    working: { type: "array", items: { type: "string" }, description: "2-4 things that are working, with the numbers that show it" },
    fix: { type: "array", items: { type: "string" }, description: "2-4 concrete changes for the next posts (hook, story, length, category, caption, hashtags)" },
  },
  required: ["summary", "working", "fix"],
};

/** Engagement score: what Instagram rewards most (shares, saves) counts more than a like. */
export const score = s => (s?.views || 0) + 3 * (s?.likes || 0) + 6 * (s?.comments || 0) + 10 * ((s?.shares || 0) + (s?.saved || 0));

/** Short lines for the story scout about what this page's audience responds to (best and weakest posts). */
export function performanceNotes(posts, { limit = 3 } = {}) {
  const measured = posts.filter(p => p.status === "published" && p.stats && typeof p.stats.views === "number");
  if (measured.length < 4) return [];
  const sorted = [...measured].sort((a, b) => score(b.stats) - score(a.stats));
  const line = p => `"${p.title}" (${p.categoryName || p.category}; ${p.topic || ""}): ${p.stats.views} views, ${p.stats.shares || 0} shares, ${p.stats.saved || 0} saves`;
  return [...sorted.slice(0, limit).map(p => `Sabse achha chala: ${line(p)}`), ...sorted.slice(-2).map(p => `Sabse kam chala: ${line(p)}`)];
}

export async function morningReport({ config, logger, history, ig, gemini, trends = [], now = new Date() }) {
  const date = localDate(now, config.timezone);
  const since = now.getTime() - DAYS * 86400000;
  const recentPosts = history.load().filter(p => p.status === "published" && p.mediaId && Date.parse(p.publishedAt || p.createdAt) >= since);

  // 1. Fresh numbers for each post (stored on the post, so later runs and the scout can use them)
  for (const post of recentPosts) {
    try {
      const stats = await ig.insights(post.mediaId, post.format === "reel" || post.dated ? REEL_METRICS : POST_METRICS);
      history.update(post.id, { stats: { ...stats, fetchedAt: now.toISOString() } });
      post.stats = stats;
    } catch (error) {
      logger.warn("Insights failed for a post", { post: post.id, error: error.message });
    }
  }
  const profile = await ig.profile().catch(() => ({}));
  const measured = recentPosts.filter(p => p.stats).sort((a, b) => Date.parse(b.publishedAt) - Date.parse(a.publishedAt));
  const total = key => measured.reduce((n, p) => n + (p.stats[key] || 0), 0);
  const avg = key => (measured.length ? Math.round(total(key) / measured.length) : 0);
  const best = [...measured].sort((a, b) => score(b.stats) - score(a.stats))[0];

  // 2. What is working and what to change
  let analysis = null;
  if (measured.length) {
    const rows = measured.map(p => ({
      title: p.title,
      category: p.categoryName || p.category,
      format: p.format || "carousel",
      postedAt: p.publishedAt,
      hasStory: Boolean(p.story?.length),
      poemLines: p.poem?.length || 0,
      hook: p.hook || "",
      ...p.stats,
    }));
    analysis = await gemini
      .json({
        system: "You are a growth analyst for a small Hinglish poetry and story Instagram page (page_of_the__soul). Be concrete and honest; use the numbers. No generic advice.",
        prompt: [`Followers: ${profile.followers_count ?? "?"}. Posts in the last ${DAYS} days with their Instagram numbers (avg watch time in ms):`, JSON.stringify(rows, null, 1), "Since mid-December every post is a short story followed by a rhyming poem, voiced by a Hindi narrator, posted daily at 19:00 IST."].join("\n\n"),
        schema: ANALYSIS_SCHEMA,
        maxTokens: 2500,
      })
      .catch(error => (logger.warn("Analysis failed", { error: error.message }), null));
  }

  // 3. Fresh ideas from today's trends, steered by what this audience watched most
  const categories = [...CATEGORIES].sort(() => Math.random() - 0.5).slice(0, 5);
  const ideas = await findIdeas({ gemini, categories, recent: history.recent(), trends, date, logger, performance: performanceNotes(history.load()) });

  // 4. The report
  const fmt = n => (n == null ? "–" : Number(n).toLocaleString("en-IN"));
  const secs = ms => (ms ? `${(ms / 1000).toFixed(1)} s` : "–");
  const md = [
    `# Morning report · ${date}`,
    "",
    `**Followers:** ${fmt(profile.followers_count)} · **Posts in the last ${DAYS} days:** ${measured.length} · **Avg views:** ${fmt(avg("views"))} · **Avg reach:** ${fmt(avg("reach"))} · **Total shares + saves:** ${fmt(total("shares") + total("saved"))}`,
    "",
    analysis ? `${analysis.summary}\n` : "",
    best ? `**Best post:** [${best.title}](${best.permalink}) · ${fmt(best.stats.views)} views, ${fmt(best.stats.shares)} shares, ${fmt(best.stats.saved)} saves\n` : "",
    "## Recent posts",
    "",
    "| Date | Post | Views | Reach | Likes | Comments | Shares | Saves | Avg watch |",
    "|---|---|---:|---:|---:|---:|---:|---:|---:|",
    ...measured.slice(0, 10).map(p => `| ${localDate(new Date(p.publishedAt), config.timezone)} | [${p.title}](${p.permalink}) | ${fmt(p.stats.views)} | ${fmt(p.stats.reach)} | ${fmt(p.stats.likes)} | ${fmt(p.stats.comments)} | ${fmt(p.stats.shares)} | ${fmt(p.stats.saved)} | ${secs(p.stats.ig_reels_avg_watch_time)} |`),
    "",
    ...(analysis ? ["## What is working", "", ...analysis.working.map(x => `- ${x}`), "", "## What to change", "", ...analysis.fix.map(x => `- ${x}`), ""] : []),
    "## Fresh story ideas from today's trends",
    "",
    ...[...ideas.values()].flatMap((i, n) => [`**${n + 1}. ${i.character}** · _${i.trend}_`, `- Pal: ${i.moment}`, `- Mod: ${i.twist}`, `- Feeling: ${i.feeling}`, `- Kavita: ${i.poemAngle}`, ""]),
    `_Drafts waiting to be posted: ${history.load().filter(p => p.status === "draft").length}. The next post goes out at 19:00 IST._`,
  ]
    .join("\n")
    .replace(/\n{3,}/g, "\n\n");

  const dir = path.join(config.stateDir, "reports");
  fs.mkdirSync(dir, { recursive: true });
  const file = path.join(dir, `${date}.md`);
  fs.writeFileSync(file, `${md}\n`);
  logger.info("Morning report ready", { file, posts: measured.length, avgViews: avg("views"), ideas: ideas.size });
  return { file, date, md };
}
