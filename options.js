const DEFAULTS = { apiKey: "", model: "claude-sonnet-5-5", frameCount: 6, maxComments: 80 };
const fields = Object.keys(DEFAULTS);

async function load() {
  const saved = { ...DEFAULTS, ...(await browser.storage.local.get(fields)) };
  for (const f of fields) document.getElementById(f).value = saved[f];
}

document.getElementById("save").onclick = async () => {
  const values = {};
  for (const f of fields) {
    const el = document.getElementById(f);
    values[f] = el.type === "number" ? Number(el.value) || DEFAULTS[f] : el.value.trim() || DEFAULTS[f];
  }
  await browser.storage.local.set(values);
  const saved = document.getElementById("saved");
  saved.textContent = "Saved";
  setTimeout(() => (saved.textContent = ""), 1500);
};

load();
