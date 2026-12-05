export interface LlmTurn {
  role: 'user' | 'model';
  text: string;
}

export interface LlmGenerateParams {
  systemPrompt: string;
  turns: LlmTurn[];
  timeoutMs?: number;
}

export interface LlmGenerateResult {
  rawText: string;
  latencyMs: number;
  promptTokens?: number;
  candidateTokens?: number;
}

export interface LlmProvider {
  generatePlanJson(params: LlmGenerateParams): Promise<LlmGenerateResult>;
}
