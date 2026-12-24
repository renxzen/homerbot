import type { OpenRouterModelInfo } from '../types.js';

export type ChatContentPart =
  | { type: 'text'; text: string }
  | { type: 'image_url'; image_url: { url: string; detail?: 'auto' | 'low' | 'high' } };

export interface ToolCall {
  id: string;
  type: 'function';
  function: {
    name: string;
    arguments: string;
  };
}

export interface ChatMessage {
  role: 'system' | 'user' | 'assistant' | 'tool';
  content: string | ChatContentPart[] | null;
  name?: string;
  tool_calls?: ToolCall[];
  tool_call_id?: string;
}

export interface FunctionToolDefinition {
  type: 'function';
  function: {
    name: string;
    description: string;
    parameters: Record<string, unknown>;
  };
}

export interface ServerToolDefinition {
  type: 'openrouter:web_search';
  parameters?: Record<string, unknown>;
}

export type ToolDefinition = FunctionToolDefinition | ServerToolDefinition;

export interface UrlCitation {
  title: string;
  url: string;
}

export interface ChatCompletionResult {
  content: string;
  toolCalls: ToolCall[];
  citations?: UrlCitation[];
  finishReason: string | null;
  model: string;
  usage?: {
    promptTokens: number;
    completionTokens: number;
    totalTokens: number;
  };
}

export interface DecisionQuestion {
  type: 'noul' | 'predicate' | 'choice' | 'score';
  instructions: string;
  criteria?: Record<string, unknown>;
}

export interface DecisionAnswer {
  type: string;
  noul?: number;
  confidence?: number;
  choice?: string;
  score?: number;
  [key: string]: unknown;
}

export interface DecisionResult {
  id?: string;
  model: string;
  provider?: string;
  answers: Record<string, DecisionAnswer>;
  cost?: number;
}

interface OpenRouterDecisionResponse {
  id?: string;
  model?: string;
  provider?: string;
  error?: { message?: string; code?: number | string };
  answers?: Record<string, DecisionAnswer>;
  usage?: {
    input_tokens?: number;
    output_tokens?: number;
    cost?: number;
  };
}

export interface OpenRouterClientOptions {
  apiKey: string;
  baseUrl: string;
  appUrl?: string;
  appName?: string;
  timeoutMs?: number;
}

interface OpenRouterCompletionResponse {
  model?: string;
  error?: { message?: string; code?: string | number };
  choices?: Array<{
    finish_reason?: string | null;
    message?: {
      role?: string;
      content?: string | Array<{ type?: string; text?: string }> | null;
      tool_calls?: ToolCall[];
      annotations?: Array<{
        type?: string;
        url_citation?: { title?: string; url?: string };
      }>;
    };
  }>;
  usage?: {
    prompt_tokens?: number;
    completion_tokens?: number;
    total_tokens?: number;
  };
}

interface OpenRouterModelsResponse {
  data?: Array<{
    id?: string;
    name?: string;
    context_length?: number | null;
    architecture?: {
      modality?: string | null;
      input_modalities?: string[] | null;
    } | null;
    supported_parameters?: string[] | null;
    pricing?: {
      prompt?: string | null;
      completion?: string | null;
    } | null;
  }>;
}

const MODELS_CACHE_TTL_MS = 15 * 60 * 1000;
const DEFAULT_TIMEOUT_MS = 60_000;

function extractMessageContent(
  content: string | Array<{ type?: string; text?: string }> | null | undefined,
): string {
  if (typeof content === 'string') return content;
  if (Array.isArray(content)) {
    return content
      .filter((part) => typeof part?.text === 'string')
      .map((part) => part.text as string)
      .join('');
  }
  return '';
}

function createAbortHelper(timeoutMs: number, externalSignal?: AbortSignal): {
  signal: AbortSignal;
  isTimedOut: () => boolean;
  cleanup: () => void;
} {
  const controller = new AbortController();
  let timedOut = false;

  const timer = setTimeout(() => {
    timedOut = true;
    controller.abort(new Error(`Request timed out after ${timeoutMs}ms`));
  }, timeoutMs);

  const onExternalAbort = (): void => {
    controller.abort(externalSignal?.reason ?? new Error('Request aborted'));
  };

  if (externalSignal) {
    if (externalSignal.aborted) {
      onExternalAbort();
    } else {
      externalSignal.addEventListener('abort', onExternalAbort, { once: true });
    }
  }

  return {
    signal: controller.signal,
    isTimedOut: () => timedOut,
    cleanup: () => {
      clearTimeout(timer);
      if (externalSignal) {
        externalSignal.removeEventListener('abort', onExternalAbort);
      }
    },
  };
}

export class OpenRouterClient {
  private readonly apiKey: string;
  private readonly baseUrl: string;
  private readonly appUrl: string;
  private readonly appName: string;
  private readonly timeoutMs: number;
  private modelsCache: { fetchedAtMs: number; models: OpenRouterModelInfo[] } | null = null;
  private decisionModelsCache: { fetchedAtMs: number; models: OpenRouterModelInfo[] } | null = null;

  constructor(options: OpenRouterClientOptions) {
    this.apiKey = options.apiKey.trim();
    this.baseUrl = options.baseUrl.replace(/\/+$/, '');
    this.appUrl = options.appUrl?.trim() || 'https://homerbot.local';
    this.appName = options.appName?.trim() || 'HomerBOT';
    this.timeoutMs = options.timeoutMs ?? DEFAULT_TIMEOUT_MS;
  }

  isConfigured(): boolean {
    return this.apiKey.length > 0;
  }

  private async requestJson<T>(
    path: string,
    opts: {
      method: 'GET' | 'POST';
      label: string;
      requireAuth?: boolean;
      body?: unknown;
      signal?: AbortSignal;
    },
  ): Promise<T> {
    if (opts.requireAuth && !this.isConfigured()) {
      throw new Error('OpenRouter API key is not configured (set OPENROUTER_API_KEY)');
    }

    const headers: Record<string, string> = {
      'HTTP-Referer': this.appUrl,
      'X-Title': this.appName,
    };
    if (this.isConfigured()) {
      headers.Authorization = `Bearer ${this.apiKey}`;
    }
    if (opts.body !== undefined) {
      headers['Content-Type'] = 'application/json';
    }

    const abortHelper = createAbortHelper(this.timeoutMs, opts.signal);
    let response: Response;
    try {
      response = await fetch(`${this.baseUrl}${path}`, {
        method: opts.method,
        headers,
        body: opts.body !== undefined ? JSON.stringify(opts.body) : undefined,
        signal: abortHelper.signal,
      });
    } catch (err) {
      if (abortHelper.isTimedOut()) {
        throw new Error(`${opts.label} request timed out after ${this.timeoutMs}ms`);
      }
      const message = err instanceof Error ? err.message : String(err);
      throw new Error(`${opts.label} request failed: ${message}`);
    } finally {
      abortHelper.cleanup();
    }

    const rawText = await response.text();
    if (!response.ok) {
      const snippet = rawText.replace(/\s+/g, ' ').trim().slice(0, 300);
      throw new Error(`${opts.label} HTTP ${response.status}${snippet ? `: ${snippet}` : ''}`);
    }

    try {
      return JSON.parse(rawText) as T;
    } catch {
      const snippet = rawText.replace(/\s+/g, ' ').trim().slice(0, 200);
      throw new Error(`${opts.label} returned invalid JSON${snippet ? `: ${snippet}` : ''}`);
    }
  }

  private async fetchCachedModels(
    cacheKey: 'modelsCache' | 'decisionModelsCache',
    path: string,
    label: string,
    includeTools: boolean,
    forceRefresh: boolean,
  ): Promise<OpenRouterModelInfo[]> {
    const now = Date.now();
    const cached = this[cacheKey];
    if (!forceRefresh && cached && now - cached.fetchedAtMs < MODELS_CACHE_TTL_MS) {
      return cached.models;
    }

    const data = await this.requestJson<OpenRouterModelsResponse>(path, {
      method: 'GET',
      label,
    });

    const models: OpenRouterModelInfo[] = (data.data ?? [])
      .filter(
        (item): item is NonNullable<typeof item> & { id: string } =>
          typeof item?.id === 'string' && item.id.length > 0,
      )
      .map((item) => {
        const inputModalities = item.architecture?.input_modalities;
        const modality = item.architecture?.modality;
        const supportsVision =
          (Array.isArray(inputModalities) &&
            inputModalities.some((m) => typeof m === 'string' && m.toLowerCase() === 'image')) ||
          (typeof modality === 'string' && modality.toLowerCase().includes('image'));

        const supportedParams = item.supported_parameters;
        const supportsTools =
          includeTools &&
          Array.isArray(supportedParams) &&
          supportedParams.some((p) => typeof p === 'string' && p.toLowerCase() === 'tools');

        return {
          id: item.id,
          name: item.name || item.id,
          contextLength: typeof item.context_length === 'number' ? item.context_length : null,
          supportsVision,
          supportsTools,
          pricingPrompt: item.pricing?.prompt ?? null,
          pricingCompletion: item.pricing?.completion ?? null,
        };
      })
      .sort((a, b) => a.id.localeCompare(b.id));

    this[cacheKey] = { fetchedAtMs: now, models };
    return models;
  }

  async chatCompletion(params: {
    model: string;
    messages: ChatMessage[];
    tools?: ToolDefinition[];
    maxTokens?: number;
    temperature?: number | null;
    reasoning?: { enabled?: boolean; effort?: string };
    bodyOverrides?: Record<string, unknown>;
    signal?: AbortSignal;
  }): Promise<ChatCompletionResult> {
    const body: Record<string, unknown> = {
      ...(params.bodyOverrides ?? {}),
      model: params.model,
      messages: params.messages,
    };

    if (params.tools && params.tools.length > 0) {
      body.tools = params.tools;
    }
    if (params.maxTokens !== undefined) {
      body.max_tokens = params.maxTokens;
    }
    if (params.temperature !== undefined && params.temperature !== null) {
      body.temperature = params.temperature;
    }
    if (params.reasoning) {
      body.reasoning = params.reasoning;
    }

    const data = await this.requestJson<OpenRouterCompletionResponse>('/chat/completions', {
      method: 'POST',
      label: 'OpenRouter',
      requireAuth: true,
      body,
      signal: params.signal,
    });

    if (data.error) {
      const msg = data.error.message || 'Unknown OpenRouter API error';
      throw new Error(`OpenRouter error: ${msg}`);
    }

    const choice = data.choices?.[0];
    if (!choice) {
      throw new Error('OpenRouter returned no completion choices');
    }

    const content = extractMessageContent(choice.message?.content);
    const toolCalls = Array.isArray(choice.message?.tool_calls) ? choice.message.tool_calls : [];
    const citations: UrlCitation[] = [];
    if (Array.isArray(choice.message?.annotations)) {
      const seen = new Set<string>();
      for (const ann of choice.message.annotations) {
        const url = ann?.url_citation?.url;
        if (typeof url === 'string' && url && !seen.has(url)) {
          seen.add(url);
          citations.push({ title: ann.url_citation?.title || url, url });
        }
      }
    }

    const result: ChatCompletionResult = {
      content,
      toolCalls,
      ...(citations.length > 0 ? { citations } : {}),
      finishReason: choice.finish_reason ?? null,
      model: data.model || params.model,
    };

    if (data.usage) {
      result.usage = {
        promptTokens: data.usage.prompt_tokens ?? 0,
        completionTokens: data.usage.completion_tokens ?? 0,
        totalTokens: data.usage.total_tokens ?? 0,
      };
    }

    return result;
  }

  async listModels(forceRefresh = false): Promise<OpenRouterModelInfo[]> {
    return this.fetchCachedModels('modelsCache', '/models', 'OpenRouter models', true, forceRefresh);
  }

  async decision(params: {
    model: string;
    state: string;
    questions: Record<string, DecisionQuestion>;
    provider?: Record<string, unknown>;
    signal?: AbortSignal;
  }): Promise<DecisionResult> {
    const body: Record<string, unknown> = {
      model: params.model,
      state: params.state,
      questions: params.questions,
    };
    if (params.provider) {
      body.provider = params.provider;
    }

    const data = await this.requestJson<OpenRouterDecisionResponse>('/decisions', {
      method: 'POST',
      label: 'OpenRouter Decisions',
      requireAuth: true,
      body,
      signal: params.signal,
    });

    if (data.error) {
      throw new Error(`OpenRouter Decisions error: ${data.error.message || 'Unknown error'}`);
    }

    if (!data.answers || typeof data.answers !== 'object') {
      throw new Error('OpenRouter Decisions returned no answers object');
    }

    return {
      id: data.id,
      model: data.model || params.model,
      provider: data.provider,
      answers: data.answers,
      cost: typeof data.usage?.cost === 'number' ? data.usage.cost : undefined,
    };
  }

  async listDecisionModels(forceRefresh: boolean = false): Promise<OpenRouterModelInfo[]> {
    return this.fetchCachedModels(
      'decisionModelsCache',
      '/models?output_modalities=decisions',
      'OpenRouter decision models',
      false,
      forceRefresh,
    );
  }

  getCachedDecisionModelIds(): Set<string> {
    return new Set((this.decisionModelsCache?.models ?? []).map((m) => m.id));
  }

  async testModel(
    model: string,
    options?: {
      reasoning?: { enabled?: boolean; effort?: string };
      bodyOverrides?: Record<string, unknown>;
    },
  ): Promise<{ ok: boolean; model: string; reply?: string; latencyMs: number; error?: string }> {
    const start = Date.now();
    try {
      const result = await this.chatCompletion({
        model,
        messages: [{ role: 'user', content: 'Reply with the single word: OK' }],
        maxTokens: 128,
        reasoning: options?.reasoning,
        bodyOverrides: options?.bodyOverrides,
      });
      return {
        ok: true,
        model: result.model,
        reply: result.content.trim(),
        latencyMs: Date.now() - start,
      };
    } catch (err) {
      return {
        ok: false,
        model,
        latencyMs: Date.now() - start,
        error: err instanceof Error ? err.message : String(err),
      };
    }
  }
}
