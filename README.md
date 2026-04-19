# Dialup AI Chrome Extension

This Chrome extension plays a dial-up style sound while AI text is actively generating on:

- ChatGPT (`chatgpt.com`)
- Claude (`claude.ai`)
- Gemini (`gemini.google.com`)

You can toggle it on/off from the extension popup menu.

## Files

- `manifest.json` - Extension config (Manifest V3)
- `content.js` - Generation detection + dial-up audio logic
- `popup.html` / `popup.css` / `popup.js` - Toggle UI

## Install (Unpacked)

1. Open Chrome and go to `chrome://extensions/`
2. Turn on **Developer mode**
3. Click **Load unpacked**
4. Select this folder: `dialup_ai`

## Add your MP3

- Put your audio file in this folder (same level as `manifest.json`) and name it `dialup.mp3`.
- Alternatively, you can name it one of these (auto-detected): `dialup_sound.mp3`, `dialup-sound.mp3`, `dialup.wav`, `assets/dialup.mp3`, `assets/dialup.wav`.

## Notes

- If audio doesn’t start immediately, click anywhere on the page once (browser autoplay restrictions). It will start on the next user gesture while generation is active.
- Detection uses a mix of site-specific selectors, stop buttons, and generic “busy/progress” indicators.
- If one of these sites changes UI, update selectors in `content.js`.