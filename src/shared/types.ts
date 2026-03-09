// ─── Core Types ───────────────────────────────────────────────

export interface CapturedRequest {
  id: string;
  timestamp: number;
  url: string;
  method: string;
  headers: Record<string, string>;
  body: any;
  bodyRaw?: string;
  contentType: string;
  origin: string;
  tabId?: number;
  // Filter metadata
  domain: string;
  path: string;
  matched: boolean;       // true if matched by a filter rule
  matchedRule?: string;    // which rule matched
  // Response (if captured)
  response?: CapturedResponse;
  // User tags
  label?: string;
  starred?: boolean;
}

export interface CapturedResponse {
  status: number;
  statusText: string;
  headers: Record<string, string>;
  body: any;
  bodyRaw?: string;
  contentType: string;
  duration: number; // ms
}

// ─── Filter Rules ─────────────────────────────────────────────

export type FilterMatchType = 'contains' | 'regex' | 'exact' | 'startsWith';

export interface FilterRule {
  id: string;
  enabled: boolean;
  name: string;
  /** 'include' = must match to be shown | 'exclude' = hide if matched */
  action: 'include' | 'exclude';
  field: 'url' | 'method' | 'body' | 'header' | 'contentType';
  matchType: FilterMatchType;
  value: string;
  // Optional: only match specific header key
  headerKey?: string;
}

export interface FilterProfile {
  id: string;
  name: string;
  domain: string;            // e.g., "martini.film"
  rules: FilterRule[];
  autoCapture: boolean;      // start capturing immediately when domain matches
  created: number;
  updated: number;
}

// ─── Messages between content <-> background <-> popup ──────

export type MessageType =
  | 'REQUEST_CAPTURED'
  | 'TOGGLE_CAPTURE'
  | 'GET_REQUESTS'
  | 'CLEAR_REQUESTS'
  | 'GET_FILTERS'
  | 'SAVE_FILTERS'
  | 'ADD_EXCLUDE_RULE'
  | 'FILTERS_UPDATED'
  | 'DELETE_REQUEST'
  | 'STAR_REQUEST'
  | 'REPLAY_REQUEST'
  | 'REPLAY_RESULT'
  | 'CAPTURE_STATUS'
  | 'EXPORT_REQUESTS'
  | 'EDIT_AND_REPLAY';

export interface ExtMessage {
  type: MessageType;
  payload?: any;
}

// ─── Replay ──────────────────────────────────────────────────

export interface ReplayRequest {
  /** Original captured request ID */
  sourceId: string;
  /** Edited fields to override */
  overrides: {
    url?: string;
    method?: string;
    headers?: Record<string, string>;
    body?: any;
  };
}

export interface ReplayResult {
  sourceId: string;
  success: boolean;
  response?: CapturedResponse;
  error?: string;
  timestamp: number;
}

// ─── Storage Keys ────────────────────────────────────────────

export const STORAGE_KEYS = {
  REQUESTS: 'clawnano2_requests',
  FILTERS: 'clawnano2_filters',
  CAPTURE_ACTIVE: 'clawnano2_capture_active',
  SETTINGS: 'clawnano2_settings',
} as const;

// ─── Defaults ────────────────────────────────────────────────

export const DEFAULT_FILTER_RULES: FilterRule[] = [
  {
    id: 'rule_post_only',
    enabled: true,
    name: 'POST requests only',
    action: 'include',
    field: 'method',
    matchType: 'exact',
    value: 'POST',
  },
  {
    id: 'rule_json_body',
    enabled: true,
    name: 'JSON content type',
    action: 'include',
    field: 'contentType',
    matchType: 'contains',
    value: 'application/json',
  },
  {
    id: 'rule_skip_analytics',
    enabled: true,
    name: 'Skip analytics/tracking',
    action: 'exclude',
    field: 'url',
    matchType: 'regex',
    value: '(google-analytics|analytics|doubleclick|facebook\\.com/tr|hotjar|segment\\.io|mixpanel|amplitude)',
  },
];

export function generateId(): string {
  return `${Date.now()}_${Math.random().toString(36).slice(2, 9)}`;
}
