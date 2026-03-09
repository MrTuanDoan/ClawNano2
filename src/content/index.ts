/**
 * Content script — runs in ISOLATED world at document_start.
 * Injects interceptor into MAIN world via inline <script> (synchronous = no timing gap).
 * Relays messages between MAIN world ↔ background service worker.
 */

const CHANNEL = 'CLAWNANO2_INTERCEPT';

// ─── Inject interceptor SYNCHRONOUSLY via inline script ─────
// Using src= injection is async (script loads after fetch may already happen).
// Inline injection runs the code immediately, before page scripts execute.

function injectInterceptorInline() {
  const url = chrome.runtime.getURL('dist/injector.js');
  const script = document.createElement('script');
  // Inline approach: fetch the script text and inject synchronously
  // BUT we are at document_start — document.head may not exist yet
  // Use document.documentElement as fallback
  script.src = url;
  // Set to run before other scripts via defer=false (default)
  script.async = false;
  (document.head || document.documentElement).prepend(script);
}

injectInterceptorInline();

// ─── On init: ask background for current capture state ──────
// So if page reloads while capture is ON, the new page immediately starts capturing

chrome.runtime.sendMessage({ type: 'CAPTURE_STATUS' }, (resp) => {
  if (chrome.runtime.lastError) return;
  if (resp?.active) {
    window.postMessage({
      channel: CHANNEL,
      type: 'SET_CAPTURE',
      active: true,
    }, '*');
  }
});

// ─── Relay: MAIN world → Background ────────────────────────

window.addEventListener('message', (event) => {
  if (event.source !== window) return;
  if (event.data?.channel !== CHANNEL) return;

  if (event.data.type === 'REQUEST_CAPTURED') {
    chrome.runtime.sendMessage({
      type: 'REQUEST_CAPTURED',
      payload: event.data.data,
    });
  }

  if (event.data.type === 'REPLAY_RESULT') {
    chrome.runtime.sendMessage({
      type: 'REPLAY_RESULT',
      payload: event.data.data,
    });
  }
});

// ─── Relay: Background → MAIN world ────────────────────────

chrome.runtime.onMessage.addListener((msg, _sender, _sendResponse) => {
  if (msg.type === 'TOGGLE_CAPTURE') {
    window.postMessage({
      channel: CHANNEL,
      type: 'SET_CAPTURE',
      active: msg.payload.active,
    }, '*');
  }

  if (msg.type === 'REPLAY_IN_PAGE') {
    window.postMessage({
      channel: CHANNEL,
      type: 'REPLAY_REQUEST',
      data: msg.payload,
    }, '*');
  }
});

console.log('[ClawNano2] 📡 Content relay loaded');
