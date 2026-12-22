// Tells the server about errors nothing caught, so a break on someone's device can be found and fixed.
// Sends the error, the screen it happened on and the browser, and nothing about the player.

const crashesSent = new Set();

function reportCrash(error, message = '') {
  const text = String(error && error.message ? `${error.name}: ${error.message}` : message || error || '');
  const stack = String(error && error.stack || '').replaceAll(location.origin, '');
  // "Script error." and extension code are other people's; a broken frame repeats 60 times a second.
  if (!text || text == 'Script error.' || /extension:\/\//.test(stack) || crashesSent.has(text) || crashesSent.size >= 5) return;
  crashesSent.add(text);
  let screen = 'start';
  try { screen = canvasState + (practice ? ' practice' : endless ? ' endless' : ''); } catch (e) { /* broke before the game was set up */ }
  apiFetch('/api/crashes', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ message: text, stack, screen, device: `${PLATFORM} ${navigator.userAgent}` }),
  }).catch(() => {});
}

addEventListener('error', (event) => { if (event.message) reportCrash(event.error, event.message); });
addEventListener('unhandledrejection', (event) => reportCrash(event.reason));
