import { describe, expect, it } from 'vitest';
import {
  HttpJsonAIProvider,
  isOpenAiChatCompletionsUrl
} from '../../../src/adapters/ai/http-json-ai-provider.js';
import type { ProviderPayload } from '../../../src/contracts/ai-recipes.js';

const SAMPLE_PAYLOAD: ProviderPayload = {
  servings: '2',
  ingredients: [
    { catalogName: 'Thịt heo', availableQuantity: '300', unitCode: 'g' },
    { catalogName: 'Trứng gà', availableQuantity: '4', unitCode: 'qua' }
  ],
  hardRuleCodes: ['ALLERGY_PEANUT'],
  softRuleCodes: [],
  preferFoodNames: ['Thịt heo'],
  excludeFoodNames: ['Đậu phộng'],
  prioritizeExpiry: true
};

const VALID_CANDIDATES_JSON = JSON.stringify({
  candidates: [
    {
      title: 'Thịt kho trứng',
      baseServings: '2',
      ingredients: [
        { name: 'Thịt heo', quantity: '200', unitCode: 'g' },
        { name: 'Trứng gà', quantity: '2', unitCode: 'qua' }
      ],
      steps: ['Sơ chế thịt và luộc trứng.', 'Kho thịt với trứng 20 phút cho thấm vị.']
    }
  ]
});

describe('HttpJsonAIProvider', () => {
  it('detects OpenAI-compatible /chat/completions URLs accurately', () => {
    expect(
      isOpenAiChatCompletionsUrl(
        'https://generativelanguage.googleapis.com/v1beta/openai/chat/completions'
      )
    ).toBe(true);
    expect(isOpenAiChatCompletionsUrl('https://api.openai.com/v1/chat/completions/')).toBe(true);
    expect(isOpenAiChatCompletionsUrl('https://ai-provider.example.test/v1/suggest')).toBe(false);
  });

  it('sends OpenAI-compatible Chat Completions request for Google AI Studio and parses valid JSON content', async () => {
    let capturedBody = '';
    let capturedAuth = '';

    const provider = new HttpJsonAIProvider({
      apiUrl: 'https://generativelanguage.googleapis.com/v1beta/openai/chat/completions',
      apiKey: 'test-gemini-key',
      model: 'gemini-2.5-flash-lite',
      fetchFn: async (_url, init) => {
        capturedBody = typeof init?.body === 'string' ? init.body : '';
        const headers = init?.headers as Record<string, string>;
        capturedAuth = headers.Authorization ?? '';
        return new Response(
          JSON.stringify({
            id: 'chatcmpl-1',
            choices: [
              {
                index: 0,
                message: {
                  role: 'assistant',
                  content: VALID_CANDIDATES_JSON
                }
              }
            ]
          }),
          { status: 200, headers: { 'Content-Type': 'application/json' } }
        );
      }
    });

    const result = await provider.suggest(SAMPLE_PAYLOAD, 10_000);
    expect(capturedAuth).toBe('Bearer test-gemini-key');

    const sent = JSON.parse(capturedBody) as {
      model: string;
      response_format: { type: string };
      messages: { role: string; content: string }[];
    };
    expect(sent.model).toBe('gemini-2.5-flash-lite');
    expect(sent.response_format).toEqual({ type: 'json_object' });
    expect(sent.messages).toHaveLength(2);
    expect(sent.messages[0]?.role).toBe('system');
    expect(sent.messages[1]?.role).toBe('user');
    expect(JSON.parse(sent.messages[1]?.content ?? '{}')).toEqual(SAMPLE_PAYLOAD);

    expect(result.status).toBe('OK');
    if (result.status === 'OK') {
      expect(result.candidates).toHaveLength(1);
      expect(result.candidates[0]?.title).toBe('Thịt kho trứng');
      expect(result.candidates[0]?.ingredients[0]?.name).toBe('Thịt heo');
    }
  });

  it('strips markdown ```json fences from Chat Completions content before validation', async () => {
    const provider = new HttpJsonAIProvider({
      apiUrl: 'https://generativelanguage.googleapis.com/v1beta/openai/chat/completions',
      apiKey: 'test-gemini-key',
      model: 'gemini-2.5-flash-lite',
      fetchFn: async () =>
        new Response(
          JSON.stringify({
            choices: [
              {
                message: {
                  role: 'assistant',
                  content: `\`\`\`json\n${VALID_CANDIDATES_JSON}\n\`\`\``
                }
              }
            ]
          }),
          { status: 200 }
        )
    });

    const result = await provider.suggest(SAMPLE_PAYLOAD, 10_000);
    expect(result.status).toBe('OK');
  });

  it('rejects malformed Chat Completions envelope and untrusted content safely', async () => {
    const badEnvelopeProvider = new HttpJsonAIProvider({
      apiUrl: 'https://generativelanguage.googleapis.com/v1beta/openai/chat/completions',
      apiKey: 'test-gemini-key',
      model: 'gemini-2.5-flash-lite',
      fetchFn: async () => new Response(JSON.stringify({ choices: [] }), { status: 200 })
    });
    expect(await badEnvelopeProvider.suggest(SAMPLE_PAYLOAD, 10_000)).toEqual({
      status: 'INVALID_RESPONSE',
      errorCode: 'INVALID_CHAT_COMPLETION_ENVELOPE'
    });

    const extraKeyProvider = new HttpJsonAIProvider({
      apiUrl: 'https://generativelanguage.googleapis.com/v1beta/openai/chat/completions',
      apiKey: 'test-gemini-key',
      model: 'gemini-2.5-flash-lite',
      fetchFn: async () =>
        new Response(
          JSON.stringify({
            choices: [
              {
                message: {
                  content: JSON.stringify({ candidates: [], unexpected: true })
                }
              }
            ]
          }),
          { status: 200 }
        )
    });
    expect(await extraKeyProvider.suggest(SAMPLE_PAYLOAD, 10_000)).toEqual({
      status: 'INVALID_RESPONSE',
      errorCode: 'UNKNOWN_PROVIDER_FIELDS'
    });
  });

  it('preserves direct JSON webhook wire format for non-/chat/completions URLs', async () => {
    let capturedBody = '';
    const provider = new HttpJsonAIProvider({
      apiUrl: 'https://ai-provider.example.test/v1/suggest',
      apiKey: 'test-custom-key',
      model: 'custom-v1',
      fetchFn: async (_url, init) => {
        capturedBody = typeof init?.body === 'string' ? init.body : '';
        return new Response(VALID_CANDIDATES_JSON, { status: 200 });
      }
    });

    const result = await provider.suggest(SAMPLE_PAYLOAD, 10_000);
    expect(JSON.parse(capturedBody)).toEqual({
      model: 'custom-v1',
      payload: SAMPLE_PAYLOAD
    });
    expect(result.status).toBe('OK');
  });
});
