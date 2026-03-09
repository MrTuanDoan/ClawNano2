/**
 * Popup/Sidepanel script — UI for captured requests, filters, and replay.
 */

import { 
  CapturedRequest, 
  FilterRule, 
  ExtMessage, 
  ReplayResult,
  DEFAULT_FILTER_RULES, 
  generateId 
} from '../shared/types';

// ─── Detect sidepanel context ────────────────────────────────
// Add class so CSS can apply full-height layout
if (window.location.pathname.includes('sidepanel')) {
  document.body.classList.add('sidepanel');
}

// ─── DOM References ──────────────────────────────────────────

const btnCapture = document.getElementById('btn-capture')!;
const captureLabel = document.getElementById('capture-label')!;
const reqCount = document.getElementById('req-count')!;
const filterView = document.getElementById('filter-view') as HTMLSelectElement;
const btnClear = document.getElementById('btn-clear')!;
const requestList = document.getElementById('request-list')!;
const filterList = document.getElementById('filter-list')!;
const btnAddRule = document.getElementById('btn-add-rule')!;
const btnResetFilters = document.getElementById('btn-reset-filters')!;
const replayEditor = document.getElementById('replay-editor')!;
const replayResults = document.getElementById('replay-results')!;

let requests: CapturedRequest[] = [];
let filters: FilterRule[] = [];
let captureActive = false;
let selectedRequestId: string | null = null;

// ─── Tabs ───────────────────────────────────────────────────

document.querySelectorAll('.tab').forEach(tab => {
  tab.addEventListener('click', () => {
    document.querySelectorAll('.tab').forEach(t => t.classList.remove('active'));
    document.querySelectorAll('.tab-content').forEach(tc => tc.classList.remove('active'));
    tab.classList.add('active');
    const target = tab.getAttribute('data-tab')!;
    document.getElementById(`tab-${target}`)!.classList.add('active');
  });
});

// ─── Initialize ─────────────────────────────────────────────

async function init() {
  // Get current state
  const resp = await chrome.runtime.sendMessage({ type: 'GET_REQUESTS', payload: { filter: filterView.value } });
  requests = resp.requests || [];
  captureActive = resp.captureActive || false;
  updateCaptureButton();
  renderRequests();

  // Get filters
  const fResp = await chrome.runtime.sendMessage({ type: 'GET_FILTERS' });
  filters = fResp.filters || DEFAULT_FILTER_RULES;
  renderFilters();
}

init();

// ─── Capture Toggle ─────────────────────────────────────────

btnCapture.addEventListener('click', async () => {
  const resp = await chrome.runtime.sendMessage({ 
    type: 'TOGGLE_CAPTURE', 
    payload: { active: !captureActive } 
  });
  captureActive = resp.active;
  updateCaptureButton();
});

function updateCaptureButton() {
  if (captureActive) {
    btnCapture.classList.add('active');
    captureLabel.textContent = 'REC';
  } else {
    btnCapture.classList.remove('active');
    captureLabel.textContent = 'OFF';
  }
}

// ─── Listen for new requests ────────────────────────────────

chrome.runtime.onMessage.addListener((msg: ExtMessage) => {
  if (msg.type === 'REQUEST_CAPTURED') {
    const req = msg.payload as CapturedRequest;
    requests.push(req);
    renderRequests();
  }
  if (msg.type === 'REPLAY_RESULT') {
    renderReplayResult(msg.payload as ReplayResult);
  }
});

// ─── Filter view change ─────────────────────────────────────

filterView.addEventListener('change', async () => {
  const resp = await chrome.runtime.sendMessage({ type: 'GET_REQUESTS', payload: { filter: filterView.value } });
  requests = resp.requests || [];
  renderRequests();
});

// ─── Clear ──────────────────────────────────────────────────

btnClear.addEventListener('click', async () => {
  if (confirm('Clear all captured requests?')) {
    await chrome.runtime.sendMessage({ type: 'CLEAR_REQUESTS' });
    requests = [];
    renderRequests();
  }
});

// ─── Render Requests ────────────────────────────────────────

function renderRequests() {
  const view = filterView.value;
  let filtered = requests;
  if (view === 'matched') filtered = requests.filter(r => r.matched);
  if (view === 'unmatched') filtered = requests.filter(r => !r.matched);

  reqCount.textContent = String(filtered.length);

  if (filtered.length === 0) {
    requestList.innerHTML = `
      <div class="empty-state">
        <p>No requests captured yet.</p>
        <p class="muted">Click <strong>● REC</strong> to start capturing, then use the target website.</p>
      </div>`;
    return;
  }

  // Newest first
  const sorted = [...filtered].reverse();

  requestList.innerHTML = sorted.map(req => {
    const statusClass = req.response && req.response.status >= 400 ? 'error' : '';
    const matchClass = req.starred ? 'starred' : (req.matched ? 'matched' : '');
    const expandedClass = selectedRequestId === req.id ? 'expanded' : '';
    
    return `
      <div class="request-item ${matchClass} ${expandedClass}" data-id="${req.id}">
        <div class="req-header">
          <span class="req-method ${req.method.toLowerCase()}">${req.method}</span>
          <span class="req-url" title="${escHtml(req.url)}">${truncateUrl(req.url)}</span>
          ${req.response ? `<span class="req-status ${statusClass}">${req.response.status}</span>` : ''}
          ${req.response ? `<span class="req-time">${req.response.duration}ms</span>` : ''}
        </div>
        <div class="req-meta">
          <span>${req.domain}</span>
          <span>${req.path}</span>
          ${req.matchedRule ? `<span class="req-rule">${escHtml(req.matchedRule)}</span>` : ''}
          <span>${new Date(req.timestamp).toLocaleTimeString()}</span>
        </div>
        <div class="req-actions">
          <button class="btn-star" data-id="${req.id}">${req.starred ? '★' : '☆'}</button>
          <button class="btn-replay" data-id="${req.id}">▶ Replay</button>
          <button class="btn-edit-replay" data-id="${req.id}">✏️ Edit & Replay</button>
          <button class="btn-delete" data-id="${req.id}">🗑️</button>
        </div>
        <div class="req-detail">
          <div class="detail-section">
            <h4>URL</h4>
            <pre>${escHtml(req.url)}</pre>
          </div>
          <div class="detail-section">
            <h4>Request Headers</h4>
            <pre>${escHtml(JSON.stringify(req.headers, null, 2))}</pre>
          </div>
          ${req.body ? `
          <div class="detail-section">
            <h4>Request Body</h4>
            <pre>${escHtml(typeof req.body === 'object' ? JSON.stringify(req.body, null, 2) : String(req.body))}</pre>
          </div>` : ''}
          ${req.response ? `
          <div class="detail-section">
            <h4>Response (${req.response.status} ${req.response.statusText})</h4>
            <pre>${escHtml(typeof req.response.body === 'object' ? JSON.stringify(req.response.body, null, 2) : String(req.response.body ?? ''))}</pre>
          </div>` : ''}
        </div>
      </div>`;
  }).join('');

  // Bind events
  requestList.querySelectorAll('.request-item').forEach(el => {
    el.addEventListener('click', (e) => {
      const target = e.target as HTMLElement;
      if (target.closest('button')) return; // Don't toggle on button clicks
      const id = el.getAttribute('data-id')!;
      selectedRequestId = selectedRequestId === id ? null : id;
      renderRequests();
    });
  });

  requestList.querySelectorAll('.btn-star').forEach(btn => {
    btn.addEventListener('click', async (e) => {
      const id = (btn as HTMLElement).getAttribute('data-id')!;
      await chrome.runtime.sendMessage({ type: 'STAR_REQUEST', payload: { id } });
      const req = requests.find(r => r.id === id);
      if (req) req.starred = !req.starred;
      renderRequests();
    });
  });

  requestList.querySelectorAll('.btn-delete').forEach(btn => {
    btn.addEventListener('click', async () => {
      const id = (btn as HTMLElement).getAttribute('data-id')!;
      await chrome.runtime.sendMessage({ type: 'DELETE_REQUEST', payload: { id } });
      requests = requests.filter(r => r.id !== id);
      renderRequests();
    });
  });

  requestList.querySelectorAll('.btn-replay').forEach(btn => {
    btn.addEventListener('click', async () => {
      const id = (btn as HTMLElement).getAttribute('data-id')!;
      await chrome.runtime.sendMessage({ 
        type: 'REPLAY_REQUEST', 
        payload: { sourceId: id, overrides: {} } 
      });
      // Switch to replay tab
      showReplayForRequest(id);
    });
  });

  requestList.querySelectorAll('.btn-edit-replay').forEach(btn => {
    btn.addEventListener('click', () => {
      const id = (btn as HTMLElement).getAttribute('data-id')!;
      showReplayEditor(id);
    });
  });
}

// ─── Replay Editor ──────────────────────────────────────────

function showReplayEditor(requestId: string) {
  const req = requests.find(r => r.id === requestId);
  if (!req) return;

  // Switch to replay tab
  document.querySelectorAll('.tab').forEach(t => t.classList.remove('active'));
  document.querySelectorAll('.tab-content').forEach(tc => tc.classList.remove('active'));
  document.querySelector('[data-tab="replay"]')!.classList.add('active');
  document.getElementById('tab-replay')!.classList.add('active');

  const bodyStr = typeof req.body === 'object' ? JSON.stringify(req.body, null, 2) : (req.body ?? '');
  const headersStr = JSON.stringify(req.headers, null, 2);

  replayEditor.innerHTML = `
    <h3 style="font-size: 13px; margin-bottom: 8px;">Edit & Replay</h3>
    <div class="detail-section">
      <h4>Method & URL</h4>
      <div style="display: flex; gap: 8px; margin-bottom: 8px;">
        <select id="replay-method" style="width: 80px;">
          ${['GET','POST','PUT','PATCH','DELETE'].map(m => 
            `<option ${m === req.method ? 'selected' : ''}>${m}</option>`
          ).join('')}
        </select>
        <input type="text" id="replay-url" value="${escHtml(req.url)}" style="flex:1;">
      </div>
    </div>
    <div class="detail-section">
      <h4>Headers (JSON)</h4>
      <textarea id="replay-headers" rows="4">${escHtml(headersStr)}</textarea>
    </div>
    <div class="detail-section">
      <h4>Body (JSON)</h4>
      <textarea id="replay-body" rows="8">${escHtml(bodyStr)}</textarea>
    </div>
    <div style="display: flex; gap: 8px; margin-top: 8px;">
      <button id="btn-send-replay" class="btn-sm btn-primary" style="padding: 8px 20px;">▶ Send Edited Request</button>
      <button id="btn-cancel-replay" class="btn-sm">Cancel</button>
    </div>
    <div class="detail-section" style="margin-top: 12px;">
      <h4>Original Response (reference)</h4>
      <pre style="max-height: 150px;">${req.response ? escHtml(typeof req.response.body === 'object' ? JSON.stringify(req.response.body, null, 2) : String(req.response.body ?? '')) : 'N/A'}</pre>
    </div>`;

  document.getElementById('btn-send-replay')!.addEventListener('click', async () => {
    const url = (document.getElementById('replay-url') as HTMLInputElement).value;
    const method = (document.getElementById('replay-method') as HTMLSelectElement).value;
    let headers: Record<string, string> = {};
    let body: any = null;
    try {
      headers = JSON.parse((document.getElementById('replay-headers') as HTMLTextAreaElement).value);
    } catch { /* keep original */ }
    try {
      const bodyText = (document.getElementById('replay-body') as HTMLTextAreaElement).value;
      body = bodyText ? JSON.parse(bodyText) : null;
    } catch {
      body = (document.getElementById('replay-body') as HTMLTextAreaElement).value;
    }

    await chrome.runtime.sendMessage({
      type: 'EDIT_AND_REPLAY',
      payload: { sourceId: requestId, overrides: { url, method, headers, body } }
    });
  });

  document.getElementById('btn-cancel-replay')!.addEventListener('click', () => {
    replayEditor.innerHTML = '<p class="muted">Select a captured request to edit & replay.</p>';
    // Switch back to requests tab
    document.querySelectorAll('.tab').forEach(t => t.classList.remove('active'));
    document.querySelectorAll('.tab-content').forEach(tc => tc.classList.remove('active'));
    document.querySelector('[data-tab="requests"]')!.classList.add('active');
    document.getElementById('tab-requests')!.classList.add('active');
  });
}

function showReplayForRequest(requestId: string) {
  document.querySelectorAll('.tab').forEach(t => t.classList.remove('active'));
  document.querySelectorAll('.tab-content').forEach(tc => tc.classList.remove('active'));
  document.querySelector('[data-tab="replay"]')!.classList.add('active');
  document.getElementById('tab-replay')!.classList.add('active');
  replayEditor.innerHTML = `<p class="muted">Replay sent for request. Waiting for response...</p>`;
}

function renderReplayResult(result: ReplayResult) {
  const el = document.createElement('div');
  el.className = `replay-result-item ${result.success ? 'success' : 'error'}`;
  const bodyStr = result.response?.body 
    ? (typeof result.response.body === 'object' ? JSON.stringify(result.response.body, null, 2) : String(result.response.body))
    : (result.error ?? 'No response');
  el.innerHTML = `
    <div style="display: flex; justify-content: space-between; margin-bottom: 4px;">
      <span style="font-weight: 600;">${result.success ? '✅' : '❌'} ${result.response?.status ?? 'Error'} ${result.response?.statusText ?? ''}</span>
      <span class="req-time">${result.response?.duration ?? 0}ms</span>
    </div>
    <pre style="font-size: 10px; max-height: 200px; overflow-y: auto;">${escHtml(bodyStr)}</pre>
  `;
  replayResults.prepend(el);
}

// ─── Filters ────────────────────────────────────────────────

function renderFilters() {
  if (filters.length === 0) {
    filterList.innerHTML = '<p class="muted">No filter rules. Click "+ Add Rule" to create one.</p>';
    return;
  }

  filterList.innerHTML = filters.map(rule => `
    <div class="filter-item ${rule.enabled ? '' : 'disabled'}" data-id="${rule.id}">
      <div class="filter-row">
        <input type="checkbox" class="filter-toggle" data-id="${rule.id}" ${rule.enabled ? 'checked' : ''}>
        <input type="text" class="filter-name" data-id="${rule.id}" value="${escHtml(rule.name)}" placeholder="Rule name" style="flex: 2;">
        <button class="btn-sm btn-danger filter-delete" data-id="${rule.id}" style="padding: 2px 6px;">✕</button>
      </div>
      <div class="filter-row" style="margin-top: 6px;">
        <label>Field</label>
        <select class="filter-field" data-id="${rule.id}">
          ${['url','method','body','contentType','header'].map(f => 
            `<option value="${f}" ${rule.field === f ? 'selected' : ''}>${f}</option>`
          ).join('')}
        </select>
        <label>Match</label>
        <select class="filter-match" data-id="${rule.id}">
          ${['contains','exact','startsWith','regex'].map(m => 
            `<option value="${m}" ${rule.matchType === m ? 'selected' : ''}>${m}</option>`
          ).join('')}
        </select>
      </div>
      <div class="filter-row" style="margin-top: 6px;">
        <label>Value</label>
        <input type="text" class="filter-value" data-id="${rule.id}" value="${escHtml(rule.value)}" placeholder="Match value or regex" style="flex: 1;">
      </div>
    </div>
  `).join('');

  // Bind events
  filterList.querySelectorAll('.filter-toggle').forEach(el => {
    el.addEventListener('change', () => {
      const id = (el as HTMLElement).getAttribute('data-id')!;
      const rule = filters.find(r => r.id === id);
      if (rule) rule.enabled = (el as HTMLInputElement).checked;
      saveFilters();
    });
  });

  filterList.querySelectorAll('.filter-name').forEach(el => {
    el.addEventListener('change', () => {
      const id = (el as HTMLElement).getAttribute('data-id')!;
      const rule = filters.find(r => r.id === id);
      if (rule) rule.name = (el as HTMLInputElement).value;
      saveFilters();
    });
  });

  filterList.querySelectorAll('.filter-field').forEach(el => {
    el.addEventListener('change', () => {
      const id = (el as HTMLElement).getAttribute('data-id')!;
      const rule = filters.find(r => r.id === id);
      if (rule) rule.field = (el as HTMLSelectElement).value as any;
      saveFilters();
    });
  });

  filterList.querySelectorAll('.filter-match').forEach(el => {
    el.addEventListener('change', () => {
      const id = (el as HTMLElement).getAttribute('data-id')!;
      const rule = filters.find(r => r.id === id);
      if (rule) rule.matchType = (el as HTMLSelectElement).value as any;
      saveFilters();
    });
  });

  filterList.querySelectorAll('.filter-value').forEach(el => {
    el.addEventListener('change', () => {
      const id = (el as HTMLElement).getAttribute('data-id')!;
      const rule = filters.find(r => r.id === id);
      if (rule) rule.value = (el as HTMLInputElement).value;
      saveFilters();
    });
  });

  filterList.querySelectorAll('.filter-delete').forEach(el => {
    el.addEventListener('click', () => {
      const id = (el as HTMLElement).getAttribute('data-id')!;
      filters = filters.filter(r => r.id !== id);
      saveFilters();
      renderFilters();
    });
  });
}

btnAddRule.addEventListener('click', () => {
  filters.push({
    id: generateId(),
    enabled: true,
    name: 'New Rule',
    field: 'url',
    matchType: 'contains',
    value: '',
  });
  saveFilters();
  renderFilters();
});

btnResetFilters.addEventListener('click', () => {
  if (confirm('Reset filters to defaults?')) {
    filters = [...DEFAULT_FILTER_RULES];
    saveFilters();
    renderFilters();
  }
});

async function saveFilters() {
  await chrome.runtime.sendMessage({ type: 'SAVE_FILTERS', payload: { filters } });
}

// ─── Helpers ────────────────────────────────────────────────

function escHtml(s: string): string {
  const div = document.createElement('div');
  div.textContent = s;
  return div.innerHTML;
}

function truncateUrl(url: string): string {
  try {
    const u = new URL(url);
    const path = u.pathname + u.search;
    return path.length > 60 ? path.slice(0, 57) + '...' : path;
  } catch {
    return url.length > 60 ? url.slice(0, 57) + '...' : url;
  }
}
