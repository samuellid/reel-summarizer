// Coordinates a summary: asks the page for frames + comments, sends them to Claude,
// and keeps the result per tab so the popup can be closed and reopened.

const DEFAULTS = { apiKey: "", model: "claude-sonnet-5-5", frameCount: 6, maxComments: 80 };
const jobs = new Map(); // tabId -> { status, progress, result, error, url }

async function getSettings() {
  return { ...DEFAULTS, ...(await browser.storage.local.get(Object.keys(DEFAULTS))) };
}

function update(tabId, patch) {
  const job = { ...(jobs.get(tabId) || {}), ...patch };
  jobs.set(tabId, job);
  browser.runtime.sendMessage({ type: "jobUpdate", tabId, job }).catch(() => {}); // popup may be closed
}

function buildPrompt(data) {
  const lines = [];
  lines.push(`Instagram post: ${data.url}`);
  if (data.author) lines.push(`Posted by: @${data.author}`);
  if (data.durationSec) lines.push(`Video length: ${Math.round(data.durationSec)} seconds`);
  if (data.likeCount != null) lines.push(`Likes: ${data.likeCount}`);
  if (data.commentCount != null) lines.push(`Total comments: ${data.commentCount}`);
  lines.push("");
  lines.push(`Caption:\n${data.caption || "(no caption)"}`);
  lines.push("");
  lines.push(
    `The images above are ${data.frames.length} frames sampled from the video at these times (seconds): ` +
      data.frames.map((f) => f.timeSec).join(", ") +
      ". You cannot hear the audio, so rely on the frames, any on-screen text, the caption and the comments."
  );
  lines.push("");
  if (data.comments.length) {
    lines.push(`Comments (${data.comments.length} collected${data.commentSource === "page" ? ", read from the page" : ""}):`);
    for (const c of data.comments) {
      const who = c.user ? `@${c.user}` : "commenter";
      const likes = c.likes ? ` [${c.likes} likes]` : "";
      lines.push(`- ${who}${likes}: ${c.text.replace(/\s+/g, " ").slice(0, 400)}`);
    }
  } else {
    lines.push("Comments: none could be collected.");
  }
  lines.push("");
  lines.push(
    `Reply with JSON only, no other text, in this shape:
{
  "video_summary": "One short paragraph (3-5 sentences) describing what the video shows and what it is about.",
  "commenter_consensus": "One short paragraph on the general opinion of the commenters: the main reactions, how much they agree, and any notable disagreement or recurring jokes. Weigh highly liked comments more. If there are no comments, say so.",
  "overall_sentiment": "positive | mostly positive | mixed | mostly negative | negative | no comments"
}`
  );
  return lines.join("\n");
}

async function askClaude(settings, data) {
  const images = data.frames.map((f) => ({
    type: "image",
    source: { type: "base64", media_type: "image/jpeg", data: f.dataUrl.split(",")[1] },
  }));

  const res = await fetch("https://api.anthropic.com/v1/messages", {
    method: "POST",
    headers: {
      "content-type": "application/json",
      "x-api-key": settings.apiKey,
      "anthropic-version": "2023-06-01",
      "anthropic-dangerous-direct-browser-access": "true",
    },
    body: JSON.stringify({
      model: settings.model,
      max_tokens: 1024,
      system:
        "You summarize Instagram videos for a viewer. Be accurate and neutral, describe only what the evidence supports, and keep it brief.",
      messages: [{ role: "user", content: [...images, { type: "text", text: buildPrompt(data) }] }],
    }),
  });

  const body = await res.json().catch(() => ({}));
  if (!res.ok) throw new Error(body.error?.message || `Claude API error ${res.status}`);

  const text = (body.content || []).filter((b) => b.type === "text").map((b) => b.text).join("");
  const match = text.match(/\{[\s\S]*\}/);
  try {
    return JSON.parse(match ? match[0] : text);
  } catch {
    return { video_summary: text, commenter_consensus: "", overall_sentiment: "" };
  }
}

async function summarize(tabId) {
  const settings = await getSettings();
  if (!settings.apiKey) {
    update(tabId, { status: "error", error: "Add your Claude API key in the extension settings first." });
    return;
  }

  update(tabId, { status: "working", progress: "Starting…", result: null, error: null });
  try {
    const data = await browser.tabs.sendMessage(tabId, {
      type: "collect",
      options: { frameCount: Number(settings.frameCount), maxComments: Number(settings.maxComments) },
    });
    update(tabId, { progress: `Asking Claude (${data.frames.length} frames, ${data.comments.length} comments)…` });
    const result = await askClaude(settings, data);
    update(tabId, {
      status: "done",
      progress: "",
      url: data.url,
      result: { ...result, commentsRead: data.comments.length, framesUsed: data.frames.length },
    });
  } catch (e) {
    const msg = /Receiving end does not exist|Could not establish connection/.test(e.message)
      ? "Couldn't reach the page. Reload the Instagram tab and try again."
      : e.message;
    update(tabId, { status: "error", error: msg });
  }
}

browser.runtime.onMessage.addListener((msg, sender) => {
  switch (msg?.type) {
    case "summarize":
      summarize(msg.tabId);
      return Promise.resolve({ ok: true });
    case "getJob":
      return Promise.resolve(jobs.get(msg.tabId) || null);
    case "captureTab":
      return browser.tabs.captureVisibleTab(sender.tab.windowId, { format: "jpeg", quality: 85 });
    case "progress":
      if (sender.tab) update(sender.tab.id, { progress: msg.text });
      return;
  }
});

browser.tabs.onRemoved.addListener((tabId) => jobs.delete(tabId));
