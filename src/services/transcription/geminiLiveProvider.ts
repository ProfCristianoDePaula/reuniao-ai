import { ServerWsTranscriptionProvider } from './serverWsProvider';

/**
 * Estratégia concreta para o modelo gemini-3.5-transcribe-live (Gemini Live API v1beta).
 */
export class GeminiLiveTranscriptionProvider extends ServerWsTranscriptionProvider {
  constructor() {
    super({
      id: 'gemini_live',
      model: 'gemini-3.5-transcribe-live',
      displayName: 'Gemini Live',
      finalizeTimeoutMs: 4500,
    });
  }
}
