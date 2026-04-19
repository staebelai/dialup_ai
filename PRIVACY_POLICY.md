# Privacy Policy — Dialup AI (Chrome Extension)

**Effective date:** April 18, 2026  

This policy describes how the **Dialup AI** browser extension (“the extension”) handles information. It is intended for users and for disclosure fields in the Chrome Web Store.

## Summary

The extension plays a dial-up style sound while supported AI chat sites appear to be generating a response, and it can show simple **local** statistics about how long you have waited. **The extension does not send your chats, prompts, account data, or browsing history to the extension developer.** It does not run remote code. Data it stores stays on your device in Chrome’s local extension storage unless you use features that intentionally open other websites (for example an optional support link).

## What the extension does

- Injects a **content script** only on these sites (as declared in the extension manifest):
  - `https://chatgpt.com/*`
  - `https://chat.openai.com/*`
  - `https://claude.ai/*`
  - `https://gemini.google.com/*`
- Observes the **page UI** (for example buttons and status indicators) to infer when a response seems to be generating, so it can start or stop playback.
- Loads **audio files packaged inside the extension** (for example `dialup.mp3`) using the extension’s own URLs. Network `fetch` calls, if any, are used only to verify or load those **bundled** assets—not to load executable code from the internet.

## Information stored locally on your device

The extension uses `chrome.storage.local` to keep **preferences and aggregate statistics**. This data remains on your device and is **not** transmitted to servers operated by the extension developer as part of the extension’s normal operation.

Typical keys include:

| Purpose | Description |
|--------|-------------|
| Sound on/off | Whether dial-up sound is enabled. |
| Volume | Playback volume level. |
| Wait-time total | A running total of seconds the extension attributes to “waiting on AI” (derived from UI state, not from reading your messages). |
| Wait-time baseline | A timestamp used with the total for display (for example “since” a calendar date). |

You can reset the wait-time statistics from the extension popup where that control is provided.

## What we do not collect (developer-side)

The extension is not designed to:

- Read, store, or transmit the **content** of your conversations or prompts to the developer.
- Collect **passwords**, **payment details**, or **contacts**.
- Use **analytics SDKs**, advertising trackers, or fingerprinting in the shipped code described in this repository.
- Execute **remotely hosted code** as part of extension logic; functionality comes from the packaged extension files.

**Important:** When you use ChatGPT, Claude, Gemini, or other OpenAI/Google services, those companies process your activity under **their** privacy policies. This policy only covers the Dialup AI extension.

## Permissions (why they exist)

- **`storage`** — Saves your settings and local wait-time totals between sessions.
- **`tabs`** — Finds open tabs on the supported AI domains so the popup can send messages to the correct tab (for example when you toggle sound or volume).
- **Host permissions** for the supported AI sites — Required so the content script can run on those pages and the extension can interact with them as allowed by Chrome.

## Optional links to third-party sites

The popup may include an **optional** link (for example to a tipping or support page). If you choose to open it, you leave the extension’s UI; that site’s terms and privacy policy apply. The extension does not need to transmit your chat data to that site for basic operation.

## Changes to this policy

We may update this file when the extension’s behavior or permissions change. The **Effective date** at the top will be revised when material updates are made. Continued use of the extension after changes means you accept the updated policy.

## Contact

For privacy questions about **Dialup AI** specifically, use the contact or support channel listed on this extension’s **Chrome Web Store** listing or the **GitHub repository** that hosts this policy (for example Issues on that repo), whichever you used to find the extension.

