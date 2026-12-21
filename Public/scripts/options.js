//----------------------Load & Save Game Options-------------------------------------
function loadOptions() {
  if (localStorage.getItem('options') != null) {
    options = JSON.parse(localStorage.getItem('options'));
    if (options['app_version'] < version) {
      options = default_options;
    } else if (options['app_version'] > version) {
      console.error("Outdated client! Try refreshing the page.");
    }
  } else {
    options = default_options;
  }
  // Settings added after the player's options were saved start at their defaults.
  for (const key in default_options) options[key] ??= default_options[key];
  saveOptions();
}

let optionsUploadTimer = null;
function saveOptions() {
  localStorage.setItem('options', JSON.stringify(options));
  if (!loggedIn) return;
  // Sliders save on every step, so send the settings once they stop changing.
  clearTimeout(optionsUploadTimer);
  optionsUploadTimer = setTimeout(uploadOptions, 1500);
}

function uploadOptions() {
  apiFetch('/api/settings', {
    method: 'PUT',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ settings: options }),
  }).catch((e) => console.error(e));
}

// A logged-in player's saved settings win over this device's; with none saved yet, this device's are kept.
async function loadAccountOptions() {
  try {
    const res = await apiFetch('/api/settings');
    if (!res.ok) throw new Error('Could not load settings (' + res.status + ')');
    const saved = (await res.json()).settings;
    if (saved && saved.app_version == version) {
      options = saved;
      for (const key in default_options) options[key] ??= default_options[key];
      localStorage.setItem('options', JSON.stringify(options));
    } else {
      uploadOptions();
    }
  } catch (e) {
    console.error(e);
  }
}
//----------------------------------------------------------------------------------------