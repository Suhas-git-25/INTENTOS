import { GoogleGenAI } from '@google/genai';
import { AppException } from '@webintentos/shared';
import type { LlmGenerateParams, LlmGenerateResult, LlmProvider } from './provider.js';

export class GeminiLlmProvider implements LlmProvider {
  private readonly client: GoogleGenAI;
  private readonly model: string;

  constructor(apiKey: string, model: string) {
    this.client = new GoogleGenAI({ apiKey });
    this.model = model;
  }

  async generatePlanJson(params: LlmGenerateParams): Promise<LlmGenerateResult> {
    const timeoutMs = params.timeoutMs ?? 8000;
    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), timeoutMs);
    const start = performance.now();

    try {
      const response = await this.client.models.generateContent({
        model: this.model,
        contents: params.turns.map((t) => ({
          role: t.role,
          parts: [{ text: t.text }],
        })),
        config: {
          systemInstruction: params.systemPrompt,
          temperature: 0,
          responseMimeType: 'application/json',
          abortSignal: controller.signal,
        },
      });

      const latencyMs = Math.round(performance.now() - start);
      const rawText = response.text ?? '';
      return {
        rawText,
        latencyMs,
        promptTokens: response.usageMetadata?.promptTokenCount,
        candidateTokens: response.usageMetadata?.candidatesTokenCount,
      };
    } catch (err) {
      if (controller.signal.aborted || (err instanceof Error && err.name === 'AbortError')) {
        throw new AppException(504, 'PLANNER_TIMEOUT', 'Planner timed out after 8s', true);
      }
      throw new AppException(
        502,
        'PLANNER_UNAVAILABLE',
        err instanceof Error ? err.message : 'Gemini call failed',
        true,
      );
    } finally {
      clearTimeout(timer);
    }
  }
}
