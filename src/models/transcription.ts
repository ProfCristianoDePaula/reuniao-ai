export type TranscriptionProviderId =
  | 'gemini_live'
  | 'assemblyai_realtime'
  | 'groq_whisper_v3'
  | 'groq_whisper_v3_turbo'
  | 'nvidia_nemotron'
  | 'faster_whisper';

export type TranscriptionProviderStatus =
  | 'not_configured'
  | 'ready'
  | 'connecting'
  | 'unavailable'
  | 'quota_exceeded';

export type TranscriptionMode = 'streaming' | 'batch_chunked';

export type TranscriptSegmentStatus = 'partial' | 'final';

/**
 * Segmento normalizado emitido por qualquer estratégia que implemente ITranscriptionProvider.
 * Campos startMs, endMs e speakerId são estritamente opcionais e nunca devem ser inventados
 * quando o provedor não os retornar explicitamente.
 */
export interface NormalizedTranscriptSegment {
  id: string;
  meetingId: string;
  text: string;
  status: TranscriptSegmentStatus;
  provider: TranscriptionProviderId;
  startMs?: number;
  endMs?: number;
  speakerId?: string;
}

export interface TranscriptionProviderDescriptor {
  id: TranscriptionProviderId;
  name: string;
  vendor: string;
  model: string;
  mode: TranscriptionMode;
  defaultLanguage: 'pt-BR';
  supportsAutoDetect: boolean;
  freeTierCondition: string;
  envVars: string[];
  isSelfHosted: boolean;
  implemented: boolean;
  implementationNote: string;
}

export interface TranscriptionProviderRuntimeState extends TranscriptionProviderDescriptor {
  configured: boolean;
  status: TranscriptionProviderStatus;
  statusDetail: string;
  lastTestedAt: string | null;
  latencyMs: number | null;
}

export const TRANSCRIPTION_STATUS_LABELS: Record<TranscriptionProviderStatus, string> = {
  not_configured: 'Não configurado',
  ready: 'Pronto',
  connecting: 'Conectando',
  unavailable: 'Indisponível',
  quota_exceeded: 'Cota esgotada',
};

export const TRANSCRIPTION_MODE_LABELS: Record<TranscriptionMode, string> = {
  streaming: 'Tempo real (streaming)',
  batch_chunked: 'Lote / blocos de áudio',
};

export const DEFAULT_TRANSCRIPTION_PROVIDER_ID: TranscriptionProviderId = 'gemini_live';
export const DEFAULT_TRANSCRIPTION_MODEL = 'gemini-3.5-transcribe-live';

export const TRANSCRIPTION_PROVIDER_CATALOG: TranscriptionProviderDescriptor[] = [
  {
    id: 'gemini_live',
    name: 'Gemini Live Transcription',
    vendor: 'Google Gemini',
    model: 'gemini-3.5-transcribe-live',
    mode: 'streaming',
    defaultLanguage: 'pt-BR',
    supportsAutoDetect: true,
    freeTierCondition:
      'Camada gratuita sujeita aos limites da chave GEMINI_API_KEY no servidor. Cobrança nunca é ativada automaticamente.',
    envVars: ['GEMINI_API_KEY'],
    isSelfHosted: false,
    implemented: true,
    implementationNote:
      'Implementado via Gemini Live API (v1beta, BidiGenerateContent) com ponte WebSocket no servidor e entrada PCM 16 kHz.',
  },
  {
    id: 'assemblyai_realtime',
    name: 'AssemblyAI STT 3.7 Realtime',
    vendor: 'AssemblyAI',
    model: 'stt-3.7-realtime',
    mode: 'streaming',
    defaultLanguage: 'pt-BR',
    supportsAutoDetect: true,
    freeTierCondition:
      'Créditos gratuitos iniciais conforme conta AssemblyAI. Cobrança nunca é ativada automaticamente.',
    envVars: ['ASSEMBLYAI_API_KEY'],
    isSelfHosted: false,
    implemented: true,
    implementationNote:
      'Implementado via AssemblyAI Streaming v3 WebSocket (PCM 16 kHz em memória) com ponte segura no servidor, eventos parciais/finais (Turn) e encerramento protocolar (Terminate).',
  },
  {
    id: 'groq_whisper_v3',
    name: 'Groq Whisper Large v3',
    vendor: 'Groq',
    model: 'whisper-large-v3',
    mode: 'batch_chunked',
    defaultLanguage: 'pt-BR',
    supportsAutoDetect: true,
    freeTierCondition:
      'Camada gratuita com limites de taxa da conta Groq. Cobrança nunca é ativada automaticamente.',
    envVars: ['GROQ_API_KEY'],
    isSelfHosted: false,
    implemented: true,
    implementationNote:
      'Implementado via Groq Audio Transcriptions API (/audio/transcriptions, verbose_json) com envio em blocos WAV 16 kHz em memória e filtro de silêncio.',
  },
  {
    id: 'groq_whisper_v3_turbo',
    name: 'Groq Whisper Large v3 Turbo',
    vendor: 'Groq',
    model: 'whisper-large-v3-turbo',
    mode: 'batch_chunked',
    defaultLanguage: 'pt-BR',
    supportsAutoDetect: true,
    freeTierCondition:
      'Camada gratuita com limites de taxa da conta Groq. Cobrança nunca é ativada automaticamente.',
    envVars: ['GROQ_API_KEY'],
    isSelfHosted: false,
    implemented: true,
    implementationNote:
      'Implementado via Groq Audio Transcriptions API (/audio/transcriptions, verbose_json) com envio em blocos WAV 16 kHz em memória e filtro de silêncio.',
  },
  {
    id: 'nvidia_nemotron',
    name: 'NVIDIA Nemotron 3.5 ASR Streaming 0.6B',
    vendor: 'Servidor próprio (NVIDIA)',
    model: 'nemotron-3.5-asr-streaming-0.6b',
    mode: 'streaming',
    defaultLanguage: 'pt-BR',
    supportsAutoDetect: false,
    freeTierCondition:
      'Modelo open-weights em servidor próprio (sem custo por minuto de API; requer infraestrutura própria com URL e token protegidos no servidor).',
    envVars: ['NEMOTRON_ASR_URL', 'NEMOTRON_ASR_TOKEN'],
    isSelfHosted: true,
    implemented: false,
    implementationNote:
      'Conector para servidor próprio Nemotron ASR ainda não implementado e não testado. Mantido explicitamente indisponível.',
  },
  {
    id: 'faster_whisper',
    name: 'Faster-Whisper / RealtimeSTT',
    vendor: 'Servidor próprio (Open Source)',
    model: 'faster-whisper-realtimestt',
    mode: 'streaming',
    defaultLanguage: 'pt-BR',
    supportsAutoDetect: true,
    freeTierCondition:
      'Open source em servidor próprio (sem custo por minuto de API; requer URL e token protegidos configurados no servidor).',
    envVars: ['FASTER_WHISPER_URL', 'FASTER_WHISPER_TOKEN'],
    isSelfHosted: true,
    implemented: false,
    implementationNote:
      'Conector para servidor próprio Faster-Whisper / RealtimeSTT ainda não implementado e não testado. Mantido explicitamente indisponível.',
  },
];

export function getProviderDescriptor(
  id: TranscriptionProviderId,
): TranscriptionProviderDescriptor {
  return (
    TRANSCRIPTION_PROVIDER_CATALOG.find((item) => item.id === id) ??
    TRANSCRIPTION_PROVIDER_CATALOG[0]
  );
}
