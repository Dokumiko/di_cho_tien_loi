import { execFile } from 'node:child_process';
import { promisify } from 'node:util';
import type {
  AIRecipeProvider,
  ProviderPayload,
  ProviderResult
} from '../../contracts/ai-recipes.js';
import {
  assertAnonymizedProviderPayload,
  parseAndValidateRawProviderOutput
} from '../../domain/recipes/recipe-validation-service.js';

const execFileAsync = promisify(execFile);
const GCLOUD_TOKEN_TTL_MS = 50 * 60 * 1000;

/**
 * HttpJsonAIProvider — external HTTP JSON `AIRecipeProvider` (`AI_PROVIDER_MODE=http`, Q7, SQ-11).
 *
 * Supports two wire formats automatically based on `apiUrl`:
 * 1. OpenAI-compatible Chat Completions (when URL path ends with `/chat/completions`),
 *    compatible with Google AI Studio (`gemini-2.5-flash-lite`, `gemini-2.5-flash`),
 *    Groq, OpenAI, and Ollama without external SDKs.
 * 2. Direct JSON webhook (`{ model, payload }` -> `{ candidates: [...] }`) for custom endpoints
 *    and backward-compatible tests.
 *
 * Security & Reliability guarantees:
 * - Enforces `assertAnonymizedProviderPayload` BEFORE sending over HTTP (no UUIDs/emails/PII).
 * - Enforces hard timeout (`Math.min(deadlineMs, timeoutMs)`, default 10000 ms) via `AbortController`.
 * - Caps response body size (512 KiB) to prevent memory exhaustion.
 * - Validates response through `parseAndValidateRawProviderOutput` (unknown keys, >10 candidates,
 *   step/ingredient bounds, SQL/inventory-mutation/secret directives -> `INVALID_RESPONSE`).
 * - Never logs API keys, prompts, or raw untrusted responses.
 */

export interface HttpJsonAIProviderOptions {
  readonly apiUrl: string;
  readonly apiKey: string;
  readonly model: string;
  readonly defaultTimeoutMs?: number;
  readonly maxResponseBytes?: number;
  readonly fetchFn?: typeof fetch;
}

const DEFAULT_TIMEOUT_MS = 10_000;
const MAX_RESPONSE_BYTES = 512 * 1024;

const CHAT_COMPLETIONS_SYSTEM_PROMPT = [
  'Bạn là trợ lý gợi ý món ăn gia đình Việt Nam cho ứng dụng "Đi chợ tiện lợi".',
  'Chỉ trả về DUY NHẤT một đối tượng JSON hợp lệ (không giải thích thêm, không bọc markdown) có đúng cấu trúc sau:',
  '{"candidates":[{"title":"Tên món ăn tiếng Việt","baseServings":"2","ingredients":[{"name":"Tên đúng như catalogName","quantity":"200","unitCode":"g"}],"steps":["Bước 1...","Bước 2..."]}]}',
  'Quy tắc bắt buộc:',
  '1. Chỉ được dùng đúng các khóa: gốc chỉ có "candidates"; mỗi ứng viên chỉ có "title", "baseServings", "ingredients", "steps"; mỗi nguyên liệu chỉ có "name", "quantity", "unitCode". Tuyệt đối không thêm bất kỳ khóa nào khác.',
  '2. Đề xuất từ 1 đến 4 món ăn phù hợp; "baseServings" và "quantity" BẮT BUỘC là chuỗi số dương (ví dụ "2", "150", "0.5"), không dùng kiểu number.',
  '3. Nguyên liệu đã có trong kho PHẢI ghi đúng "catalogName" và "unitCode" như trong đầu vào "ingredients". Nếu "allowMissingIngredients" không phải true thì chỉ được dùng nguyên liệu trong "ingredients". Nếu "allowMissingIngredients" là true thì mỗi món được thêm tối đa 3 nguyên liệu cần mua, tên PHẢI lấy đúng từ "purchasableFoodNames" và "unitCode" là một trong g, kg, ml, l, piece, pack; vẫn ưu tiên món dùng nhiều nguyên liệu sẵn có. Không bịa tên nguyên liệu ngoài hai danh sách này.',
  '4. Tuyệt đối KHÔNG dùng thực phẩm trong "excludeFoodNames" và KHÔNG vi phạm các mã quy tắc bắt buộc trong "hardRuleCodes".',
  '5. Ưu tiên dùng thực phẩm trong "preferFoodNames"; nếu "prioritizeExpiry" là true thì danh sách "ingredients" đã được sắp theo hạn dùng gần nhất trước, hãy ưu tiên tận dụng các nguyên liệu ở đầu danh sách.',
  '6. "steps" gồm 2 đến 8 bước nấu ngắn gọn, rõ ràng bằng tiếng Việt.'
].join('\n');

function isAbortOrTimeoutError(err: unknown): boolean {
  if (!err || typeof err !== 'object') {
    return false;
  }
  const name = (err as { name?: unknown }).name;
  return name === 'AbortError' || name === 'TimeoutError';
}

export function isOpenAiChatCompletionsUrl(apiUrl: string): boolean {
  try {
    const parsed = new URL(apiUrl);
    const normalizedPath = parsed.pathname.replace(/\/+$/, '').toLowerCase();
    return normalizedPath.endsWith('/chat/completions');
  } catch {
    return apiUrl.replace(/\/+$/, '').toLowerCase().endsWith('/chat/completions');
  }
}

function stripMarkdownJsonFence(content: string): string {
  const trimmed = content.trim();
  const fenced = /^```(?:json)?\s*([\s\S]*?)\s*```$/i.exec(trimmed);
  return fenced && fenced[1] !== undefined ? fenced[1].trim() : trimmed;
}

function extractOpenAiMessageContent(rawEnvelopeText: string): string | null {
  let envelope: unknown;
  try {
    envelope = JSON.parse(rawEnvelopeText);
  } catch {
    return null;
  }

  if (!envelope || typeof envelope !== 'object' || Array.isArray(envelope)) {
    return null;
  }

  const choices = (envelope as { choices?: unknown }).choices;
  if (!Array.isArray(choices) || choices.length === 0) {
    return null;
  }

  const firstChoice = choices[0];
  if (!firstChoice || typeof firstChoice !== 'object' || Array.isArray(firstChoice)) {
    return null;
  }

  const message = (firstChoice as { message?: unknown }).message;
  if (!message || typeof message !== 'object' || Array.isArray(message)) {
    return null;
  }

  const content = (message as { content?: unknown }).content;
  if (typeof content === 'string') {
    const cleaned = stripMarkdownJsonFence(content);
    return cleaned.length > 0 ? cleaned : null;
  }

  if (Array.isArray(content)) {
    const textParts: string[] = [];
    for (const part of content) {
      if (
        part &&
        typeof part === 'object' &&
        !Array.isArray(part) &&
        typeof (part as { text?: unknown }).text === 'string'
      ) {
        textParts.push((part as { text: string }).text);
      }
    }
    const joined = stripMarkdownJsonFence(textParts.join('\n'));
    return joined.length > 0 ? joined : null;
  }

  return null;
}

export class HttpJsonAIProvider implements AIRecipeProvider {
  private readonly apiUrl: string;
  private readonly apiKey: string;
  private readonly model: string;
  private readonly defaultTimeoutMs: number;
  private readonly maxResponseBytes: number;
  private readonly fetchImpl: typeof fetch;
  private readonly useOpenAiChatCompletions: boolean;
  private cachedGcloudToken: { token: string; expiresAt: number } | null = null;

  constructor(options: HttpJsonAIProviderOptions) {
    if (!options.apiUrl || options.apiUrl.trim().length === 0) {
      throw new Error('HttpJsonAIProvider requires a non-empty apiUrl.');
    }
    if (!options.apiKey || options.apiKey.trim().length === 0) {
      throw new Error('HttpJsonAIProvider requires a non-empty apiKey.');
    }
    if (!options.model || options.model.trim().length === 0) {
      throw new Error('HttpJsonAIProvider requires a non-empty model.');
    }
    this.apiUrl = options.apiUrl.trim();
    this.apiKey = options.apiKey.trim();
    this.model = options.model.trim();
    this.defaultTimeoutMs = options.defaultTimeoutMs ?? DEFAULT_TIMEOUT_MS;
    this.maxResponseBytes = options.maxResponseBytes ?? MAX_RESPONSE_BYTES;
    this.fetchImpl = options.fetchFn ?? globalThis.fetch;
    this.useOpenAiChatCompletions = isOpenAiChatCompletionsUrl(this.apiUrl);
  }

  private buildRequestBody(payload: ProviderPayload): string {
    if (!this.useOpenAiChatCompletions) {
      return JSON.stringify({
        model: this.model,
        payload
      });
    }

    return JSON.stringify({
      model: this.model,
      temperature: 0.4,
      response_format: { type: 'json_object' },
      messages: [
        { role: 'system', content: CHAT_COMPLETIONS_SYSTEM_PROMPT },
        {
          role: 'user',
          content: JSON.stringify(payload)
        }
      ]
    });
  }

  private async resolveBearerToken(): Promise<string> {
    if (this.apiKey !== 'gcloud') {
      return this.apiKey;
    }
    const now = Date.now();
    if (this.cachedGcloudToken && now < this.cachedGcloudToken.expiresAt) {
      return this.cachedGcloudToken.token;
    }
    const { stdout } = await execFileAsync('gcloud', ['auth', 'print-access-token'], {
      shell: process.platform === 'win32',
      timeout: 8000
    });
    const token = stdout.trim();
    if (!token) {
      throw new Error('Empty gcloud access token');
    }
    this.cachedGcloudToken = { token, expiresAt: now + GCLOUD_TOKEN_TTL_MS };
    return token;
  }

  async suggest(payload: ProviderPayload, deadlineMs: number): Promise<ProviderResult> {
    assertAnonymizedProviderPayload(payload);

    const effectiveTimeoutMs = Math.min(deadlineMs, this.defaultTimeoutMs);
    if (effectiveTimeoutMs <= 0) {
      return { status: 'TIMEOUT', errorCode: 'PROVIDER_TIMEOUT' };
    }

    const controller = new AbortController();
    const timer = setTimeout(() => {
      controller.abort();
    }, effectiveTimeoutMs);

    try {
      const bearerToken = await this.resolveBearerToken();
      const response = await this.fetchImpl(this.apiUrl, {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          Accept: 'application/json',
          Authorization: `Bearer ${bearerToken}`
        },
        body: this.buildRequestBody(payload),
        signal: controller.signal
      });

      if (!response.ok) {
        return {
          status: 'UNAVAILABLE',
          errorCode: 'PROVIDER_HTTP_ERROR'
        };
      }

      const rawText = await response.text();
      if (Buffer.byteLength(rawText, 'utf8') > this.maxResponseBytes) {
        return {
          status: 'INVALID_RESPONSE',
          errorCode: 'RESPONSE_TOO_LARGE'
        };
      }

      if (this.useOpenAiChatCompletions) {
        const extracted = extractOpenAiMessageContent(rawText);
        if (extracted === null) {
          return {
            status: 'INVALID_RESPONSE',
            errorCode: 'INVALID_CHAT_COMPLETION_ENVELOPE'
          };
        }
        return parseAndValidateRawProviderOutput(extracted);
      }

      return parseAndValidateRawProviderOutput(rawText);
    } catch (err) {
      if (controller.signal.aborted || isAbortOrTimeoutError(err)) {
        return {
          status: 'TIMEOUT',
          errorCode: 'PROVIDER_TIMEOUT'
        };
      }
      return {
        status: 'UNAVAILABLE',
        errorCode: 'PROVIDER_NETWORK_ERROR'
      };
    } finally {
      clearTimeout(timer);
    }
  }
}
