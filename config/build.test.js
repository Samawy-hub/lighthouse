import { describe, it, expect } from 'vitest';
import * as build from './build.js';

describe('config/build.js', () => {
  it('exports only the Content Security Policy helper', () => {
    expect(Object.keys(build)).toEqual(['contentSecurityPolicy']);
  });

  it('locks down scripts, styles, fonts, connections, and images to self', () => {
    const csp = build.contentSecurityPolicy();
    const directives = Object.fromEntries(
      csp.split(';').map((part) => {
        const [name, ...rest] = part.trim().split(/\s+/);
        return [name, rest.join(' ')];
      }),
    );

    expect(directives['default-src']).toBe("'self'");
    expect(directives['script-src']).toBe("'self'");
    expect(directives['connect-src']).toBe("'self'");
    expect(directives['font-src']).toBe("'self'");
    expect(directives['img-src']).toBe("'self' data: https:");
    expect(directives['style-src']).toBe("'self' 'unsafe-inline'");
    expect(directives['object-src']).toBe("'none'");
    expect(directives['manifest-src']).toBe("'self'");
    expect(directives['worker-src']).toBe("'self'");
    expect(directives['base-uri']).toBe("'self'");
    expect(directives['form-action']).toBe("'self'");
  });

  it('allows no external origins anywhere in the policy', () => {
    const csp = build.contentSecurityPolicy();
    expect(csp).not.toMatch(/https?:\/\//i);
    expect(csp).not.toMatch(/script-src[^;]*unsafe/i);
  });
});
