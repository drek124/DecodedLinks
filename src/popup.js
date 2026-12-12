import { decodeUrl } from './decode.js';

// Firefox's `chrome.*` is callback-based; its `browser.*` returns promises like Chrome's `chrome.*`.
const api = globalThis.browser ?? globalThis.chrome;

const $ = (id) => document.getElementById(id);
const titleInput = $('title');
const urlOutput = $('url');
const copyUrlBtn = $('copy-url');
const copyLinkBtn = $('copy-link');
const status = $('status');

const CLOSE_AFTER_MS = 800;

let decoded = '';

async function init() {
  // Opening the popup grants activeTab, which is what makes tab.url and tab.title readable.
  const [tab] = await api.tabs.query({ active: true, currentWindow: true });
  const rawUrl = tab?.url || tab?.pendingUrl;
  if (!rawUrl) {
    // chrome://, about:, browser stores, other extensions' pages, etc. never grant activeTab.
    $('blocked').hidden = false;
    return;
  }

  try {
    decoded = decodeUrl(rawUrl);
  } catch {
    decoded = rawUrl; // Never block the copy on a decoding edge case.
  }

  urlOutput.value = decoded;
  titleInput.value = (tab.title || '').trim();
  titleInput.placeholder = decoded;
  $('ready').hidden = false;
  titleInput.focus();
  titleInput.select();
}

copyUrlBtn.addEventListener('click', () => run(copyUrlBtn, () => writeText(decoded)));

copyLinkBtn.addEventListener('click', () => run(copyLinkBtn, copyHyperlink));

titleInput.addEventListener('keydown', (e) => {
  if (e.key === 'Enter' && !e.isComposing) {
    e.preventDefault();
    copyLinkBtn.click();
  }
});

// The link text becomes a clickable link in rich editors (Word, Google Docs, Outlook, Notion,
// Slack, Teams…). Plain-text-only places (most social composers, terminals) get the URL instead,
// so they can still build their own link preview.
function copyHyperlink() {
  const text = titleInput.value.trim() || decoded;
  const html = `<a href="${escapeHtml(decoded)}">${escapeHtml(text)}</a>`;
  return writeRich({ 'text/html': html, 'text/plain': decoded });
}

async function run(button, copy) {
  copyUrlBtn.disabled = copyLinkBtn.disabled = true;
  try {
    await copy();
    button.classList.add('done');
    button.querySelector('.text').textContent = 'Copied!';
    setStatus('');
    setTimeout(() => window.close(), CLOSE_AFTER_MS);
  } catch (err) {
    console.error('DecodedLinks: copy failed', err);
    setStatus(`Couldn't copy: ${err?.message || err}`, true);
    copyUrlBtn.disabled = copyLinkBtn.disabled = false;
  }
}

function setStatus(text, isError = false) {
  status.textContent = text;
  status.classList.toggle('error', isError);
}

// ---------------------------------------------------------------- keyboard shortcut
//
// Firefox lets an extension rebind its own shortcut (commands.update), so the popup records the
// new keys itself. Chrome has no such API: there "Change" opens chrome://extensions/shortcuts.

const COPY_COMMAND = 'copy-decoded-url';
const IS_MAC = /Mac/i.test(navigator.userAgentData?.platform || navigator.platform || '');
const CAN_REBIND = typeof api.commands?.update === 'function';

const shortcutRow = $('shortcut-row');
const shortcutKeys = $('shortcut-keys');
const changeBtn = $('shortcut-change');
const resetBtn = $('shortcut-reset');

// Key names Firefox accepts in a shortcut, by KeyboardEvent.code. Letters, digits and F1-F12
// are handled in shortcutKey().
const NAMED_KEYS = {
  Comma: 'Comma', Period: 'Period', Space: 'Space',
  Home: 'Home', End: 'End', PageUp: 'PageUp', PageDown: 'PageDown',
  Insert: 'Insert', Delete: 'Delete',
  ArrowUp: 'Up', ArrowDown: 'Down', ArrowLeft: 'Left', ArrowRight: 'Right',
  MediaPlayPause: 'MediaPlayPause', MediaStop: 'MediaStop',
  MediaTrackNext: 'MediaNextTrack', MediaTrackPrevious: 'MediaPrevTrack',
};

let recording = false;

async function setupShortcut() {
  try {
    await refreshShortcut();
  } catch {
    return; // No commands API: leave the row hidden.
  }
  shortcutRow.hidden = false;
  resetBtn.hidden = !(CAN_REBIND && typeof api.commands.reset === 'function');
  changeBtn.addEventListener('click', CAN_REBIND ? toggleRecording : openShortcutSettings);
  resetBtn.addEventListener('click', resetShortcut);
}

async function refreshShortcut() {
  const commands = await api.commands.getAll();
  const shortcut = commands.find((c) => c.name === COPY_COMMAND)?.shortcut || '';
  shortcutKeys.textContent = shortcut || 'Not set';
  copyUrlBtn.title = shortcut ? `Or press ${shortcut} on any page to copy without opening this popup` : '';
}

async function openShortcutSettings() {
  try {
    if (typeof api.commands.openShortcutSettings === 'function') {
      await api.commands.openShortcutSettings();
    } else {
      await api.tabs.create({ url: 'chrome://extensions/shortcuts' });
    }
    window.close();
  } catch (err) {
    setStatus(`Couldn't open the shortcut settings: ${err?.message || err}`, true);
  }
}

async function resetShortcut() {
  stopRecording();
  try {
    await api.commands.reset(COPY_COMMAND);
    await refreshShortcut();
    setStatus(`Shortcut reset to ${shortcutKeys.textContent}`);
  } catch (err) {
    setStatus(`Couldn't reset the shortcut: ${err?.message || err}`, true);
  }
}

function toggleRecording() {
  if (recording) {
    stopRecording();
    setStatus('');
    return;
  }
  recording = true;
  shortcutKeys.textContent = 'Press keys…';
  shortcutKeys.classList.add('recording');
  changeBtn.textContent = 'Cancel';
  setStatus('Press the new shortcut, e.g. Ctrl+Shift+U. Esc cancels.');
  // Capture phase so the keys never reach the link-text field (Enter would copy).
  document.addEventListener('keydown', onRecordKey, true);
}

function stopRecording() {
  if (!recording) return;
  recording = false;
  document.removeEventListener('keydown', onRecordKey, true);
  shortcutKeys.classList.remove('recording');
  changeBtn.textContent = 'Change';
  refreshShortcut().catch(() => {});
}

async function onRecordKey(e) {
  e.preventDefault();
  e.stopPropagation();
  if (e.repeat) return;
  if (e.key === 'Escape') {
    stopRecording();
    setStatus('');
    return;
  }

  const mods = [];
  if (IS_MAC) {
    if (e.metaKey) mods.push('Command');
    if (e.ctrlKey) mods.push('MacCtrl');
  } else if (e.ctrlKey) {
    mods.push('Ctrl');
  }
  if (e.altKey) mods.push('Alt');
  if (e.shiftKey) mods.push('Shift');

  const key = shortcutKey(e.code);
  if (!key) {
    // Still holding modifiers (or an unsupported key): show what we have so far.
    shortcutKeys.textContent = mods.length ? `${mods.join('+')}+…` : 'Press keys…';
    return;
  }

  const shortcut = [...mods, key].join('+');
  shortcutKeys.textContent = shortcut;
  if (!/^F\d+$/.test(key) && !mods.some((m) => m !== 'Shift')) {
    setStatus(`Add ${IS_MAC ? 'Command, Ctrl' : 'Ctrl'} or Alt, e.g. ${IS_MAC ? 'Command' : 'Ctrl'}+Shift+${key}`, true);
    return;
  }

  try {
    await api.commands.update({ name: COPY_COMMAND, shortcut });
    stopRecording();
    setStatus(`Shortcut set to ${shortcut}`);
  } catch (err) {
    // Keep recording so the user can try another combination.
    setStatus(`Can't use ${shortcut}: ${err?.message || err}`, true);
  }
}

function shortcutKey(code) {
  if (/^Key[A-Z]$/.test(code)) return code.slice(3);
  if (/^Digit\d$/.test(code)) return code.slice(5);
  if (/^F([1-9]|1[0-2])$/.test(code)) return code;
  return NAMED_KEYS[code] || null;
}

// ---------------------------------------------------------------- clipboard

async function writeText(text) {
  try {
    await navigator.clipboard.writeText(text);
  } catch {
    copyViaEvent({ 'text/plain': text });
  }
}

async function writeRich(data) {
  if (typeof ClipboardItem === 'function' && navigator.clipboard?.write) {
    try {
      const item = {};
      for (const [type, value] of Object.entries(data)) item[type] = new Blob([value], { type });
      await navigator.clipboard.write([new ClipboardItem(item)]);
      return;
    } catch {
      // Fall through to the copy-event route.
    }
  }
  copyViaEvent(data);
}

// Fallback: hijack a synthetic copy event and fill clipboardData ourselves (allowed by "clipboardWrite").
function copyViaEvent(data) {
  let filled = false;
  const onCopy = (e) => {
    for (const [type, value] of Object.entries(data)) e.clipboardData.setData(type, value);
    e.preventDefault();
    filled = true;
  };
  document.addEventListener('copy', onCopy);
  try {
    if (!document.execCommand('copy') || !filled) throw new Error('Clipboard write failed');
  } finally {
    document.removeEventListener('copy', onCopy);
  }
}

function escapeHtml(s) {
  return s.replace(/[&<>"']/g, (c) => `&#${c.charCodeAt(0)};`);
}

// ---------------------------------------------------------------- start

init();
setupShortcut();
