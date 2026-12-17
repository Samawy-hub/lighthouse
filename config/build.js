/**
 * Build-time settings for where the app is served and which hosts it may talk to (PLAN 5.4, A-071).
 * Pure functions, used by vite.config.js and unit-tested in src/__tests__/buildConfig.test.js.
 *
 *   VITE_BASE      path the app is served from: "/lighthouse/" (GitHub Pages, default) or "/" (own domain)
 *   VITE_API_MODE  "direct" (default) or "proxy"
 *   VITE_API_URL   Lighthouse API address, needed for proxy mode
 */

export const DEFAULT_BASE = '/lighthouse/';

/** Always starts and ends with "/"; "", "." and junk fall back to the default. */
export function normalizeBase(raw) {
  const value = String(raw ?? '').trim();
  if (!value) return DEFAULT_BASE;
  if (!/^\/?[A-Za-z0-9._~\-/]*$/.test(value) || value.includes('..')) return DEFAULT_BASE;
  const trimmed = value.replace(/^\/+|\/+$/g, '');
  return trimmed ? `/${trimmed}/` : '/';
}

/** The origin the app may call for data, or null when proxy mode has no valid address. */
export function apiOrigin(env) {
  const proxy = String(env?.VITE_API_MODE || '').trim().toLowerCase() === 'proxy';
  if (!proxy) return 'https://api.clickup.com';
  try {
    const url = new URL(String(env?.VITE_API_URL || '').trim());
    return url.protocol === 'https:' || url.hostname === 'localhost' ? url.origin : null;
  } catch {
    return null;
  }
}

/** Content Security Policy for the built app. React's style objects need 'unsafe-inline' styles. */
export function contentSecurityPolicy(env) {
  const api = apiOrigin(env) || 'https://api.clickup.com';
  return [
    "default-src 'self'",
    "script-src 'self'",
    "style-src 'self' 'unsafe-inline' https://fonts.googleapis.com",
    "font-src 'self' https://fonts.gstatic.com data:",
    // Profile pictures come from ClickUp's file hosts.
    "img-src 'self' data: blob: https:",
    `connect-src 'self' ${api}`,
    "manifest-src 'self'",
    "worker-src 'self'",
    "object-src 'none'",
    "base-uri 'self'",
    "form-action 'self'",
  ].join('; ');
}

/** GitHub Pages 404 page that sends deep links back to the app (keeps the base path segments). */
export function spaFallbackPage(base) {
  const keep = base.split('/').filter(Boolean).length;
  return `<!DOCTYPE html>
<html>
<head>
  <meta charset="utf-8">
  <title>Lighthouse Dashboard</title>
  <script>
    // SPA redirect for GitHub Pages: keep the path and query when Pages serves a 404.
    var pathSegmentsToKeep = ${keep};
    var l = window.location;
    l.replace(
      l.protocol + '//' + l.host + '/' +
      l.pathname.split('/').slice(1, 1 + pathSegmentsToKeep).join('/') + (pathSegmentsToKeep ? '/' : '') + '?/' +
      l.pathname.slice(1).split('/').slice(pathSegmentsToKeep).join('/').replace(/&/g, '~and~') +
      (l.search ? '&' + l.search.slice(1).replace(/&/g, '~and~') : '') +
      l.hash
    );
  </script>
</head>
</html>
`;
}
