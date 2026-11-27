# Store flipbook sounds

## page-flip.wav

The page-turn sound the Store flipbook plays on each turn (muted until the
reader's first tap; never with prefers-reduced-motion).

- **Source:** Wikimedia Commons, [File:Turning a page.ogg](https://commons.wikimedia.org/wiki/File:Turning_a_page.ogg)
  (originally PDSounds record 304, http://www.pdsounds.org/sounds/turning_a_page)
- **Author:** planish (recorded 2007-07-05; transferred to Commons by Fæ)
- **Licence:** Public domain (Commons licence tag `PD`, "Public domain"; PDSounds published only public-domain recordings). No attribution required; credited here anyway.
- **What we changed:** from the 1.1 s turn previously kept in this file (itself a cut of 1.38 s–2.48 s of the original), we kept only the quiet paper rustle at 0.06 s–0.32 s (1.44 s–1.70 s of the original ogg), discarded the loud snap that used to play, added a 20 ms fade in and a 60 ms fade out, and left it mono 22.05 kHz 16-bit WAV (11 KB, 260 ms).

### What the reader plays

Each turn plays the whole short clip from the start, quietly. The constants
are in `src/lib/store/flip-sound.ts`:

- `FLIP_OFFSET_S = 0`: play from the start of the rustle.
- `FLIP_DURATION_S = 0.26`: the full 260 ms clip (about 250–270 ms with the small random pitch change per turn).
- `FLIP_FADE_S = 0.06`: a 60 ms gain fade-out at the end of the clip.
- `FLIP_GAIN = 0.2`: low volume (the previous snap played at 0.7).

The clip is fetched and decoded once into Web Audio when the reader opens.
Every turn starts a fresh source at once, and the previous one is cut, so
quick turns never queue up. The HTMLAudioElement fallback (used only where
there is no Web Audio) reuses one element and restarts it, at the same gain.
