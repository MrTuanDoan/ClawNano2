import { FilterRule, FilterProfile, CapturedRequest } from './types';

/**
 * Evaluate a single filter rule against a captured request.
 * Returns true if the request MATCHES the rule.
 */
export function matchRule(rule: FilterRule, req: CapturedRequest): boolean {
  if (!rule.enabled) return false;

  let target = '';
  switch (rule.field) {
    case 'url':
      target = req.url;
      break;
    case 'method':
      target = req.method;
      break;
    case 'body':
      target = typeof req.body === 'string' ? req.body : JSON.stringify(req.body ?? '');
      break;
    case 'contentType':
      target = req.contentType;
      break;
    case 'header':
      if (rule.headerKey) {
        target = req.headers[rule.headerKey] ?? req.headers[rule.headerKey.toLowerCase()] ?? '';
      } else {
        target = JSON.stringify(req.headers);
      }
      break;
  }

  switch (rule.matchType) {
    case 'contains':
      return target.toLowerCase().includes(rule.value.toLowerCase());
    case 'exact':
      return target.toLowerCase() === rule.value.toLowerCase();
    case 'startsWith':
      return target.toLowerCase().startsWith(rule.value.toLowerCase());
    case 'regex':
      try {
        return new RegExp(rule.value, 'i').test(target);
      } catch {
        return false;
      }
  }
}

/**
 * Apply a filter profile to a request.
 * A request passes if ALL enabled positive rules match
 * and NO enabled negative rules (name starts with "Skip") match.
 */
export function applyFilters(rules: FilterRule[], req: CapturedRequest): { matched: boolean; matchedRule?: string } {
  const positiveRules = rules.filter(r => r.enabled && !r.name.toLowerCase().startsWith('skip'));
  const negativeRules = rules.filter(r => r.enabled && r.name.toLowerCase().startsWith('skip'));

  // If any negative rule matches → reject
  for (const rule of negativeRules) {
    if (matchRule(rule, req)) {
      return { matched: false, matchedRule: `excluded by: ${rule.name}` };
    }
  }

  // If no positive rules → accept everything not excluded
  if (positiveRules.length === 0) {
    return { matched: true };
  }

  // ALL positive rules must match
  for (const rule of positiveRules) {
    if (matchRule(rule, req)) {
      return { matched: true, matchedRule: rule.name };
    }
  }

  return { matched: false };
}

/**
 * Quick check: does this URL belong to a known analytics/tracking service?
 */
const TRACKING_PATTERNS = /google-analytics|analytics\.google|doubleclick|facebook\.com\/tr|hotjar|segment\.(io|com)|mixpanel|amplitude|sentry\.io|bugsnag|datadog|newrelic|clarity\.ms/i;

export function isTrackingRequest(url: string): boolean {
  return TRACKING_PATTERNS.test(url);
}
