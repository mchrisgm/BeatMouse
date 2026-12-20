const form = document.getElementById("upload-form");
const statusText = document.getElementById("status");
const zipInput = document.getElementById("zip");
const nameInput = document.getElementById("name");
const albumInput = document.getElementById("album");
const log = document.getElementById("log");

const ALLOWED = [".dat", ".json", ".egg", ".ogg", ".png", ".jpg", ".jpeg"];

function addLog(text, isError) {
  const li = document.createElement("li");
  li.textContent = text;
  if (isError) li.className = "error";
  log.appendChild(li);
}

async function errorText(res) {
  try {
    return (await res.json()).error;
  } catch (e) {
    return `HTTP ${res.status}`;
  }
}

async function readZip(file) {
  const zip = await JSZip.loadAsync(file);
  const files = [];
  for (const entry of Object.values(zip.files)) {
    if (entry.dir) continue;
    const name = entry.name.split("/").pop();
    if (!ALLOWED.some((ext) => name.toLowerCase().endsWith(ext))) continue;
    files.push({ name, entry });
  }
  return files;
}

zipInput.addEventListener("change", async () => {
  if (!zipInput.files[0] || nameInput.value) return;
  try {
    const files = await readZip(zipInput.files[0]);
    const info = files.find((f) => f.name.toLowerCase() === "info.dat");
    if (info) {
      const dat = JSON.parse(await info.entry.async("string"));
      nameInput.value = (dat._songName || "").replace(/[^A-Za-z0-9 _.()'&,!-]/g, "").trim().replace(/ /g, "_");
    }
  } catch (e) {
    // The name is only a suggestion, so a zip we can't read here is reported on upload.
  }
});

form.addEventListener("submit", async (event) => {
  event.preventDefault();
  const button = form.querySelector("button");
  const album = albumInput.value.trim();
  const song = album ? `${album}/${nameInput.value.trim()}` : nameInput.value.trim();
  log.replaceChildren();
  button.disabled = true;
  try {
    const files = await readZip(zipInput.files[0]);
    if (!files.some((f) => f.name.toLowerCase() === "info.dat")) throw new Error("The zip has no Info.dat, so it is not a Beat Saber song.");
    for (const { name, entry } of files) {
      const res = await fetch(`/api/songs/${encodeURIComponent(song)}/files/${encodeURIComponent(name)}`, {
        method: "PUT",
        body: await entry.async("blob"),
      });
      if (!res.ok) throw new Error(`${name}: ${await errorText(res)}`);
      addLog(`Uploaded ${name}`);
    }
    const refresh = await fetch("/api/songs/refresh", { method: "POST" });
    if (!refresh.ok) throw new Error(`Uploaded, but the song list did not refresh: ${await errorText(refresh)}`);
    addLog(`Done. ${song} is now in the song list.`);
  } catch (e) {
    addLog(e.message, true);
  } finally {
    button.disabled = false;
  }
});

(async () => {
  const res = await fetch("/api/me");
  const { user, loginEnabled } = res.ok ? await res.json() : {};
  if (!loginEnabled) {
    statusText.textContent = "Login is not set up on this server, so uploads are off.";
  } else if (!user) {
    statusText.textContent = "Log in with Discord to upload songs.";
    const link = document.createElement("a");
    link.href = "/login?next=/upload.html";
    link.textContent = " Log in";
    statusText.appendChild(link);
  } else if (!user.isAdmin) {
    statusText.textContent = `You're logged in as ${user.name}, but only admins can upload songs.`;
  } else {
    statusText.textContent = `Logged in as ${user.name}.`;
    form.hidden = false;
    // Suggest the albums that already exist.
    const songs = await fetch("/api/songs").then((r) => (r.ok ? r.json() : [])).catch(() => []);
    for (const name of new Set(songs.map((s) => s.album).filter(Boolean))) document.getElementById("albums").append(new Option(name));
  }
})();
