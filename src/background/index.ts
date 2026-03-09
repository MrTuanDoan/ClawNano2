/**
 * Background service worker — central hub for:
 * 1. Storing captured requests
 * 2. Managing filter rules
 * 3. Routing replay commands to content scripts
 */

import { 
  CapturedRequest, 
  FilterRule,
  ExtMessage, 
  ReplayResult,
  STORAGE_KEYS, 
  DEFAULT_FILTER_RULES, 
  generateId 
} from '../shared/types';
import { applyFilters, isTrackingRequest } from '../shared/filter-engine';

// ─── In-memory state ────────────────────────────────────────

let requests: CapturedRequest[] = [];
let filterRules: FilterRule[] = [...DEFAULT_FILTER_RULES];
let captureActive = false;
let replayResults: ReplayResult[] = [];

// ─── Initialize from storage ────────────────────────────────

async function init() {
  const stored = await chrome.storage.local.get([
    STORAGE_KEYS.REQUESTS,
    STORAGE_KEYS.FILTERS,
    STORAGE_KEYS.CAPTURE_ACTIVE,
  ]);
  if (stored[STORAGE_KEYS.REQUESTS]) {
    requests = stored[STORAGE_KEYS.REQUESTS];
  }
  if (stored[STORAGE_KEYS.FILTERS]) {
    filterRules = stored[STORAGE_KEYS.FILTERS];
    // Migrate old rules that don't have 'action' field
    let migrated = false;
    for (const rule of filterRules) {
      if (!rule.action) {
        rule.action = rule.name.toLowerCase().startsWith('skip') ? 'exclude' : 'include';
        migrated = true;
      }
    }
    if (migrated) saveFilters();
  }
  if (stored[STORAGE_KEYS.CAPTURE_ACTIVE] !== undefined) {
    captureActive = stored[STORAGE_KEYS.CAPTURE_ACTIVE];
  }
  // Restore badge state
  if (captureActive) {
    chrome.action.setBadgeText({ text: '●' });
    chrome.action.setBadgeBackgroundColor({ color: '#ef4444' });
    // Broadcast to tabs so injectors start sending
    broadcastCaptureState();
  }
  console.log(`[ClawNano2] BG init — ${requests.length} stored requests, capture: ${captureActive}`);
}

init();

// ─── Persist helpers ────────────────────────────────────────

async function saveRequests() {
  // Keep max 500 requests to avoid storage issues
  if (requests.length > 500) {
    requests = requests.slice(-500);
  }
  await chrome.storage.local.set({ [STORAGE_KEYS.REQUESTS]: requests });
}

async function saveFilters() {
  await chrome.storage.local.set({ [STORAGE_KEYS.FILTERS]: filterRules });
}

async function saveCaptureState() {
  await chrome.storage.local.set({ [STORAGE_KEYS.CAPTURE_ACTIVE]: captureActive });
}

// ─── Broadcast capture state to all tabs ────────────────────

async function broadcastCaptureState() {
  const tabs = await chrome.tabs.query({});
  for (const tab of tabs) {
    if (tab.id) {
      chrome.tabs.sendMessage(tab.id, {
        type: 'TOGGLE_CAPTURE',
        payload: { active: captureActive },
      }).catch(() => {}); // Tab might not have content script
    }
  }
}

// ─── Message handler ────────────────────────────────────────

chrome.runtime.onMessage.addListener((msg: ExtMessage, sender, sendResponse) => {
  switch (msg.type) {

    case 'REQUEST_CAPTURED': {
      if (!captureActive) break;
      const data = msg.payload;
      
      // Quick reject tracking requests
      if (isTrackingRequest(data.url)) break;

      const captured: CapturedRequest = {
        id: generateId(),
        timestamp: Date.now(),
        url: data.url,
        method: data.method,
        headers: data.headers,
        body: data.body,
        bodyRaw: data.bodyRaw,
        contentType: data.contentType,
        origin: data.origin,
        tabId: sender.tab?.id,
        domain: data.domain,
        path: data.path,
        matched: false,
        response: data.response,
      };

      // Apply filters
      const result = applyFilters(filterRules, captured);
      captured.matched = result.matched;
      captured.matchedRule = result.matchedRule;

      // Store all requests (matched flag indicates relevance)
      requests.push(captured);
      saveRequests();

      // Notify popup if open
      chrome.runtime.sendMessage({
        type: 'REQUEST_CAPTURED',
        payload: captured,
      }).catch(() => {}); // Popup might not be open

      // Update badge with count of matched requests
      const matchedCount = requests.filter(r => r.matched).length;
      chrome.action.setBadgeText({ text: matchedCount > 0 ? String(matchedCount) : '' });
      chrome.action.setBadgeBackgroundColor({ color: '#6366f1' });
      break;
    }

    case 'TOGGLE_CAPTURE': {
      captureActive = msg.payload.active;
      saveCaptureState();
      broadcastCaptureState();

      // Update icon badge
      if (captureActive) {
        chrome.action.setBadgeText({ text: '●' });
        chrome.action.setBadgeBackgroundColor({ color: '#ef4444' });
      } else {
        const matchedCount = requests.filter(r => r.matched).length;
        chrome.action.setBadgeText({ text: matchedCount > 0 ? String(matchedCount) : '' });
        chrome.action.setBadgeBackgroundColor({ color: '#6366f1' });
      }
      
      sendResponse({ success: true, active: captureActive });
      return true;
    }

    case 'GET_REQUESTS': {
      const filter = msg.payload?.filter; // 'all' | 'matched' | 'unmatched'
      let filtered = requests;
      if (filter === 'matched') filtered = requests.filter(r => r.matched);
      if (filter === 'unmatched') filtered = requests.filter(r => !r.matched);
      sendResponse({ requests: filtered, captureActive });
      return true;
    }

    case 'CLEAR_REQUESTS': {
      requests = [];
      replayResults = [];
      saveRequests();
      chrome.action.setBadgeText({ text: captureActive ? '●' : '' });
      sendResponse({ success: true });
      return true;
    }

    case 'DELETE_REQUEST': {
      requests = requests.filter(r => r.id !== msg.payload.id);
      saveRequests();
      sendResponse({ success: true });
      return true;
    }

    case 'STAR_REQUEST': {
      const req = requests.find(r => r.id === msg.payload.id);
      if (req) {
        req.starred = !req.starred;
        if (msg.payload.label) req.label = msg.payload.label;
        saveRequests();
      }
      sendResponse({ success: true });
      return true;
    }

    case 'GET_FILTERS': {
      sendResponse({ filters: filterRules });
      return true;
    }

    case 'SAVE_FILTERS': {
      filterRules = msg.payload.filters;
      saveFilters();
      // Re-evaluate all requests with new filters
      for (const req of requests) {
        const result = applyFilters(filterRules, req);
        req.matched = result.matched;
        req.matchedRule = result.matchedRule;
      }
      saveRequests();
      sendResponse({ success: true });
      return true;
    }

    case 'ADD_EXCLUDE_RULE': {
      // Quick-add a new exclude rule from the "Filter Out" button
      const newRule = msg.payload.rule as import('../shared/types').FilterRule;
      filterRules.push(newRule);
      saveFilters();
      // Re-evaluate all requests
      for (const req of requests) {
        const result = applyFilters(filterRules, req);
        req.matched = result.matched;
        req.matchedRule = result.matchedRule;
      }
      saveRequests();
      // Notify sidepanel to refresh
      chrome.runtime.sendMessage({ type: 'FILTERS_UPDATED', payload: { filters: filterRules } }).catch(() => {});
      sendResponse({ success: true, filters: filterRules });
      return true;
    }

    case 'EDIT_AND_REPLAY':
    case 'REPLAY_REQUEST': {
      const replay = msg.payload;
      const original = requests.find(r => r.id === replay.sourceId);
      if (!original) {
        sendResponse({ success: false, error: 'Request not found' });
        return true;
      }

      // Build the replay request
      const replayData = {
        sourceId: original.id,
        url: replay.overrides?.url ?? original.url,
        method: replay.overrides?.method ?? original.method,
        headers: { ...original.headers, ...(replay.overrides?.headers ?? {}) },
        body: replay.overrides?.body ?? original.body,
      };

      // Send to the content script in the tab
      const tabId = original.tabId;
      if (tabId) {
        chrome.tabs.sendMessage(tabId, {
          type: 'REPLAY_IN_PAGE',
          payload: replayData,
        }).catch(() => {
          // Tab might be closed, try active tab
          chrome.tabs.query({ active: true, currentWindow: true }, (tabs) => {
            if (tabs[0]?.id) {
              chrome.tabs.sendMessage(tabs[0].id, {
                type: 'REPLAY_IN_PAGE',
                payload: replayData,
              });
            }
          });
        });
      }
      sendResponse({ success: true, message: 'Replay sent to tab' });
      return true;
    }

    case 'REPLAY_RESULT': {
      const result: ReplayResult = msg.payload;
      replayResults.push(result);
      // Forward to popup
      chrome.runtime.sendMessage({
        type: 'REPLAY_RESULT',
        payload: result,
      }).catch(() => {});
      break;
    }

    case 'CAPTURE_STATUS': {
      sendResponse({ active: captureActive, count: requests.length, matched: requests.filter(r => r.matched).length });
      return true;
    }

    case 'EXPORT_REQUESTS': {
      const matched = requests.filter(r => r.matched || r.starred);
      sendResponse({ requests: matched, replayResults });
      return true;
    }
  }
});

// ─── Tab activation: sync capture state ─────────────────────

chrome.tabs.onActivated.addListener(async (info) => {
  if (captureActive) {
    chrome.tabs.sendMessage(info.tabId, {
      type: 'TOGGLE_CAPTURE',
      payload: { active: true },
    }).catch(() => {});
  }
});

// ─── New tab loaded: inject capture state ───────────────────

chrome.tabs.onUpdated.addListener((tabId, changeInfo) => {
  if (changeInfo.status === 'complete' && captureActive) {
    chrome.tabs.sendMessage(tabId, {
      type: 'TOGGLE_CAPTURE',
      payload: { active: true },
    }).catch(() => {});
  }
});

console.log('[ClawNano2] 🧠 Background service worker loaded');

// ─── Open SidePanel on toolbar icon click ───────────────────
// This replaces the popup — clicking the icon opens the side panel

chrome.action.onClicked.addListener((tab) => {
  if (tab.id) {
    (chrome.sidePanel as any).open({ tabId: tab.id }).catch((e: any) => {
      console.error('[ClawNano2] sidePanel.open failed:', e);
    });
  }
});
