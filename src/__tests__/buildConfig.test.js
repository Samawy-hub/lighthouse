import { describe, it, expect } from 'vitest';
import { normalizeBase, apiOrigin, contentSecurityPolicy, spaFallbackPage } from '../../config/build.js';

describe('normalizeBase', () => {
  it('defaults to /lighthouse/ and adds missing slashes', () => {
    expect(normalizeBase(undefined)).toBe('/lighthouse/');
    expect(normalizeBase('')).toBe('/lighthouse/');
    expect(normalizeBase('/')).toBe('/');
    expect(normalizeBase('lighthouse')).toBe('/lighthouse/');
    expect(normalizeBase('/apps/lighthouse')).toBe('/apps/lighthouse/');
  });
  it('rejects odd values', () => {
    expect(normalizeBase('../x')).toBe('/lighthouse/');
    expect(normalizeBase('https://evil.example/')).toBe('/lighthouse/');
  });
});

describe('apiOrigin and CSP', () => {
  it('direct mode talks only to ClickUp', () => {
    expect(apiOrigin({})).toBe('https://api.clickup.com');
    expect(contentSecurityPolicy({})).toContain("connect-src 'self' https://api.clickup.com");
  });
  it('proxy mode talks only to the Lighthouse API', () => {
    const env = { VITE_API_MODE: 'proxy', VITE_API_URL: 'https://lighthouse-api.example.workers.dev/' };
    expect(apiOrigin(env)).toBe('https://lighthouse-api.example.workers.dev');
    const csp = contentSecurityPolicy(env);
    expect(csp).toContain("connect-src 'self' https://lighthouse-api.example.workers.dev");
    expect(csp).not.toContain('api.clickup.com');
  });
  it('proxy without a valid https address has no origin', () => {
    expect(apiOrigin({ VITE_API_MODE: 'proxy' })).toBeNull();
    expect(apiOrigin({ VITE_API_MODE: 'proxy', VITE_API_URL: 'http://api.example' })).toBeNull();
  });
  it('allows no inline scripts and no plugins', () => {
    const csp = contentSecurityPolicy({});
    expect(csp).toContain("script-src 'self'");
    expect(csp).not.toMatch(/script-src[^;]*unsafe/);
    expect(csp).toContain("object-src 'none'");
  });
});

describe('spaFallbackPage', () => {
  it('keeps the base path segments', () => {
    expect(spaFallbackPage('/lighthouse/')).toContain('var pathSegmentsToKeep = 1;');
    expect(spaFallbackPage('/')).toContain('var pathSegmentsToKeep = 0;');
  });
});
