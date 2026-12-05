import {
  NormalizedTranscriptSegment,
  TranscriptionProviderId,
  TranscriptionProviderStatus,
} from '../../models/transcription';

export interface TranscriptionStartOptions {
  meetingId: string;
  language: 'pt-BR';
  autoDetectLanguage: boolean;
}

export interface TranscriptionProviderError {
  provider: TranscriptionProviderId;
  code: string;
  status: TranscriptionProviderStatus;
  message: string;
  fatal?: boolean;
}

export interface TranscriptionGapEvent {
  kind: 'connection_lost' | 'reconnected' | 'quota_exceeded' | 'finalize_timeout';
  timestamp: string;
  message: string;
}

export type TranscriptionConnectionState =
  | 'idle'
  | 'connecting'
  | 'connected'
  | 'reconnecting'
  | 'finalizing'
  | 'closed';

export type TranscriptResultListener = (segment: NormalizedTranscriptSegment) => void;
export type TranscriptErrorListener = (error: TranscriptionProviderError) => void;
export type TranscriptGapListener = (gap: TranscriptionGapEvent) => void;
export type TranscriptConnectionListener = (state: TranscriptionConnectionState) => void;

/**
 * Contrato Strategy para provedores de transcrição de áudio.
 * Permite trocar o provedor selecionado sem alterar a interface nem o fluxo de persistência.
 * Nunca deve alternar de provedor automaticamente em caso de falha ou cota esgotada.
 */
export interface ITranscriptionProvider {
  readonly id: TranscriptionProviderId;
  readonly model: string;
  start(options: TranscriptionStartOptions): Promise<void>;
  sendAudio(pcm16kBase64: string): void;
  pause(): Promise<void> | void;
  resume(): Promise<void> | void;
  stop(): Promise<void>;
  onResult(listener: TranscriptResultListener): () => void;
  onError(listener: TranscriptErrorListener): () => void;
  onGap?(listener: TranscriptGapListener): () => void;
  onConnectionState?(listener: TranscriptConnectionListener): () => void;
}

/**
 * Converte um speakerId confiável retornado por diarização real em "Falante 1", "Falante 2", etc.
 * Nunca atribui nomes de participantes automaticamente e retorna string vazia se speakerId for ausente.
 */
export function formatReliableDiarizationLabel(
  speakerId: string | undefined,
  speakerOrderMap: Map<string, number>,
): string {
  if (!speakerId) return '';
  const key = speakerId.trim();
  if (!key) return '';
  let index = speakerOrderMap.get(key);
  if (!index) {
    index = speakerOrderMap.size + 1;
    speakerOrderMap.set(key, index);
  }
  return `Falante ${index}`;
}
