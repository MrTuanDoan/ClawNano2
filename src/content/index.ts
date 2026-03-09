/**
 * Content script — runs in ISOLATED world.
 * Relays messages between the MAIN-world injector and the background service worker.
 * Also injects the injector script into the page's MAIN world.
 */

const CHANNEL = 'CLAWNANO2_INTERCEPT';

// ─── Inject the MAIN-world interceptor ──────────────────────

function injectInterceptor() {
  const script = document.createElement('script');
  script.src = chrome.runtime.getURL('dist/injector.js');
  script.onload = () => script.remove();
  (document.head || document.documentElement).appendChild(script);
}

injectInterceptor();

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
    // Execute a replay request from within the page context (same cookies/auth)
    window.postMessage({
      channel: CHANNEL,
      type: 'REPLAY_REQUEST',
      data: msg.payload,
    }, '*');
  }
});

// ─── Listen for replay results from MAIN world ─────────────

window.addEventListener('message', (event) => {
  if (event.source !== window) return;
  if (event.data?.channel === CHANNEL && event.data?.type === 'REPLAY_RESULT') {
    chrome.runtime.sendMessage({
      type: 'REPLAY_RESULT',
      payload: event.data.data,
    });
  }
});

console.log('[ClawNano2] 📡 Content script relay loaded');
