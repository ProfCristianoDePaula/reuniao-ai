import { TranscriptionProviderId } from '../../models/transcription';
import { AssemblyAiRealtimeProvider } from './assemblyAiProvider';
import { GeminiLiveTranscriptionProvider } from './geminiLiveProvider';
import { GroqWhisperProvider } from './groqWhisperProvider';
import { ITranscriptionProvider } from './types';
import { UnavailableTranscriptionProvider } from './unavailableProvider';

/**
 * Fábrica Strategy: retorna exatamente o provedor escolhido pelo usuário,
 * sem fallback silencioso nem troca automática de fornecedor.
 */
export function createTranscriptionProvider(
  providerId: TranscriptionProviderId,
): ITranscriptionProvider {
  switch (providerId) {
    case 'gemini_live':
      return new GeminiLiveTranscriptionProvider();
    case 'assemblyai_realtime':
      return new AssemblyAiRealtimeProvider();
    case 'groq_whisper_v3':
    case 'groq_whisper_v3_turbo':
      return new GroqWhisperProvider(providerId);
    default:
      return new UnavailableTranscriptionProvider(providerId);
  }
}
