import { ServerWsTranscriptionProvider } from './serverWsProvider';

/**
 * Estratégia concreta para AssemblyAI STT 3.7 Realtime (Streaming v3 WebSocket).
 */
export class AssemblyAiRealtimeProvider extends ServerWsTranscriptionProvider {
  constructor() {
    super({
      id: 'assemblyai_realtime',
      model: 'stt-3.7-realtime',
      displayName: 'AssemblyAI Realtime',
      finalizeTimeoutMs: 5000,
    });
  }
}
