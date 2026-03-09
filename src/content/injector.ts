/**
 * Injector script — runs in MAIN world of the page.
 * Overrides fetch() and XMLHttpRequest to capture outgoing requests.
 * Sends captured data to background via window.postMessage → content script relay.
 */

const CHANNEL = 'CLAWNANO2_INTERCEPT';

// ─── Track capture state ─────────────────────────────────────

let capturing = false;

window.addEventListener('message', (event) => {
  if (event.source !== window) return;
  if (event.data?.channel === CHANNEL && event.data?.type === 'SET_CAPTURE') {
    capturing = event.data.active;
  }
});

// ─── Intercept fetch() ──────────────────────────────────────

const originalFetch = window.fetch;

window.fetch = async function (input: RequestInfo | URL, init?: RequestInit): Promise<Response> {
  if (!capturing) {
    return originalFetch.call(this, input, init);
  }

  const startTime = performance.now();
  const url = typeof input === 'string' ? input : input instanceof URL ? input.toString() : (input as Request).url;
  const method = init?.method ?? (input instanceof Request ? input.method : 'GET');

  // Extract headers
  const headers: Record<string, string> = {};
  if (init?.headers) {
    if (init.headers instanceof Headers) {
      init.headers.forEach((v, k) => { headers[k] = v; });
    } else if (Array.isArray(init.headers)) {
      init.headers.forEach(([k, v]) => { headers[k] = v; });
    } else {
      Object.assign(headers, init.headers);
    }
  } else if (input instanceof Request) {
    input.headers.forEach((v, k) => { headers[k] = v; });
  }

  // Extract body
  let body: any = null;
  let bodyRaw: string | undefined;
  if (init?.body) {
    if (typeof init.body === 'string') {
      bodyRaw = init.body;
      try { body = JSON.parse(init.body); } catch { body = init.body; }
    } else if (init.body instanceof FormData) {
      body = '[FormData]';
      bodyRaw = '[FormData]';
    } else if (init.body instanceof ArrayBuffer || init.body instanceof Blob) {
      body = '[Binary]';
      bodyRaw = '[Binary]';
    } else {
      bodyRaw = String(init.body);
      body = bodyRaw;
    }
  }

  const contentType = headers['content-type'] ?? headers['Content-Type'] ?? '';

  // Fire the original request
  const response = await originalFetch.call(this, input, init);
  const duration = performance.now() - startTime;

  // Clone response to read body without consuming
  let responseBody: any = null;
  let responseBodyRaw: string | undefined;
  const respContentType = response.headers.get('content-type') ?? '';
  try {
    const cloned = response.clone();
    if (respContentType.includes('application/json')) {
      responseBody = await cloned.json();
      responseBodyRaw = JSON.stringify(responseBody);
    } else if (respContentType.includes('text/')) {
      responseBody = await cloned.text();
      responseBodyRaw = responseBody;
    } else {
      responseBody = `[${respContentType || 'binary'}]`;
    }
  } catch {
    responseBody = '[unreadable]';
  }

  const respHeaders: Record<string, string> = {};
  response.headers.forEach((v, k) => { respHeaders[k] = v; });

  // Send to content script
  window.postMessage({
    channel: CHANNEL,
    type: 'REQUEST_CAPTURED',
    data: {
      url,
      method: method.toUpperCase(),
      headers,
      body,
      bodyRaw,
      contentType,
      origin: window.location.origin,
      domain: window.location.hostname,
      path: new URL(url, window.location.origin).pathname,
      response: {
        status: response.status,
        statusText: response.statusText,
        headers: respHeaders,
        body: responseBody,
        bodyRaw: responseBodyRaw,
        contentType: respContentType,
        duration: Math.round(duration),
      }
    }
  }, '*');

  return response;
};

// ─── Intercept XMLHttpRequest ───────────────────────────────

const XHROpen = XMLHttpRequest.prototype.open;
const XHRSend = XMLHttpRequest.prototype.send;
const XHRSetHeader = XMLHttpRequest.prototype.setRequestHeader;

XMLHttpRequest.prototype.open = function (method: string, url: string | URL, ...args: any[]) {
  (this as any).__clawnano = {
    method: method.toUpperCase(),
    url: typeof url === 'string' ? url : url.toString(),
    headers: {} as Record<string, string>,
    startTime: 0,
  };
  return XHROpen.apply(this, [method, url, ...args] as any);
};

XMLHttpRequest.prototype.setRequestHeader = function (name: string, value: string) {
  if ((this as any).__clawnano) {
    (this as any).__clawnano.headers[name] = value;
  }
  return XHRSetHeader.call(this, name, value);
};

XMLHttpRequest.prototype.send = function (data?: any) {
  if (!capturing || !(this as any).__clawnano) {
    return XHRSend.call(this, data);
  }

  const meta = (this as any).__clawnano;
  meta.startTime = performance.now();

  this.addEventListener('load', function () {
    const duration = performance.now() - meta.startTime;
    let body: any = null;
    let bodyRaw: string | undefined;
    if (typeof data === 'string') {
      bodyRaw = data;
      try { body = JSON.parse(data); } catch { body = data; }
    } else if (data instanceof FormData) {
      body = '[FormData]';
    } else if (data) {
      body = '[Binary]';
    }

    let responseBody: any = null;
    let responseBodyRaw: string | undefined;
    const respCT = this.getResponseHeader('content-type') ?? '';
    try {
      if (respCT.includes('application/json')) {
        responseBody = JSON.parse(this.responseText);
        responseBodyRaw = this.responseText;
      } else {
        responseBody = this.responseText?.slice(0, 5000) ?? '[empty]';
        responseBodyRaw = responseBody;
      }
    } catch {
      responseBody = '[unreadable]';
    }

    const contentType = meta.headers['content-type'] ?? meta.headers['Content-Type'] ?? '';

    window.postMessage({
      channel: CHANNEL,
      type: 'REQUEST_CAPTURED',
      data: {
        url: meta.url,
        method: meta.method,
        headers: meta.headers,
        body,
        bodyRaw,
        contentType,
        origin: window.location.origin,
        domain: window.location.hostname,
        path: new URL(meta.url, window.location.origin).pathname,
        response: {
          status: this.status,
          statusText: this.statusText,
          headers: {},
          body: responseBody,
          bodyRaw: responseBodyRaw,
          contentType: respCT,
          duration: Math.round(duration),
        }
      }
    }, '*');
  });

  return XHRSend.call(this, data);
};

// ─── Handle Replay Requests from content script ─────────────

window.addEventListener('message', (event) => {
  if (event.source !== window) return;
  if (event.data?.channel !== CHANNEL || event.data?.type !== 'REPLAY_REQUEST') return;

  const { sourceId, url, method, headers, body } = event.data.data;
  const startTime = performance.now();

  originalFetch(url, {
    method,
    headers,
    body: typeof body === 'object' ? JSON.stringify(body) : body,
  })
    .then(async (response) => {
      const duration = performance.now() - startTime;
      const respContentType = response.headers.get('content-type') ?? '';
      let responseBody: any = null;
      let responseBodyRaw: string | undefined;
      try {
        if (respContentType.includes('application/json')) {
          responseBody = await response.json();
          responseBodyRaw = JSON.stringify(responseBody);
        } else {
          responseBody = await response.text();
          responseBodyRaw = responseBody;
        }
      } catch {
        responseBody = '[unreadable]';
      }

      const respHeaders: Record<string, string> = {};
      response.headers.forEach((v, k) => { respHeaders[k] = v; });

      window.postMessage({
        channel: CHANNEL,
        type: 'REPLAY_RESULT',
        data: {
          sourceId,
          success: response.ok,
          response: {
            status: response.status,
            statusText: response.statusText,
            headers: respHeaders,
            body: responseBody,
            bodyRaw: responseBodyRaw,
            contentType: respContentType,
            duration: Math.round(duration),
          },
          timestamp: Date.now(),
        }
      }, '*');
    })
    .catch((err) => {
      window.postMessage({
        channel: CHANNEL,
        type: 'REPLAY_RESULT',
        data: {
          sourceId,
          success: false,
          error: err.message,
          timestamp: Date.now(),
        }
      }, '*');
    });
});

// Signal ready
console.log('[ClawNano2] 🎯 Request interceptor loaded');
