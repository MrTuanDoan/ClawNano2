import { FilterRule, CapturedRequest } from './types';

/**
 * Test a single rule's value against a target string.
 */
function testMatch(rule: FilterRule, target: string): boolean {
  switch (rule.matchType) {
    case 'contains':
      return target.toLowerCase().includes(rule.value.toLowerCase());
    case 'exact':
      return target.toLowerCase() === rule.value.toLowerCase();
    case 'startsWith':
      return target.toLowerCase().startsWith(rule.value.toLowerCase());
    case 'regex':
      try { return new RegExp(rule.value, 'i').test(target); }
      catch { return false; }
  }
}

/**
 * Get the target string for a rule field from a request.
 */
function getTarget(rule: FilterRule, req: CapturedRequest): string {
  switch (rule.field) {
    case 'url':         return req.url;
    case 'method':      return req.method;
    case 'body':        return typeof req.body === 'string' ? req.body : JSON.stringify(req.body ?? '');
    case 'contentType': return req.contentType;
    case 'header':
      if (rule.headerKey) {
        return req.headers[rule.headerKey] ?? req.headers[rule.headerKey.toLowerCase()] ?? '';
      }
      return JSON.stringify(req.headers);
  }
}

/**
 * Evaluate a single rule against a request.
 * Returns true if the rule MATCHES (regardless of include/exclude action).
 */
export function matchRule(rule: FilterRule, req: CapturedRequest): boolean {
  if (!rule.enabled) return false;
  return testMatch(rule, getTarget(rule, req));
}

/**
 * Apply all filter rules to determine if a request should be shown.
 *
 * Logic:
 * - EXCLUDE rules run first — if any exclude rule matches → hidden (matched=false)
 * - INCLUDE rules — at least one must match (OR logic) → shown (matched=true)
 * - If there are no include rules → everything not excluded is shown
 */
export function applyFilters(
  rules: FilterRule[],
  req: CapturedRequest
): { matched: boolean; matchedRule?: string } {
  const includeRules = rules.filter(r => r.enabled && r.action === 'include');
  const excludeRules = rules.filter(r => r.enabled && r.action === 'exclude');

  // Step 1: Check exclude rules — any match → hide
  for (const rule of excludeRules) {
    if (matchRule(rule, req)) {
      return { matched: false, matchedRule: `excluded: ${rule.name}` };
    }
  }

  // Step 2: Check include rules — at least one must match
  if (includeRules.length === 0) {
    // No include rules = show everything not excluded
    return { matched: true };
  }

  for (const rule of includeRules) {
    if (matchRule(rule, req)) {
      return { matched: true, matchedRule: rule.name };
    }
  }

  return { matched: false };
}

/**
 * Build an exclude rule from a captured request (for the "Filter Out" button).
 * Automatically picks the most useful field/value to exclude by.
 */
export function buildExcludeRule(req: CapturedRequest): {
  suggestedRule: Partial<import('./types').FilterRule>;
  suggestions: Array<{ label: string; field: import('./types').FilterRule['field']; matchType: import('./types').FilterRule['matchType']; value: string }>;
} {
  let path = req.path || '';
  if (!path) {
    try { path = new URL(req.url).pathname; } catch { path = req.url; }
  }
  const suggestions = [];

  // Suggestion 1: URL path prefix (strip last segment for broader match)
  const pathPrefix = path.replace(/\/[^/]*$/, '') || path;
  if (pathPrefix && pathPrefix !== '/') {
    suggestions.push({
      label: `URL contains "${pathPrefix}"`,
      field: 'url' as const,
      matchType: 'contains' as const,
      value: pathPrefix,
    });
  }

  // Suggestion 2: Exact path
  suggestions.push({
    label: `URL contains "${path}"`,
    field: 'url' as const,
    matchType: 'contains' as const,
    value: path,
  });

  // Suggestion 3: Domain-level exclude
  if (req.domain) {
    suggestions.push({
      label: `All from domain "${req.domain}"`,
      field: 'url' as const,
      matchType: 'contains' as const,
      value: req.domain,
    });
  }

  // Fallback if no suggestions yet
  if (suggestions.length === 0) {
    suggestions.push({
      label: `URL contains "${req.url}"`,
      field: 'url' as const,
      matchType: 'contains' as const,
      value: req.url,
    });
  }

  const best = suggestions[0];
  return {
    suggestedRule: {
      action: 'exclude',
      field: best.field,
      matchType: best.matchType,
      value: best.value,
      name: `Skip ${path || req.url}`,
      enabled: true,
    },
    suggestions,
  };
}

/**
 * Quick check: known analytics/tracking hosts.
 */
const TRACKING_PATTERNS = /google-analytics|analytics\.google|doubleclick|facebook\.com\/tr|hotjar|segment\.(io|com)|mixpanel|amplitude|sentry\.io|bugsnag|datadog|newrelic|clarity\.ms/i;

export function isTrackingRequest(url: string): boolean {
  return TRACKING_PATTERNS.test(url);
}
