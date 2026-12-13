// What India is searching for today: Google Trends' public daily RSS (no key). Each item is a search term
// with the news headlines behind it. The story scout (src/storyScout.js) turns these into story ideas;
// this module only fetches and parses, and never fails a run: no trends means the scout works without them.

const FEED = "https://trends.google.com/trending/rss?geo=IN";

const decode = text =>
  String(text || "")
    .replace(/<!\[CDATA\[([\s\S]*?)\]\]>/g, "$1")
    .replace(/&amp;/g, "&")
    .replace(/&quot;/g, '"')
    .replace(/&#39;|&apos;/g, "'")
    .replace(/&lt;/g, "<")
    .replace(/&gt;/g, ">")
    .trim();

const tag = (xml, name) => [...xml.matchAll(new RegExp(`<${name}>([\\s\\S]*?)</${name}>`, "g"))].map(m => decode(m[1]));

/** Parses the feed: [{ term, traffic, headlines: [..] }], in feed order (most searched first). */
export function parseTrends(xml) {
  return [...String(xml || "").matchAll(/<item>([\s\S]*?)<\/item>/g)].map(([, item]) => ({
    term: tag(item, "title")[0] || "",
    traffic: tag(item, "ht:approx_traffic")[0] || "",
    headlines: tag(item, "ht:news_item_title").slice(0, 3),
  })).filter(t => t.term);
}

export async function fetchTrends({ fetchImpl = fetch, logger, limit = 25 } = {}) {
  try {
    const res = await fetchImpl(FEED, { signal: AbortSignal.timeout(20000), headers: { "user-agent": "Mozilla/5.0 (poetry page trend reader)" } });
    if (!res.ok) throw new Error(`HTTP ${res.status}`);
    const trends = parseTrends(await res.text()).slice(0, limit);
    logger?.info("Trends fetched", { count: trends.length, top: trends.slice(0, 5).map(t => t.term) });
    return trends;
  } catch (error) {
    logger?.warn("Could not fetch Google Trends; ideas come from the season and search only", { error: error.message });
    return [];
  }
}
