import { describe, expect, it } from 'vitest';
import { loadConfig } from '../src/config.js';

describe('loadConfig', () => {
  it('defaults ENABLE_DEV_ENDPOINTS to false when unset', () => {
    const cfg = loadConfig({ DEMO_MODE: 'true' });
    expect(cfg.enableDevEndpoints).toBe(false);
    expect(cfg.businessTz).toBe('Asia/Kolkata');
  });

  it('fails startup clearly when DEMO_MODE=false and GEMINI_API_KEY or GEMINI_MODEL is missing', () => {
    expect(() => loadConfig({ DEMO_MODE: 'false' })).toThrow(/GEMINI_API_KEY.*GEMINI_MODEL/);
    expect(() =>
      loadConfig({ DEMO_MODE: 'false', GEMINI_API_KEY: 'test-key', GEMINI_MODEL: '' }),
    ).toThrow(/GEMINI_MODEL/);
    expect(() =>
      loadConfig({
        DEMO_MODE: 'false',
        GEMINI_API_KEY: 'test-key',
        GEMINI_MODEL: '<your-gemini-model>',
      }),
    ).toThrow(/GEMINI_MODEL/);
    expect(() =>
      loadConfig({
        DEMO_MODE: 'false',
        GEMINI_API_KEY: '',
        GEMINI_MODEL: 'gemini-2.5-flash',
      }),
    ).toThrow(/GEMINI_API_KEY/);
  });

  it('succeeds when DEMO_MODE=false with valid GEMINI_API_KEY and GEMINI_MODEL', () => {
    const cfg = loadConfig({
      DEMO_MODE: 'false',
      GEMINI_API_KEY: 'test-key',
      GEMINI_MODEL: 'gemini-2.5-flash',
      ENABLE_DEV_ENDPOINTS: 'true',
    });
    expect(cfg.demoMode).toBe(false);
    expect(cfg.enableDevEndpoints).toBe(true);
  });

  it('requires a strong JWT_SECRET in production mode', () => {
    expect(() =>
      loadConfig({
        NODE_ENV: 'production',
        DEMO_MODE: 'false',
        GEMINI_API_KEY: 'test-key',
        GEMINI_MODEL: 'gemini-2.5-flash',
      }),
    ).toThrow(/JWT_SECRET/);

    const prodCfg = loadConfig({
      NODE_ENV: 'production',
      DEMO_MODE: 'false',
      GEMINI_API_KEY: 'test-key',
      GEMINI_MODEL: 'gemini-2.5-flash',
      JWT_SECRET: '0123456789abcdef0123456789abcdef',
    });
    expect(prodCfg.isProduction).toBe(true);
    expect(prodCfg.host).toBe('0.0.0.0');
    expect(prodCfg.serveWeb).toBe(true);
  });
});
