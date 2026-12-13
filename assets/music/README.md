# Music for the Reels (Pixabay)

Royalty-free tracks from https://pixabay.com/music/ (free, no credit needed). Download the MP3 into the folder
for the kind of Reel it suits; `npm run add-music` rotates the tracks of a folder across those Reels.

## yaadein/ — memories, bachpan, purana ghar (10 Reels)
- Sad Emotional Piano Background Music — SigmaMusicArt: https://pixabay.com/music/modern-classical-sad-emotional-piano-background-music-462089/
- Sad Relaxing Flute — PoJeng (bansuri feel): https://pixabay.com/music/folk-sad-relaxing-flute-406638/
- "Rain Piano" or "Nostalgic Emotional Piano": https://pixabay.com/music/search/nostalgic%20piano/

## pyaar/ — longing, heartbreak, intezaar (10 Reels)
- Love Acoustic Romantic Hindi Guitar — echoes_of_lumen: https://pixabay.com/music/search/romantic%20love%20acoustic%20guitar/
- Crying Hills – Emotional Flute — 31strings: https://pixabay.com/music/search/sad%20flute/
- Tum Ho – Romantic Indian Music — 31strings: https://pixabay.com/music/search/indian%20romance/

## sukoon/ — self-respect, letting go, healing (10 Reels)
- Hopeful Piano — Ivan_Luzan: https://pixabay.com/music/modern-classical-hopeful-piano-146733/
- A Hopeful Piano — Music_For_Videos: https://pixabay.com/music/modern-classical-a-hopeful-piano-164228/
- Indian Classical Music – Sitar — Aar_Music: https://pixabay.com/music/india-indian-classical-music-sitar-296790/

Optional `tracks.json` gives a nicer name or a start point:
`{ "sad-relaxing-flute-406638.mp3": { "title": "Sad Relaxing Flute", "artist": "PoJeng", "start": 8 } }`

Then: `npm run add-music -- --push`. The music files themselves are not committed (see .gitignore).
