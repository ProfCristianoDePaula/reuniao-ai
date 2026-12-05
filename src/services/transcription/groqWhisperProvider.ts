import { ServerWsTranscriptionProvider } from './serverWsProvider';

/**
 * Estratégia concreta para Groq Whisper (whisper-large-v3 e whisper-large-v3-turbo),
 * operando por blocos WAV 16 kHz em memória na ponte segura do servidor.
 */
export class GroqWhisperProvider extends ServerWsTranscriptionProvider {
  constructor(variant: 'groq_whisper_v3' | 'groq_whisper_v3_turbo') {
    const isTurbo = variant === 'groq_whisper_v3_turbo';
    super({
      id: variant,
      model: isTurbo ? 'whisper-large-v3-turbo' : 'whisper-large-v3',
      displayName: isTurbo ? 'Groq Whisper Large v3 Turbo' : 'Groq Whisper Large v3',
      finalizeTimeoutMs: 9000,
    });
  }
}
