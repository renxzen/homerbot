import { afterEach, describe, expect, it, vi } from 'vitest';
import { openDatabase } from '../src/db/index.js';
import { ModelProfilesStore, sanitizeBodyOverrides } from '../src/features/model-profiles.js';
import { OpenRouterClient } from '../src/llm/openrouter.js';
import { SettingsStore } from '../src/features/settings.js';
import { loadConfig } from '../src/config.js';

describe('ModelProfilesStore & OpenRouter reasoning/routing', () => {
  afterEach(() => {
    vi.restoreAllMocks();
  });

  it('seeds opencode model profiles with efforts and clears hardcoded temperature', () => {
    const db = openDatabase(':memory:');
    const store = new ModelProfilesStore(db);
    const profiles = store.list();

    expect(profiles.length).toBeGreaterThanOrEqual(6);

    const deepseek = store.get('deepseek/deepseek-v4.1-flash-1214');
    expect(deepseek).not.toBeNull();
    expect(deepseek?.supportsVision).toBe(true);
    expect(deepseek?.reasoningToggle).toBe(true);
    expect(deepseek?.allowedEfforts).toEqual(['low', 'high', 'max']);
    expect(deepseek?.defaultEffort).toBe('low');
    expect(deepseek?.bodyOverrides).toEqual({
      provider: { sort: 'price', allow_fallbacks: true },
    });

    const geminiHelium = store.get('google/gemini-helium');
    expect(geminiHelium?.bodyOverrides).toEqual({
      service_tier: 'flex',
      provider: { sort: 'price', allow_fallbacks: true },
    });

    const cfg = loadConfig({
      DATA_DIR: '/tmp/test',
      TZ: 'America/Lima',
      OPENROUTER_API_KEY: 'sk-test',
    });
    const settings = new SettingsStore(db, cfg).get();
    expect(settings.openrouter_temperature).toBeNull();
    expect(settings.openrouter_text_effort).toBe('low');
    expect(settings.openrouter_vision_effort).toBe('low');
    db.close();
  });

  it('resolves reasoning effort, toggle off, clamping, and strips unsafe body override keys', () => {
    const db = openDatabase(':memory:');
    const store = new ModelProfilesStore(db);

    expect(
      sanitizeBodyOverrides({
        provider: { sort: 'price' },
        service_tier: 'flex',
        model: 'evil/override',
        api_key: 'leak',
      }),
    ).toEqual({ provider: { sort: 'price' }, service_tier: 'flex' });

    // deepseek supports toggle -> 'off' disables reasoning
    expect(store.resolveRequestOptions('deepseek/deepseek-v4.1-flash-1214', 'off')).toEqual({
      reasoning: { enabled: false },
      bodyOverrides: { provider: { sort: 'price', allow_fallbacks: true } },
    });

    // glm-5.4 does not support toggle -> 'off' ignored
    expect(store.resolveRequestOptions('z-ai/glm-5.4', 'off')).toEqual({
      bodyOverrides: { provider: { sort: 'price', allow_fallbacks: true } },
    });

    // Unsupported effort clamps back to profile default
    expect(store.resolveRequestOptions('deepseek/deepseek-v4.1-flash-1214', 'medium')).toEqual({
      reasoning: { effort: 'low' },
      bodyOverrides: { provider: { sort: 'price', allow_fallbacks: true } },
    });

    // Explicit valid effort passes through
    expect(store.resolveRequestOptions('z-ai/glm-5.4', 'high')).toEqual({
      reasoning: { effort: 'high' },
      bodyOverrides: { provider: { sort: 'price', allow_fallbacks: true } },
    });

    // Custom CRUD round-trip
    const created = store.create({
      modelId: 'custom/test-model',
      name: 'Custom Test',
      supportsVision: true,
      reasoningSupported: true,
      reasoningToggle: true,
      allowedEfforts: ['low', 'high'],
      defaultEffort: 'low',
      bodyOverrides: { provider: { sort: 'latency' } },
    });
    expect(created.modelId).toBe('custom/test-model');
    expect(store.update('custom/test-model', { defaultEffort: 'high' })?.defaultEffort).toBe('high');
    expect(store.delete('custom/test-model')).toBe(true);
    db.close();
  });

  it('OpenRouterClient sends reasoning + bodyOverrides and omits temperature when null', async () => {
    let capturedBody: Record<string, unknown> | null = null;
    vi.stubGlobal(
      'fetch',
      vi.fn(async (_url: string | URL | Request, init?: RequestInit) => {
        capturedBody = JSON.parse(String(init?.body)) as Record<string, unknown>;
        return new Response(
          JSON.stringify({
            model: 'deepseek/deepseek-v4.1-flash-1214',
            choices: [{ message: { content: 'OK' } }],
          }),
          { status: 200, headers: { 'Content-Type': 'application/json' } },
        );
      }),
    );

    const client = new OpenRouterClient({
      apiKey: 'sk-test',
      baseUrl: 'https://openrouter.ai/api/v1',
    });

    await client.chatCompletion({
      model: 'deepseek/deepseek-v4.1-flash-1214',
      messages: [{ role: 'user', content: 'hi' }],
      maxTokens: 256,
      temperature: null,
      reasoning: { effort: 'low' },
      bodyOverrides: { provider: { sort: 'price', allow_fallbacks: true } },
    });

    expect(capturedBody).not.toBeNull();
    expect(capturedBody!).not.toHaveProperty('temperature');
    expect(capturedBody!.reasoning).toEqual({ effort: 'low' });
    expect(capturedBody!.provider).toEqual({ sort: 'price', allow_fallbacks: true });
    expect(capturedBody!.max_tokens).toBe(256);
  });
});
