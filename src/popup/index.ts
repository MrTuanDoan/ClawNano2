/**
 * Popup/Sidepanel script — UI for captured requests, filters, and replay.
 */

import {
  CapturedRequest,
  FilterRule,
  ExtMessage,
  ReplayResult,
  DEFAULT_FILTER_RULES,
  generateId,
} from '../shared/types';
import { buildExcludeRule } from '../shared/filter-engine';

// ─── Detect sidepanel context ─────────────────────────────────
if (window.location.pathname.includes('sidepanel')) {
  document.body.classList.add('sidepanel');
}

// ─── DOM References ───────────────────────────────────────────
const btnCapture       = document.getElementById('btn-capture')!;
const captureLabel     = document.getElementById('capture-label')!;
const reqCount         = document.getElementById('req-count')!;
const filterView       = document.getElementById('filter-view') as HTMLSelectElement;
const btnClear         = document.getElementById('btn-clear')!;
const btnExport        = document.getElementById('btn-export');
const requestList      = document.getElementById('request-list')!;
const filterListEl     = document.getElementById('filter-list')!;
const btnAddRule       = document.getElementById('btn-add-rule')!;
const btnResetFilters  = document.getElementById('btn-reset-filters')!;
const replayEditor     = document.getElementById('replay-editor')!;
const replayResults    = document.getElementById('replay-results')!;

let requests: CapturedRequest[] = [];
let filters: FilterRule[] = [];
let captureActive = false;
let selectedRequestId: string | null = null;

// ─── Modal overlay (shared) ───────────────────────────────────
let modalEl: HTMLDivElement | null = null;

function showModal(html: string): HTMLDivElement {
  if (modalEl) modalEl.remove();
  modalEl = document.createElement('div');
  modalEl.className = 'modal-overlay';
  modalEl.innerHTML = `<div class="modal-box">${html}</div>`;
  document.body.appendChild(modalEl);
  // Click outside to close
  modalEl.addEventListener('click', (e) => {
    if (e.target === modalEl) closeModal();
  });
  return modalEl;
}

function closeModal() {
  modalEl?.remove();
  modalEl = null;
}

// ─── Tabs ─────────────────────────────────────────────────────
document.querySelectorAll('.tab').forEach(tab => {
  tab.addEventListener('click', () => {
    document.querySelectorAll('.tab').forEach(t => t.classList.remove('active'));
    document.querySelectorAll('.tab-content').forEach(tc => tc.classList.remove('active'));
    tab.classList.add('active');
    document.getElementById(`tab-${tab.getAttribute('data-tab')}`)!.classList.add('active');
  });
});

// ─── Initialize ───────────────────────────────────────────────
async function init() {
  try {
    const resp = await chrome.runtime.sendMessage({ type: 'GET_REQUESTS', payload: { filter: filterView.value } });
    requests = resp?.requests || [];
    captureActive = resp?.captureActive || false;
  } catch {
    requests = [];
    captureActive = false;
  }
  updateCaptureButton();
  renderRequests();

  try {
    const fResp = await chrome.runtime.sendMessage({ type: 'GET_FILTERS' });
    filters = fResp?.filters || DEFAULT_FILTER_RULES;
  } catch {
    filters = DEFAULT_FILTER_RULES.map(r => ({ ...r }));
  }
  renderFilters();
}
init();

// ─── Capture toggle ───────────────────────────────────────────
btnCapture.addEventListener('click', async () => {
  const resp = await chrome.runtime.sendMessage({
    type: 'TOGGLE_CAPTURE',
    payload: { active: !captureActive },
  });
  captureActive = resp.active;
  updateCaptureButton();
});

function updateCaptureButton() {
  btnCapture.classList.toggle('active', captureActive);
  captureLabel.textContent = captureActive ? 'REC' : 'OFF';
}

// ─── Background messages ──────────────────────────────────────
chrome.runtime.onMessage.addListener((msg: ExtMessage) => {
  if (msg.type === 'REQUEST_CAPTURED') {
    requests.push(msg.payload as CapturedRequest);
    renderRequests();
  }
  if (msg.type === 'REPLAY_RESULT') {
    renderReplayResult(msg.payload as ReplayResult);
  }
  if (msg.type === 'FILTERS_UPDATED') {
    filters = msg.payload.filters;
    // Re-fetch requests (background already re-evaluated them)
    chrome.runtime.sendMessage({ type: 'GET_REQUESTS', payload: { filter: filterView.value } }, (resp) => {
      if (chrome.runtime.lastError) return;
      requests = resp?.requests || [];
      renderRequests();
      renderFilters();
    });
  }
});

// ─── Filter view change ───────────────────────────────────────
filterView.addEventListener('change', async () => {
  const resp = await chrome.runtime.sendMessage({ type: 'GET_REQUESTS', payload: { filter: filterView.value } });
  requests = resp.requests || [];
  renderRequests();
});

// ─── Clear ────────────────────────────────────────────────────
btnClear.addEventListener('click', async () => {
  if (confirm('Clear all captured requests?')) {
    await chrome.runtime.sendMessage({ type: 'CLEAR_REQUESTS' });
    requests = [];
    renderRequests();
  }
});

// ─── Export ───────────────────────────────────────────────────
btnExport?.addEventListener('click', async () => {
  const resp = await chrome.runtime.sendMessage({ type: 'EXPORT_REQUESTS' });
  const data = resp?.requests || [];
  if (data.length === 0) {
    showToast('No matched/starred requests to export');
    return;
  }
  const json = JSON.stringify(data, null, 2);
  const blob = new Blob([json], { type: 'application/json' });
  const url = URL.createObjectURL(blob);
  const a = document.createElement('a');
  a.href = url;
  a.download = `clawnano2-export-${new Date().toISOString().slice(0, 10)}.json`;
  a.click();
  URL.revokeObjectURL(url);
  showToast(`📤 Exported ${data.length} requests`);
});

// ─── Render Requests ──────────────────────────────────────────
function renderRequests() {
  const view = filterView.value;
  let filtered = requests;
  if (view === 'matched')   filtered = requests.filter(r => r.matched);
  if (view === 'unmatched') filtered = requests.filter(r => !r.matched);

  reqCount.textContent = String(filtered.length);

  if (filtered.length === 0) {
    requestList.innerHTML = `
      <div class="empty-state">
        <p>No requests captured yet.</p>
        <p class="muted">Click <strong>● REC</strong> to start — buffered requests from current page flush instantly.</p>
      </div>`;
    return;
  }

  const sorted = [...filtered].reverse(); // newest first

  requestList.innerHTML = sorted.map(req => {
    const statusClass = req.response && req.response.status >= 400 ? 'error' : '';
    const borderClass = req.starred ? 'starred' : (req.matched ? 'matched' : '');
    const expandedClass = selectedRequestId === req.id ? 'expanded' : '';

    return `
      <div class="request-item ${borderClass} ${expandedClass}" data-id="${req.id}">
        <div class="req-header">
          <span class="req-method ${req.method.toLowerCase()}">${req.method}</span>
          <span class="req-url" title="${escHtml(req.url)}">${truncateUrl(req.url)}</span>
          ${req.response ? `<span class="req-status ${statusClass}">${req.response.status}</span>` : ''}
          ${req.response ? `<span class="req-time">${req.response.duration}ms</span>` : ''}
        </div>
        <div class="req-meta">
          <span>${req.domain}</span>
          <span class="req-path">${req.path}</span>
          ${req.matchedRule ? `<span class="req-rule">${escHtml(req.matchedRule)}</span>` : ''}
          <span>${new Date(req.timestamp).toLocaleTimeString()}</span>
        </div>
        <div class="req-actions">
          <button class="btn-filter-out" data-id="${req.id}" title="Add exclude rule for this request">🚫 Filter Out</button>
          <button class="btn-star" data-id="${req.id}" title="Star">${req.starred ? '★' : '☆'}</button>
          <button class="btn-replay" data-id="${req.id}" title="Replay as-is">▶ Replay</button>
          <button class="btn-edit-replay" data-id="${req.id}" title="Edit then replay">✏️ Edit</button>
          <button class="btn-delete" data-id="${req.id}" title="Delete">🗑️</button>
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
            <pre>${escHtml(typeof req.response.body === 'object'
              ? JSON.stringify(req.response.body, null, 2)
              : String(req.response.body ?? ''))}</pre>
          </div>` : ''}
        </div>
      </div>`;
  }).join('');

  // ── Bind events ──
  requestList.querySelectorAll('.request-item').forEach(el => {
    el.addEventListener('click', (e) => {
      if ((e.target as HTMLElement).closest('button')) return;
      const id = el.getAttribute('data-id')!;
      selectedRequestId = selectedRequestId === id ? null : id;
      renderRequests();
    });
  });

  requestList.querySelectorAll('.btn-filter-out').forEach(btn => {
    btn.addEventListener('click', (e) => {
      e.stopPropagation();
      const id = (btn as HTMLElement).getAttribute('data-id')!;
      const req = requests.find(r => r.id === id);
      if (req) showFilterOutModal(req);
    });
  });

  requestList.querySelectorAll('.btn-star').forEach(btn => {
    btn.addEventListener('click', async (e) => {
      e.stopPropagation();
      const id = (btn as HTMLElement).getAttribute('data-id')!;
      await chrome.runtime.sendMessage({ type: 'STAR_REQUEST', payload: { id } });
      const req = requests.find(r => r.id === id);
      if (req) req.starred = !req.starred;
      renderRequests();
    });
  });

  requestList.querySelectorAll('.btn-delete').forEach(btn => {
    btn.addEventListener('click', async (e) => {
      e.stopPropagation();
      const id = (btn as HTMLElement).getAttribute('data-id')!;
      await chrome.runtime.sendMessage({ type: 'DELETE_REQUEST', payload: { id } });
      requests = requests.filter(r => r.id !== id);
      renderRequests();
    });
  });

  requestList.querySelectorAll('.btn-replay').forEach(btn => {
    btn.addEventListener('click', async (e) => {
      e.stopPropagation();
      const id = (btn as HTMLElement).getAttribute('data-id')!;
      await chrome.runtime.sendMessage({ type: 'REPLAY_REQUEST', payload: { sourceId: id, overrides: {} } });
      showReplayForRequest(id);
    });
  });

  requestList.querySelectorAll('.btn-edit-replay').forEach(btn => {
    btn.addEventListener('click', (e) => {
      e.stopPropagation();
      showReplayEditor((btn as HTMLElement).getAttribute('data-id')!);
    });
  });
}

// ─── Filter Out Modal ─────────────────────────────────────────
function showFilterOutModal(req: CapturedRequest) {
  const { suggestedRule, suggestions } = buildExcludeRule(req);
  const path = req.path || new URL(req.url).pathname;

  const modal = showModal(`
    <div class="modal-header">
      <h3>🚫 Add Exclude Rule</h3>
      <button class="modal-close" id="modal-close">✕</button>
    </div>
    <p class="modal-desc">This will <strong>hide</strong> requests matching the rule below. Choose a pattern:</p>

    <div class="suggestion-list" id="suggestion-list">
      ${suggestions.map((s, i) => `
        <label class="suggestion-item ${i === 0 ? 'selected' : ''}" data-index="${i}">
          <input type="radio" name="suggestion" value="${i}" ${i === 0 ? 'checked' : ''}>
          <span class="suggestion-label">${escHtml(s.label)}</span>
          <span class="suggestion-tag">${s.matchType}</span>
        </label>
      `).join('')}
    </div>

    <div class="modal-field-group">
      <label class="modal-label">Rule Name</label>
      <input id="rule-name" type="text" class="modal-input" value="${escHtml(suggestedRule.name ?? `Skip ${path}`)}">
    </div>
    <div class="modal-field-group">
      <label class="modal-label">Field</label>
      <select id="rule-field" class="modal-select">
        ${['url','method','body','contentType','header'].map(f =>
          `<option value="${f}" ${suggestedRule.field === f ? 'selected' : ''}>${f}</option>`
        ).join('')}
      </select>
      <select id="rule-match" class="modal-select">
        ${['contains','startsWith','exact','regex'].map(m =>
          `<option value="${m}" ${suggestedRule.matchType === m ? 'selected' : ''}>${m}</option>`
        ).join('')}
      </select>
    </div>
    <div class="modal-field-group">
      <label class="modal-label">Value</label>
      <input id="rule-value" type="text" class="modal-input mono" value="${escHtml(suggestedRule.value ?? '')}">
    </div>

    <div class="modal-preview" id="modal-preview">
      Will exclude: <code>${escHtml(suggestedRule.value ?? '')}</code>
    </div>

    <div class="modal-actions">
      <button id="modal-confirm" class="btn-sm btn-danger" style="padding:8px 20px;">🚫 Add Exclude Rule</button>
      <button id="modal-cancel" class="btn-sm">Cancel</button>
    </div>
  `);

  // Suggestion click → update fields
  modal.querySelectorAll('.suggestion-item').forEach(item => {
    item.addEventListener('click', () => {
      modal.querySelectorAll('.suggestion-item').forEach(s => s.classList.remove('selected'));
      item.classList.add('selected');
      const idx = parseInt(item.getAttribute('data-index')!);
      const s = suggestions[idx];
      (modal.querySelector('#rule-field') as HTMLSelectElement).value = s.field;
      (modal.querySelector('#rule-match') as HTMLSelectElement).value = s.matchType;
      (modal.querySelector('#rule-value') as HTMLInputElement).value = s.value;
      updatePreview();
    });
  });

  const updatePreview = () => {
    const val = (modal.querySelector('#rule-value') as HTMLInputElement).value;
    const field = (modal.querySelector('#rule-field') as HTMLSelectElement).value;
    const match = (modal.querySelector('#rule-match') as HTMLSelectElement).value;
    (modal.querySelector('#modal-preview')!).innerHTML =
      `Will exclude requests where <strong>${field}</strong> <em>${match}</em> <code>${escHtml(val)}</code>`;
  };

  modal.querySelector('#rule-value')!.addEventListener('input', updatePreview);
  modal.querySelector('#rule-field')!.addEventListener('change', updatePreview);
  modal.querySelector('#rule-match')!.addEventListener('change', updatePreview);

  modal.querySelector('#modal-close')!.addEventListener('click', closeModal);
  modal.querySelector('#modal-cancel')!.addEventListener('click', closeModal);

  modal.querySelector('#modal-confirm')!.addEventListener('click', async () => {
    const name    = (modal.querySelector('#rule-name')  as HTMLInputElement).value  || `Skip ${path}`;
    const field   = (modal.querySelector('#rule-field') as HTMLSelectElement).value as FilterRule['field'];
    const matchType = (modal.querySelector('#rule-match') as HTMLSelectElement).value as FilterRule['matchType'];
    const value   = (modal.querySelector('#rule-value') as HTMLInputElement).value;

    if (!value.trim()) {
      alert('Value cannot be empty.');
      return;
    }

    const newRule: FilterRule = {
      id: generateId(),
      enabled: true,
      name,
      action: 'exclude',
      field,
      matchType,
      value,
    };

    const resp = await chrome.runtime.sendMessage({
      type: 'ADD_EXCLUDE_RULE',
      payload: { rule: newRule },
    });

    filters = resp.filters;
    closeModal();

    // Refresh request list (re-evaluated by background)
    const rResp = await chrome.runtime.sendMessage({ type: 'GET_REQUESTS', payload: { filter: filterView.value } });
    requests = rResp.requests || [];
    renderRequests();
    renderFilters();

    // Toast feedback
    showToast(`🚫 Rule added: "${name}"`);
  });
}

// ─── Toast ────────────────────────────────────────────────────
function showToast(msg: string) {
  const el = document.createElement('div');
  el.className = 'toast';
  el.textContent = msg;
  document.body.appendChild(el);
  setTimeout(() => el.classList.add('show'), 10);
  setTimeout(() => { el.classList.remove('show'); setTimeout(() => el.remove(), 300); }, 2500);
}

// ─── Replay Editor ────────────────────────────────────────────
function showReplayEditor(requestId: string) {
  const req = requests.find(r => r.id === requestId);
  if (!req) return;

  document.querySelectorAll('.tab').forEach(t => t.classList.remove('active'));
  document.querySelectorAll('.tab-content').forEach(tc => tc.classList.remove('active'));
  document.querySelector('[data-tab="replay"]')!.classList.add('active');
  document.getElementById('tab-replay')!.classList.add('active');

  // Prefer bodyRaw (original string) over parsed body object
  let bodyStr = '';
  if (req.bodyRaw) {
    bodyStr = req.bodyRaw;
  } else if (req.body !== null && req.body !== undefined) {
    bodyStr = typeof req.body === 'object' ? JSON.stringify(req.body, null, 2) : String(req.body);
  }

  const headersStr = JSON.stringify(req.headers, null, 2);
  const bodyEmpty = !bodyStr || bodyStr === 'null';
  const bodyWarn = bodyEmpty
    ? `<div class="replay-warn">⚠️ Request body was not captured (may have been a stream). Paste the correct body below.</div>`
    : '';

  replayEditor.innerHTML = `
    <h3 style="font-size:13px;margin-bottom:8px;">✏️ Edit &amp; Replay</h3>
    <div class="detail-section">
      <h4>Method &amp; URL</h4>
      <div style="display:flex;gap:8px;margin-bottom:8px;">
        <select id="replay-method" style="width:80px;">
          ${['GET','POST','PUT','PATCH','DELETE'].map(m =>
            `<option ${m === req.method ? 'selected' : ''}>${m}</option>`
          ).join('')}
        </select>
        <input type="text" id="replay-url" value="${escHtml(req.url)}" style="flex:1;">
      </div>
    </div>
    <div class="detail-section">
      <h4>Request Headers (JSON)</h4>
      <textarea id="replay-headers" rows="3">${escHtml(headersStr)}</textarea>
    </div>
    <div class="detail-section">
      <h4>Request Body (JSON) ${bodyEmpty ? '⚠️' : '✅'}</h4>
      ${bodyWarn}
      <textarea id="replay-body" rows="10" placeholder='{"jobs": [{"prompt": "your prompt", "duration": 5, "projectId": "..."}]}'>${escHtml(bodyStr)}</textarea>
    </div>
    <div style="display:flex;gap:8px;margin-top:8px;align-items:center;">
      <button id="btn-send-replay" class="btn-sm btn-primary" style="padding:8px 20px;">▶ Send Replay</button>
      <button id="btn-cancel-replay" class="btn-sm">Cancel</button>
      <span id="replay-status" class="muted" style="font-size:11px;"></span>
    </div>
    <div class="detail-section" style="margin-top:12px;">
      <h4>📥 Response (after replay)</h4>
      <pre id="replay-response-box" style="max-height:200px;min-height:40px;" class="muted">Waiting...</pre>
    </div>
    <div class="detail-section" style="margin-top:8px;">
      <h4>🔍 Original Request Body (captured)</h4>
      <pre style="max-height:120px;opacity:0.5;">${escHtml(bodyStr || '[empty — not captured]')}</pre>
    </div>
    <div class="detail-section" style="margin-top:4px;">
      <h4>📬 Original Response (reference)</h4>
      <pre style="max-height:150px;">${req.response
        ? escHtml(typeof req.response.body === 'object'
            ? JSON.stringify(req.response.body, null, 2)
            : String(req.response.body ?? ''))
        : 'N/A'}</pre>
    </div>`;

  const statusEl = document.getElementById('replay-status')!;
  const responseBox = document.getElementById('replay-response-box')!;

  document.getElementById('btn-send-replay')!.addEventListener('click', async () => {
    const url    = (document.getElementById('replay-url') as HTMLInputElement).value;
    const method = (document.getElementById('replay-method') as HTMLSelectElement).value;
    let headers: Record<string,string> = {};
    let body: any = null;

    try {
      headers = JSON.parse((document.getElementById('replay-headers') as HTMLTextAreaElement).value);
    } catch {
      statusEl.textContent = '⚠️ Headers JSON invalid — check format';
      return;
    }

    const bodyText = (document.getElementById('replay-body') as HTMLTextAreaElement).value.trim();
    if (bodyText) {
      try {
        body = JSON.parse(bodyText);
      } catch {
        // Not JSON — send as raw string
        body = bodyText;
      }
    }

    statusEl.textContent = '⏳ Sending...';
    responseBox.textContent = 'Waiting...';
    responseBox.className = 'muted';

    await chrome.runtime.sendMessage({
      type: 'EDIT_AND_REPLAY',
      payload: { sourceId: requestId, overrides: { url, method, headers, body } },
    });
  });

  // Listen for replay result inline
  const replayListener = (msg: ExtMessage) => {
    if (msg.type === 'REPLAY_RESULT' && msg.payload?.sourceId === requestId) {
      const result = msg.payload as ReplayResult;
      statusEl.textContent = result.success ? `✅ ${result.response?.status} ${result.response?.statusText}` : `❌ Error`;
      const bodyOut = result.response?.body
        ? (typeof result.response.body === 'object' ? JSON.stringify(result.response.body, null, 2) : String(result.response.body))
        : (result.error ?? 'No response');
      responseBox.textContent = bodyOut;
      responseBox.className = result.success ? '' : 'replay-error-text';
      // Also push to results log
      renderReplayResult(result);
      chrome.runtime.onMessage.removeListener(replayListener);
    }
  };
  chrome.runtime.onMessage.addListener(replayListener);

  document.getElementById('btn-cancel-replay')!.addEventListener('click', () => {
    chrome.runtime.onMessage.removeListener(replayListener);
    replayEditor.innerHTML = '<p class="muted">Select a captured request to edit &amp; replay.</p>';
    document.querySelectorAll('.tab').forEach(t => t.classList.remove('active'));
    document.querySelectorAll('.tab-content').forEach(tc => tc.classList.remove('active'));
    document.querySelector('[data-tab="requests"]')!.classList.add('active');
    document.getElementById('tab-requests')!.classList.add('active');
  });
}

function showReplayForRequest(_id: string) {
  document.querySelectorAll('.tab').forEach(t => t.classList.remove('active'));
  document.querySelectorAll('.tab-content').forEach(tc => tc.classList.remove('active'));
  document.querySelector('[data-tab="replay"]')!.classList.add('active');
  document.getElementById('tab-replay')!.classList.add('active');
  replayEditor.innerHTML = `<p class="muted">Replay sent. Waiting for response...</p>`;
}

function renderReplayResult(result: ReplayResult) {
  const el = document.createElement('div');
  el.className = `replay-result-item ${result.success ? 'success' : 'error'}`;
  const bodyStr = result.response?.body
    ? (typeof result.response.body === 'object' ? JSON.stringify(result.response.body, null, 2) : String(result.response.body))
    : (result.error ?? 'No response');
  el.innerHTML = `
    <div style="display:flex;justify-content:space-between;margin-bottom:4px;">
      <span style="font-weight:600;">${result.success ? '✅' : '❌'} ${result.response?.status ?? 'Error'} ${result.response?.statusText ?? ''}</span>
      <span class="req-time">${result.response?.duration ?? 0}ms</span>
    </div>
    <pre style="font-size:10px;max-height:200px;overflow-y:auto;">${escHtml(bodyStr)}</pre>`;
  replayResults.prepend(el);
}

// ─── Filters Tab ──────────────────────────────────────────────
function renderFilters() {
  if (filters.length === 0) {
    filterListEl.innerHTML = '<p class="muted">No filter rules. Click "+ Add Rule" to create one.</p>';
    return;
  }

  filterListEl.innerHTML = filters.map(rule => `
    <div class="filter-item ${rule.enabled ? '' : 'disabled'} filter-action-${rule.action}" data-id="${rule.id}">
      <div class="filter-row">
        <input type="checkbox" class="filter-toggle" data-id="${rule.id}" ${rule.enabled ? 'checked' : ''}>
        <span class="filter-action-badge ${rule.action}">${rule.action === 'include' ? '✅ include' : '🚫 exclude'}</span>
        <input type="text" class="filter-name" data-id="${rule.id}" value="${escHtml(rule.name)}" placeholder="Rule name" style="flex:2;">
        <button class="btn-sm btn-danger filter-delete" data-id="${rule.id}" style="padding:2px 6px;">✕</button>
      </div>
      <div class="filter-row" style="margin-top:6px;">
        <label>Action</label>
        <select class="filter-action-sel" data-id="${rule.id}">
          <option value="include" ${rule.action === 'include' ? 'selected' : ''}>include (show if match)</option>
          <option value="exclude" ${rule.action === 'exclude' ? 'selected' : ''}>exclude (hide if match)</option>
        </select>
      </div>
      <div class="filter-row" style="margin-top:6px;">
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
      <div class="filter-row" style="margin-top:6px;">
        <label>Value</label>
        <input type="text" class="filter-value" data-id="${rule.id}" value="${escHtml(rule.value)}" placeholder="Match value or regex" style="flex:1;">
      </div>
    </div>
  `).join('');

  // ── Bind filter events ──
  const bind = (sel: string, prop: keyof FilterRule, getValue: (el: Element) => any) => {
    filterListEl.querySelectorAll(sel).forEach(el => {
      el.addEventListener('change', () => {
        const id = (el as HTMLElement).getAttribute('data-id')!;
        const rule = filters.find(r => r.id === id);
        if (rule) (rule as any)[prop] = getValue(el);
        saveFilters();
        if (prop === 'action') renderFilters(); // re-render to update badge
      });
    });
  };

  bind('.filter-toggle',    'enabled',   el => (el as HTMLInputElement).checked);
  bind('.filter-name',      'name',      el => (el as HTMLInputElement).value);
  bind('.filter-field',     'field',     el => (el as HTMLSelectElement).value);
  bind('.filter-match',     'matchType', el => (el as HTMLSelectElement).value);
  bind('.filter-value',     'value',     el => (el as HTMLInputElement).value);
  bind('.filter-action-sel','action',    el => (el as HTMLSelectElement).value);

  filterListEl.querySelectorAll('.filter-delete').forEach(el => {
    el.addEventListener('click', () => {
      filters = filters.filter(r => r.id !== (el as HTMLElement).getAttribute('data-id')!);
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
    action: 'include',
    field: 'url',
    matchType: 'contains',
    value: '',
  });
  saveFilters();
  renderFilters();
});

btnResetFilters.addEventListener('click', () => {
  if (confirm('Reset filters to defaults?')) {
    filters = DEFAULT_FILTER_RULES.map(r => ({ ...r }));
    saveFilters();
    renderFilters();
  }
});

async function saveFilters() {
  await chrome.runtime.sendMessage({ type: 'SAVE_FILTERS', payload: { filters } });
}

// ─── Helpers ──────────────────────────────────────────────────
function escHtml(s: string): string {
  const d = document.createElement('div');
  d.textContent = s;
  return d.innerHTML;
}

function truncateUrl(url: string): string {
  try {
    const u = new URL(url);
    const p = u.pathname + u.search;
    return p.length > 55 ? p.slice(0, 52) + '...' : p;
  } catch {
    return url.length > 55 ? url.slice(0, 52) + '...' : url;
  }
}
