import type { RuntimeSettings } from '../types.js';
import type { ServerToolDefinition } from '../llm/openrouter.js';

export interface WebSearchResultItem {
  title: string;
  url: string;
  content: string;
}

export interface WebSearchService {
  isSearxngConfigured(): boolean;
  searchSearxng(query: string, maxResults?: number): Promise<WebSearchResultItem[]>;
}

const DEFAULT_SEARXNG_TIMEOUT_MS = 10_000;

export function buildOpenRouterWebSearchTool(
  settings: Pick<RuntimeSettings, 'web_search_engine' | 'web_search_max_results'>,
): ServerToolDefinition {
  const maxResults = Math.max(1, Math.min(10, settings.web_search_max_results || 5));
  const parameters: Record<string, unknown> = {
    max_results: maxResults,
  };
  if (settings.web_search_engine && settings.web_search_engine !== 'auto') {
    parameters.engine = settings.web_search_engine;
  }
  return {
    type: 'openrouter:web_search',
    parameters,
  };
}

export function resolveWebSearchBackend(
  settings: Pick<RuntimeSettings, 'web_search_enabled' | 'web_search_provider'>,
  searxngConfigured: boolean,
): 'disabled' | 'openrouter' | 'searxng' {
  if (!settings.web_search_enabled) return 'disabled';
  if (settings.web_search_provider === 'searxng') {
    return searxngConfigured ? 'searxng' : 'disabled';
  }
  return 'openrouter';
}

interface SearxngJsonResponse {
  results?: Array<{
    title?: string;
    url?: string;
    content?: string;
  }>;
}

export async function searchWithSearxng(params: {
  baseUrl: string;
  apiKey?: string;
  query: string;
  maxResults?: number;
  timeoutMs?: number;
}): Promise<WebSearchResultItem[]> {
  const base = params.baseUrl.trim().replace(/\/+$/, '');
  if (!base) {
    throw new Error('SEARXNG_BASE_URL is not configured in .env');
  }
  const query = params.query.trim();
  if (!query) {
    throw new Error('Search query is required');
  }
  const limit = Math.max(1, Math.min(10, params.maxResults ?? 5));

  const url = new URL(`${base}/search`);
  url.searchParams.set('q', query);
  url.searchParams.set('format', 'json');

  const headers: Record<string, string> = {
    Accept: 'application/json',
  };
  if (params.apiKey && params.apiKey.trim()) {
    headers.Authorization = `Bearer ${params.apiKey.trim()}`;
  }

  const response = await fetch(url.toString(), {
    method: 'GET',
    headers,
    signal: AbortSignal.timeout(params.timeoutMs ?? DEFAULT_SEARXNG_TIMEOUT_MS),
  });

  const rawText = await response.text();
  if (!response.ok) {
    const snippet = rawText.replace(/\s+/g, ' ').trim().slice(0, 200);
    throw new Error(`SearXNG HTTP ${response.status}${snippet ? `: ${snippet}` : ''}`);
  }

  let data: SearxngJsonResponse;
  try {
    data = JSON.parse(rawText) as SearxngJsonResponse;
  } catch {
    throw new Error('SearXNG returned invalid JSON (ensure format=json is enabled in SearXNG settings)');
  }

  return (data.results ?? [])
    .filter((r) => typeof r.url === 'string' && r.url.trim().length > 0)
    .slice(0, limit)
    .map((r) => ({
      title: (r.title ?? r.url ?? '').trim(),
      url: r.url!.trim(),
      content: (r.content ?? '').replace(/\s+/g, ' ').trim().slice(0, 400),
    }));
}

export function createWebSearchService(config: {
  searxngBaseUrl: string;
  searxngApiKey: string;
}): WebSearchService {
  const baseUrl = config.searxngBaseUrl.trim().replace(/\/+$/, '');
  const apiKey = config.searxngApiKey.trim();
  return {
    isSearxngConfigured: () => Boolean(baseUrl),
    searchSearxng: (query: string, maxResults?: number) =>
      searchWithSearxng({ baseUrl, apiKey, query, maxResults }),
  };
}
