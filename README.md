# Insta Video Summarizer

A Firefox extension that turns an Instagram video into two short paragraphs:

1. **What the video is about**
2. **What commenters think**: the general opinion of the comments, plus an overall sentiment

It's powered by Claude (Anthropic API) with image input.

## How it works

1. **Watches the video:** pauses it, jumps to several evenly spaced points (6 by default) and captures a frame at each. Then it puts the video back where it was. If the browser blocks reading frames directly, it falls back to a cropped tab screenshot.
2. **Reads the comments:** gets the caption and up to 80 comments from Instagram's web API, using the user's logged-in session. If that fails, it reads the comments shown on the page.
3. **Summarizes:** sends the frames, caption and comments to Claude in one request, asks for structured JSON back and shows it in the popup.

```
content.js  ──frames, caption, comments──►  background.js  ──►  Claude API
 (runs on Instagram)                        (builds prompt,       │
                                             keeps per-tab state) ◄┘
                                                 │
                                             popup.js (shows result)
```

## Setup

1. Clone or download this repo.
2. In Firefox, go to `about:debugging#/runtime/this-firefox` → **Load Temporary Add-on…** → select `manifest.json`.
3. Open the extension's settings (⚙ in the popup) and paste your Claude API key from [console.anthropic.com](https://console.anthropic.com).
4. Open a reel on instagram.com while logged in, click the toolbar icon, then **Summarize this video**.

Your API key is stored only in your browser (`browser.storage.local`) and sent only to `api.anthropic.com`. **This repo doesn't contain an API key, and you should never commit one.**

## Settings

| Setting | Default | Notes |
|---|---|---|
| Model | `claude-sonnet-5-5` | `claude-haiku-5-5` is cheaper and faster |
| Frames | 6 | More frames give better understanding but cost more |
| Max comments | 80 | |

## Limitations

- No audio. Summaries are based on frames, on-screen text, the caption and comments.
- Instagram's site and internal API change often, so comment fetching may need updates (`fetchComments` / `fetchPostInfo` in `content.js`).

## Built with

JavaScript, the WebExtensions API (Firefox, Manifest V2), Canvas, and the Anthropic Messages API with vision.

## License

MIT
