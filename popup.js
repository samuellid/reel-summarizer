const $ = (id) => document.getElementById(id);
let tabId = null;

function render(job) {
  const status = $("status");
  status.className = "muted";
  $("go").disabled = job?.status === "working";

  if (!job) {
    status.textContent = "";
    $("result").hidden = true;
    return;
  }
  if (job.status === "working") status.textContent = job.progress || "Working…";
  if (job.status === "error") {
    status.textContent = job.error;
    status.className = "error";
  }
  if (job.status === "done") {
    status.textContent = "";
    const r = job.result;
    $("summary").textContent = r.video_summary || "";
    $("consensus").textContent = r.commenter_consensus || "";
    $("sentiment").textContent = r.overall_sentiment || "";
    $("meta").textContent = `Based on ${r.framesUsed} frames and ${r.commentsRead} comments.`;
  }
  $("result").hidden = job.status !== "done";
}

async function init() {
  const [tab] = await browser.tabs.query({ active: true, currentWindow: true });
  tabId = tab?.id;

  if (!tab?.url?.startsWith("https://www.instagram.com/")) {
    $("go").disabled = true;
    $("status").textContent = "Open an Instagram video (a reel or post) to use this.";
    return;
  }

  const { apiKey } = await browser.storage.local.get("apiKey");
  if (!apiKey) {
    const link = Object.assign(document.createElement("a"), { href: "#", textContent: "settings" });
    link.onclick = (e) => { e.preventDefault(); browser.runtime.openOptionsPage(); };
    $("status").replaceChildren("Add your Claude API key in ", link, " first.");
  }

  render(await browser.runtime.sendMessage({ type: "getJob", tabId }));
}

$("go").onclick = () => browser.runtime.sendMessage({ type: "summarize", tabId });
$("settings").onclick = (e) => { e.preventDefault(); browser.runtime.openOptionsPage(); };
$("copy").onclick = async () => {
  const text =
    `What the video is about:\n${$("summary").textContent}\n\n` +
    `What commenters think (${$("sentiment").textContent}):\n${$("consensus").textContent}`;
  await navigator.clipboard.writeText(text);
  $("copy").textContent = "Copied";
  setTimeout(() => ($("copy").textContent = "Copy"), 1200);
};

browser.runtime.onMessage.addListener((msg) => {
  if (msg?.type === "jobUpdate" && msg.tabId === tabId) render(msg.job);
});

init();
