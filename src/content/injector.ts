/**
 * Injector — runs in MAIN world (injected via content script).
 * 
 * KEY DESIGN: ALWAYS intercept fetch/XHR.
 * When capturing=false → buffer requests (last 100).
 * When capturing=true  → send buffered + new requests to background.
 * 
 * This ensures we never miss requests even if user enables REC after page load.
 */

const CHANNEL = 'CLAWNANO2_INTERCEPT';

let capturing = false;
// Ring buffer: keep last 100 requests even before REC is clicked
const PRE_CAPTURE_BUFFER: any[] = [];
const MAX_BUFFER = 100;

function bufferOrSend(data: any) {
  if (capturing) {
    emit('REQUEST_CAPTURED', data);
  } else {
    PRE_CAPTURE_BUFFER.push(data);
    if (PRE_CAPTURE_BUFFER.length > MAX_BUFFER) {
      PRE_CAPTURE_BUFFER.shift(); // drop oldest
    }
  }
}

function emit(type: string, data: any) {
  window.postMessage({ channel: CHANNEL, type, data }, '*');
}

// ─── Listen for capture state from content script ────────────

window.addEventListener('message', (event) => {
  if (event.source !== window) return;
  if (event.data?.channel !== CHANNEL) return;

  if (event.data?.type === 'SET_CAPTURE') {
    const wasCapturing = capturing;
    capturing = event.data.active;

    if (capturing && !wasCapturing) {
      // Flush pre-capture buffer
      console.log(`[ClawNano2] 🎯 REC ON — flushing ${PRE_CAPTURE_BUFFER.length} buffered requests`);
      const toFlush = [...PRE_CAPTURE_BUFFER];
      PRE_CAPTURE_BUFFER.length = 0;
      toFlush.forEach(d => emit('REQUEST_CAPTURED', d));
    }
  }

  if (event.data?.type === 'REPLAY_REQUEST') {
    handleReplay(event.data.data);
  }
});

// ─── Helpers ─────────────────────────────────────────────────

function extractHeaders(headers: any): Record<string, string> {
  const out: Record<string, string> = {};
  if (!headers) return out;
  if (headers instanceof Headers) {
    headers.forEach((v: string, k: string) => { out[k] = v; });
  } else if (Array.isArray(headers)) {
    (headers as [string, string][]).forEach(([k, v]) => { out[k] = v; });
  } else {
    Object.assign(out, headers);
  }
  return out;
}

function parseBody(body: any): { body: any; bodyRaw: string | undefined } {
  if (!body) return { body: null, bodyRaw: undefined };
  if (typeof body === 'string') {
    try { return { body: JSON.parse(body), bodyRaw: body }; }
    catch { return { body, bodyRaw: body }; }
  }
  if (body instanceof FormData) return { body: '[FormData]', bodyRaw: '[FormData]' };
  if (body instanceof ArrayBuffer || body instanceof Blob) return { body: '[Binary]', bodyRaw: '[Binary]' };
  return { body: String(body), bodyRaw: String(body) };
}

async function readResponseBody(response: Response, contentType: string): Promise<{ body: any; bodyRaw: string }> {
  try {
    const cloned = response.clone();
    if (contentType.includes('application/json')) {
      const text = await cloned.text();
      try { return { body: JSON.parse(text), bodyRaw: text }; }
      catch { return { body: text, bodyRaw: text }; }
    } else if (contentType.includes('text/')) {
      const text = await cloned.text();
      return { body: text.slice(0, 2000), bodyRaw: text.slice(0, 2000) };
    }
  } catch { /* ignore */ }
  return { body: `[${contentType || 'binary'}]`, bodyRaw: `[${contentType}]` };
}

function buildCaptured(data: {
  url: string; method: string; headers: Record<string, string>;
  body: any; bodyRaw?: string; contentType: string;
  response?: any;
}) {
  let origin = window.location.origin;
  let domain = window.location.hostname;
  let path = '';
  try {
    // Handle both absolute and relative URLs
    const u = new URL(data.url, window.location.href);
    origin = u.origin;
    domain = u.hostname;
    path = u.pathname;
  } catch {
    path = data.url; // fallback: treat raw url as path
  }

  return {
    url: data.url,
    method: data.method,
    headers: data.headers,
    body: data.body,
    bodyRaw: data.bodyRaw,
    contentType: data.contentType,
    origin,
    domain,
    path,
    response: data.response,
  };
}

// ─── Intercept fetch() ──────────────────────────────────────

const _fetch = window.fetch.bind(window);

window.fetch = async function (input: RequestInfo | URL, init?: RequestInit): Promise<Response> {
  const start = performance.now();

  let url = '';
  try {
    url = typeof input === 'string' ? input
      : input instanceof URL ? input.toString()
      : (input as Request).url;
  } catch { url = String(input); }

  const method = (init?.method ?? (input instanceof Request ? input.method : 'GET')).toUpperCase();
  const headers = extractHeaders(init?.headers ?? (input instanceof Request ? (input as Request).headers : undefined));
  const contentType = headers['content-type'] ?? headers['Content-Type'] ?? '';

  // ⚠️ Read body BEFORE firing the request — streams can only be read once.
  // If body is a ReadableStream or Request body, clone it first.
  let body: any = null;
  let bodyRaw: string | undefined;
  try {
    const rawBody = init?.body ?? (input instanceof Request ? (input as Request).body : undefined);
    if (rawBody instanceof ReadableStream) {
      // Clone via Response wrapper trick
      const cloned = new Response(rawBody);
      const text = await cloned.text();
      bodyRaw = text;
      try { body = JSON.parse(text); } catch { body = text; }
      // Re-attach to init so _fetch still gets the body
      if (init) {
        (init as any).body = body !== null ? (typeof body === 'object' ? JSON.stringify(body) : String(body)) : undefined;
      }
    } else {
      ({ body, bodyRaw } = parseBody(rawBody));
    }
  } catch {
    ({ body, bodyRaw } = parseBody(init?.body));
  }

  // Fire original request
  const response = await _fetch(input, init);
  const duration = Math.round(performance.now() - start);

  // Read response
  const respCT = response.headers.get('content-type') ?? '';
  const respHeaders: Record<string, string> = {};
  response.headers.forEach((v: string, k: string) => { respHeaders[k] = v; });
  const { body: respBody, bodyRaw: respBodyRaw } = await readResponseBody(response, respCT);

  const captured = buildCaptured({
    url, method, headers, body, bodyRaw, contentType,
    response: {
      status: response.status,
      statusText: response.statusText,
      headers: respHeaders,
      body: respBody,
      bodyRaw: respBodyRaw,
      contentType: respCT,
      duration,
    }
  });

  bufferOrSend(captured);
  return response;
};

// ─── Intercept XMLHttpRequest ───────────────────────────────

const _xhrOpen = XMLHttpRequest.prototype.open;
const _xhrSend = XMLHttpRequest.prototype.send;
const _xhrSetHeader = XMLHttpRequest.prototype.setRequestHeader;

XMLHttpRequest.prototype.open = function (method: string, url: string | URL, ...args: any[]) {
  (this as any).__cn2 = {
    method: method.toUpperCase(),
    url: typeof url === 'string' ? url : url.toString(),
    headers: {} as Record<string, string>,
    start: 0,
  };
  return _xhrOpen.apply(this, [method, url, ...args] as any);
};

XMLHttpRequest.prototype.setRequestHeader = function (name: string, value: string) {
  if ((this as any).__cn2) (this as any).__cn2.headers[name] = value;
  return _xhrSetHeader.call(this, name, value);
};

XMLHttpRequest.prototype.send = function (data?: any) {
  const meta = (this as any).__cn2;
  if (!meta) return _xhrSend.call(this, data);

  meta.start = performance.now();

  this.addEventListener('loadend', () => {
    const duration = Math.round(performance.now() - meta.start);
    const { body, bodyRaw } = parseBody(data);
    const contentType = meta.headers['content-type'] ?? meta.headers['Content-Type'] ?? '';
    const respCT = this.getResponseHeader('content-type') ?? '';

    let respBody: any = '[unreadable]';
    let respBodyRaw: string | undefined;
    try {
      if (respCT.includes('application/json')) {
        respBody = JSON.parse(this.responseText);
        respBodyRaw = this.responseText;
      } else {
        respBody = (this.responseText ?? '').slice(0, 2000);
        respBodyRaw = respBody;
      }
    } catch { /* ignore */ }

    const captured = buildCaptured({
      url: meta.url, method: meta.method, headers: meta.headers,
      body, bodyRaw, contentType,
      response: {
        status: this.status,
        statusText: this.statusText,
        headers: {},
        body: respBody,
        bodyRaw: respBodyRaw,
        contentType: respCT,
        duration,
      }
    });

    bufferOrSend(captured);
  });

  return _xhrSend.call(this, data);
};

// ─── Replay handler ──────────────────────────────────────────

async function handleReplay(payload: {
  sourceId: string; url: string; method: string;
  headers: Record<string, string>; body: any;
}) {
  const start = performance.now();
  try {
    const resp = await _fetch(payload.url, {
      method: payload.method,
      headers: payload.headers,
      body: payload.method !== 'GET' && payload.method !== 'HEAD'
        ? (typeof payload.body === 'object' ? JSON.stringify(payload.body) : payload.body)
        : undefined,
    });
    const duration = Math.round(performance.now() - start);
    const respCT = resp.headers.get('content-type') ?? '';
    const { body: respBody } = await readResponseBody(resp, respCT);
    const respHeaders: Record<string, string> = {};
    resp.headers.forEach((v: string, k: string) => { respHeaders[k] = v; });

    emit('REPLAY_RESULT', {
      sourceId: payload.sourceId,
      success: resp.ok,
      response: {
        status: resp.status, statusText: resp.statusText,
        headers: respHeaders, body: respBody,
        contentType: respCT, duration,
      },
      timestamp: Date.now(),
    });
  } catch (err: any) {
    emit('REPLAY_RESULT', {
      sourceId: payload.sourceId,
      success: false,
      error: err.message,
      timestamp: Date.now(),
    });
  }
}

console.log('[ClawNano2] 🎯 Interceptor active (buffering until REC)');
