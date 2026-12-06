// Runs on instagram.com. Collects what the summarizer needs from the page:
// frames from the video, the caption, and the comments.

(() => {
  const IG_APP_ID = "936619743392459"; // public web-app id Instagram's own site sends
  const SHORTCODE_ALPHABET =
    "ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789-_";

  // Firefox: content.fetch makes the request as the page itself (same cookies/origin).
  const pageFetch =
    typeof content !== "undefined" && content.fetch ? content.fetch.bind(content) : fetch;

  const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

  // ---------- Finding the video and its post ----------

  function visibleArea(el) {
    const r = el.getBoundingClientRect();
    const w = Math.max(0, Math.min(r.right, innerWidth) - Math.max(r.left, 0));
    const h = Math.max(0, Math.min(r.bottom, innerHeight) - Math.max(r.top, 0));
    return w * h;
  }

  function findMainVideo() {
    const videos = [...document.querySelectorAll("video")];
    if (!videos.length) return null;
    videos.sort((a, b) => visibleArea(b) - visibleArea(a));
    return visibleArea(videos[0]) > 0 ? videos[0] : null;
  }

  function shortcodeFromHref(href) {
    const m = href && href.match(/\/(?:p|reel|reels|tv)\/([A-Za-z0-9_-]+)/);
    return m ? m[1] : null;
  }

  function findShortcode(video) {
    const fromUrl = shortcodeFromHref(location.pathname);
    if (fromUrl) return fromUrl;
    // On the feed: look for a post link near the video.
    let node = video;
    for (let i = 0; node && i < 15; i++, node = node.parentElement) {
      const link = node.querySelector?.('a[href*="/p/"], a[href*="/reel/"]');
      if (link) return shortcodeFromHref(link.getAttribute("href"));
    }
    return null;
  }

  function shortcodeToMediaId(shortcode) {
    let id = 0n;
    for (const ch of shortcode.slice(0, 11)) {
      const idx = SHORTCODE_ALPHABET.indexOf(ch);
      if (idx < 0) return null;
      id = id * 64n + BigInt(idx);
    }
    return id.toString();
  }

  // ---------- Instagram data (caption + comments) ----------

  async function igGet(path) {
    const res = await pageFetch("https://www.instagram.com" + path, {
      credentials: "include",
      headers: { "X-IG-App-ID": IG_APP_ID, "X-Requested-With": "XMLHttpRequest" },
    });
    if (!res.ok) throw new Error(`Instagram returned ${res.status} for ${path}`);
    // Parse the text here so the result lives in the extension's scope.
    return JSON.parse(await res.text());
  }

  async function fetchPostInfo(mediaId) {
    const data = await igGet(`/api/v1/media/${mediaId}/info/`);
    const item = data.items && data.items[0];
    if (!item) return {};
    return {
      author: item.user?.username || "",
      caption: item.caption?.text || "",
      likeCount: item.like_count ?? null,
      commentCount: item.comment_count ?? null,
      durationSec: item.video_duration ?? null,
    };
  }

  async function fetchComments(mediaId, maxComments) {
    const out = [];
    let minId = null;
    for (let page = 0; page < 6 && out.length < maxComments; page++) {
      const q = new URLSearchParams({ can_support_threading: "true", permalink_enabled: "false" });
      if (minId) q.set("min_id", minId);
      const data = await igGet(`/api/v1/media/${mediaId}/comments/?${q}`);
      for (const c of data.comments || []) {
        if (c.text) {
          out.push({ user: c.user?.username || "", text: c.text, likes: c.comment_like_count || 0 });
        }
      }
      minId = data.next_min_id;
      if (!minId) break;
      await sleep(400);
    }
    return out.slice(0, maxComments);
  }

  // Backup if the API call fails: read whatever comment text is shown on the page.
  function scrapeCommentsFromDom(caption, maxComments) {
    const root = document.querySelector("main") || document.body;
    const seen = new Set();
    const out = [];
    for (const span of root.querySelectorAll('ul span[dir="auto"], li span[dir="auto"]')) {
      const text = span.innerText.trim();
      if (text.length < 2 || seen.has(text) || (caption && caption.startsWith(text))) continue;
      if (/^\d+[smhdw]$|^Reply$|^See translation$|^\d[\d,.]* likes?$/i.test(text)) continue;
      if (span.closest("a")) continue; // usernames are links
      seen.add(text);
      out.push({ user: "", text, likes: 0 });
      if (out.length >= maxComments) break;
    }
    return out;
  }

  // ---------- Video frames ----------

  function waitForSeek(video, time) {
    return new Promise((resolve) => {
      const done = () => {
        video.removeEventListener("seeked", done);
        clearTimeout(timer);
        resolve();
      };
      const timer = setTimeout(done, 4000);
      video.addEventListener("seeked", done);
      video.currentTime = time;
    });
  }

  function frameFromCanvas(video, maxWidth) {
    const scale = Math.min(1, maxWidth / (video.videoWidth || maxWidth));
    const canvas = document.createElement("canvas");
    canvas.width = Math.round((video.videoWidth || 640) * scale);
    canvas.height = Math.round((video.videoHeight || 640) * scale);
    canvas.getContext("2d").drawImage(video, 0, 0, canvas.width, canvas.height);
    return canvas.toDataURL("image/jpeg", 0.8); // throws SecurityError if the canvas is tainted
  }

  // Backup: screenshot the tab and crop it to the video's rectangle.
  async function frameFromScreenshot(video, maxWidth) {
    const dataUrl = await browser.runtime.sendMessage({ type: "captureTab" });
    const img = new Image();
    img.src = dataUrl;
    await img.decode();
    const r = video.getBoundingClientRect();
    const ratio = img.naturalWidth / innerWidth;
    const sx = Math.max(0, r.left * ratio);
    const sy = Math.max(0, r.top * ratio);
    const sw = Math.min(img.naturalWidth - sx, r.width * ratio);
    const sh = Math.min(img.naturalHeight - sy, r.height * ratio);
    const scale = Math.min(1, maxWidth / sw);
    const canvas = document.createElement("canvas");
    canvas.width = Math.round(sw * scale);
    canvas.height = Math.round(sh * scale);
    canvas.getContext("2d").drawImage(img, sx, sy, sw, sh, 0, 0, canvas.width, canvas.height);
    return canvas.toDataURL("image/jpeg", 0.8);
  }

  async function captureFrames(video, count, onProgress) {
    const maxWidth = 768;
    const wasPaused = video.paused;
    const startTime = video.currentTime;
    const duration = video.duration;
    video.pause();

    const times = Number.isFinite(duration) && duration > 0
      ? Array.from({ length: count }, (_, i) => (duration * (i + 0.5)) / count)
      : [video.currentTime];

    const frames = [];
    let useScreenshot = false;
    video.scrollIntoView({ block: "center" }); // must be on screen for the screenshot backup

    for (let i = 0; i < times.length; i++) {
      onProgress?.(`Capturing frame ${i + 1} of ${times.length}…`);
      await waitForSeek(video, times[i]);
      await sleep(150);
      let dataUrl;
      if (!useScreenshot) {
        try {
          dataUrl = frameFromCanvas(video, maxWidth);
        } catch (e) {
          useScreenshot = true;
        }
      }
      if (useScreenshot) {
        await sleep(350); // let the frame paint, and stay under screenshot rate limits
        dataUrl = await frameFromScreenshot(video, maxWidth);
      }
      frames.push({ timeSec: Math.round(times[i] * 10) / 10, dataUrl });
    }

    await waitForSeek(video, startTime);
    if (!wasPaused) video.play().catch(() => {});
    return frames;
  }

  // ---------- Main entry ----------

  async function collect({ frameCount, maxComments }) {
    const progress = (text) => browser.runtime.sendMessage({ type: "progress", text }).catch(() => {});

    const video = findMainVideo();
    if (!video) throw new Error("No video found on screen. Open a reel or post with a video and try again.");

    const shortcode = findShortcode(video);
    const mediaId = shortcode ? shortcodeToMediaId(shortcode) : null;

    let info = {};
    let comments = [];
    let commentSource = "none";
    if (mediaId) {
      progress("Reading caption and comments…");
      try {
        info = await fetchPostInfo(mediaId);
      } catch (e) {
        console.warn("[Insta Summarizer] post info failed:", e);
      }
      try {
        comments = await fetchComments(mediaId, maxComments);
        commentSource = "api";
      } catch (e) {
        console.warn("[Insta Summarizer] comments API failed:", e);
      }
    }
    if (!comments.length) {
      comments = scrapeCommentsFromDom(info.caption, maxComments);
      if (comments.length) commentSource = "page";
    }

    const frames = await captureFrames(video, frameCount, progress);

    return {
      url: shortcode ? `https://www.instagram.com/p/${shortcode}/` : location.href,
      ...info,
      durationSec: info.durationSec ?? (Number.isFinite(video.duration) ? video.duration : null),
      comments,
      commentSource,
      frames,
    };
  }

  browser.runtime.onMessage.addListener((msg) => {
    if (msg?.type === "collect") return collect(msg.options);
  });
})();
