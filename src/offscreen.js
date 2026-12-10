// Offscreen documents can't be focused, so navigator.clipboard isn't usable here.
// A selected <textarea> + execCommand('copy') works (needs "clipboardWrite").
chrome.runtime.onMessage.addListener((message, _sender, sendResponse) => {
  if (message?.target !== 'decodedlinks-offscreen' || message.type !== 'copy') return;

  const field = document.getElementById('clip');
  try {
    field.value = String(message.text);
    field.select();
    const ok = document.execCommand('copy');
    sendResponse(ok ? { ok: true } : { ok: false, error: 'execCommand("copy") returned false' });
  } catch (err) {
    sendResponse({ ok: false, error: err?.message || String(err) });
  } finally {
    field.value = '';
  }
});
