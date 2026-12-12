import { decodeUrl } from './decode.js';

// Firefox's `chrome.*` is callback-based; its `browser.*` returns promises like Chrome's `chrome.*`.
const api = globalThis.browser ?? globalThis.chrome;

const OFFSCREEN_PATH = 'src/offscreen.html';
const DEFAULT_TITLE = api.runtime.getManifest().action.default_title;

const FEEDBACK = {
  ok: { text: '✓', color: '#188038', ms: 1500 },
  error: { text: '!', color: '#d93025', ms: 3000 },
};

const LINK_MENU_ID = 'copy-decoded-link';

const COPY_COMMAND = 'copy-decoded-url';

// Clicking the icon opens src/popup.html. The Ctrl+Shift+U shortcut skips the popup and
// copies straight away; the keypress grants activeTab, which is what makes tab.url readable.
api.commands.onCommand.addListener((command, tab) => {
  if (command !== COPY_COMMAND) return;
  const rawUrl = tab?.url || tab?.pendingUrl;
  if (!rawUrl) {
    // chrome://, about:, browser stores, other extensions' pages, etc. never grant activeTab.
    flash(tab?.id, 'error', "The browser doesn't let extensions read this page's URL");
    return;
  }
  copyDecoded(rawUrl, tab.id);
});

// Right-click a link → "Copy decoded link". The browser hands us the link's resolved
// URL directly, so this needs no access to the page.
api.runtime.onInstalled.addListener(registerMenus);
api.runtime.onStartup.addListener(registerMenus);

async function registerMenus() {
  await api.contextMenus.removeAll();
  api.contextMenus.create(
    { id: LINK_MENU_ID, title: 'Copy decoded link', contexts: ['link'] },
    () => void api.runtime.lastError, // already exists: fine
  );
}

api.contextMenus.onClicked.addListener((info, tab) => {
  if (info.menuItemId === LINK_MENU_ID && info.linkUrl) copyDecoded(info.linkUrl, tab?.id);
});

async function copyDecoded(rawUrl, tabId) {
  let text;
  try {
    text = decodeUrl(rawUrl);
  } catch {
    text = rawUrl; // Never block the copy on a decoding edge case.
  }

  try {
    await writeClipboard(text);
    await flash(tabId, 'ok', 'Copied!');
  } catch (err) {
    console.error('DecodedLinks: copy failed', err);
    await flash(tabId, 'error', `Couldn't copy: ${err?.message || err}`);
  }
}

// ---------------------------------------------------------------- clipboard

async function writeClipboard(text) {
  // Firefox's background page, and Chrome 157+ service workers, can use the async Clipboard API
  // directly thanks to "clipboardWrite". Older Chrome falls back to an offscreen document.
  if (typeof navigator.clipboard?.writeText === 'function') {
    try {
      await navigator.clipboard.writeText(text);
      return;
    } catch {
      // Fall through to the offscreen document.
    }
  }
  await writeViaOffscreen(text);
}

let offscreenQueue = Promise.resolve();

function writeViaOffscreen(text) {
  // Serialize so two quick copies don't race on creating/closing the single offscreen doc.
  const run = offscreenQueue.then(async () => {
    await ensureOffscreenDocument();
    try {
      const res = await api.runtime.sendMessage({
        target: 'decodedlinks-offscreen',
        type: 'copy',
        text,
      });
      if (!res?.ok) throw new Error(res?.error || 'Clipboard write failed');
    } finally {
      await api.offscreen.closeDocument().catch(() => {});
    }
  });
  offscreenQueue = run.catch(() => {});
  return run;
}

async function ensureOffscreenDocument() {
  if (!api.offscreen) throw new Error('Clipboard API unavailable');
  const url = api.runtime.getURL(OFFSCREEN_PATH);
  const existing = await api.runtime.getContexts({
    contextTypes: ['OFFSCREEN_DOCUMENT'],
    documentUrls: [url],
  });
  if (existing.length > 0) return;

  await api.offscreen.createDocument({
    url: OFFSCREEN_PATH,
    reasons: ['CLIPBOARD'],
    justification: 'Write the decoded URL to the clipboard.',
  });
}

// ---------------------------------------------------------------- badge feedback

const resetTimers = new Map();

async function flash(tabId, kind, title) {
  const { text, color, ms } = FEEDBACK[kind];
  const target = tabId == null ? {} : { tabId };

  try {
    await Promise.all([
      api.action.setBadgeBackgroundColor({ ...target, color }),
      api.action.setBadgeTextColor?.({ ...target, color: '#ffffff' }), // missing in some Firefox builds
      api.action.setBadgeText({ ...target, text }),
      api.action.setTitle({ ...target, title }),
    ]);
  } catch {
    return; // Tab closed mid-flight; nothing to show feedback on.
  }

  clearTimeout(resetTimers.get(tabId));
  resetTimers.set(
    tabId,
    setTimeout(() => {
      resetTimers.delete(tabId);
      api.action.setBadgeText({ ...target, text: '' }).catch(() => {});
      api.action.setTitle({ ...target, title: DEFAULT_TITLE }).catch(() => {});
    }, ms),
  );
}
