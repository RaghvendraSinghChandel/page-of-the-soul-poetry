// Songs that were trending in India when this list was checked (Spotify India weekly chart of 2026-10-08 and
// Instagram "trending Hindi Reels" playlists, read on 2026-11-06), kept only if they suit a poem: party and
// dance tracks are left out. They are NOT put into the video: the page owner adds the song in the Instagram
// app (its music library is licensed), so this list only says which song to search there.
// Moods are a best guess from the song's tone: preview the song in the app before using it.
// Trends move fast: refresh this list before each month's batch.

export const VIRAL_CHECKED_ON = "2026-11-06";

const V = (id, title, artist, moods) => ({ id, title, artist, moods, viral: true });

export const VIRAL_SONGS = [
  V("khat", "Khat", "Navjot Ahuja", ["udaas", "pyaar"]),
  V("barsaat", "Barsaat", "Banjaare & Roni", ["udaas", "pyaar"]),
  V("bairan", "Bairan", "Banjaare", ["udaas"]),
  V("alfaaz", "Alfaaz", "Hamza Malik & Zain Zohaib", ["pyaar", "udaas"]),
  V("arz-kiya-hai", "Arz Kiya Hai (Coke Studio Bharat)", "Anuv Jain", ["pyaar", "soch"]),
  V("sahiba", "Sahiba", "Aditya Rikhari", ["pyaar"]),
  V("mann-mera", "Mann Mera", "Gajendra Verma", ["pyaar", "udaas"]),
  V("saiyaara", "Saiyaara", "Faheem Abdullah & Arslan Nizami", ["pyaar", "udaas"]),
];

/** How a song is named in the schedule sheet: what to type in Instagram's music search. */
export const songLabel = song => (song ? `${song.title} — ${song.artist || `${song.film} (${song.year})`}` : "");
