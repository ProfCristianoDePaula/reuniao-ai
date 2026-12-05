import {
  ACTION_STATUS_LABELS,
  formatDatePtBr,
  formatDateTimePtBr,
  MEETING_STATUS_LABELS,
  MODALITY_LABELS,
  WorkspaceSnapshot,
} from '../models/entities';
import {
  TranscriptionProviderId,
  TranscriptionProviderRuntimeState,
} from '../models/transcription';
import {
  RetrievedSegmentChunk,
  ScopedToolsPayload,
} from './ragService';

export interface ServerAiStatus {
  configured: boolean;
  provider: 'gemini-server' | 'none';
  defaultModel: string;
  allowedModels: string[];
  minutesModels?: string[];
  defaultTranscriptionProvider?: TranscriptionProviderId;
  defaultTranscriptionModel?: string;
  capabilities: {
    chat: boolean;
    minutesGeneration: boolean;
    audioTranscription: boolean;
    embeddings?: boolean;
    rawAudioStorage: boolean;
  };
}

export interface TranscriptionProvidersResponse {
  recommendedDefault: TranscriptionProviderId;
  autoSwitchEnabled: boolean;
  autoBillingEnabled: boolean;
  providers: TranscriptionProviderRuntimeState[];
}

export interface ChatTurnPayload {
  role: 'user' | 'assistant';
  content: string;
}

export interface ChatCitation {
  kind: 'segment' | 'minutes';
  meetingId: string;
  meetingTitle: string;
  segmentId?: string;
  timeLabel?: string;
  speaker?: string;
  excerpt: string;
}

export interface RagChatResponse {
  answer: string;
  model: string;
  generatedAt: string;
  citations: ChatCitation[];
  toolsUsed: string[];
  retrievalMode: 'lexical' | 'hybrid_embeddings';
}

export interface GeneratedMinutesResult {
  summary: string;
  decisions: string[];
  nextSteps: string[];
  openQuestions: string[];
  model: string;
  generatedAt: string;
}

export interface UploadedRecordingSegment {
  id: string;
  text: string;
  startMs?: number;
  endMs?: number;
  speakerId?: string;
}

export interface UploadedRecordingTranscriptionResult {
  ok: true;
  fileName: string;
  mimeType: string;
  sizeBytes: number;
  durationSeconds: number | null;
  provider: TranscriptionProviderId;
  model: string;
  language: string;
  transcribedAt: string;
  rawAudioStored: false;
  segments: UploadedRecordingSegment[];
  fullText: string;
}

export class AiApiError extends Error {
  constructor(
    message: string,
    public readonly status: number,
    public readonly code: string,
  ) {
    super(message);
    this.name = 'AiApiError';
  }
}

async function parseJsonResponse<T>(res: Response): Promise<T> {
  let data: unknown = null;
  try {
    data = await res.json();
  } catch {
    throw new AiApiError(
      'Resposta inválida recebida do servidor.',
      res.status,
      'INVALID_SERVER_RESPONSE',
    );
  }
  if (!res.ok) {
    const errObj = data as { message?: string; code?: string } | null;
    throw new AiApiError(
      errObj?.message || `Erro HTTP ${res.status} ao comunicar com o servidor.`,
      res.status,
      errObj?.code || 'HTTP_ERROR',
    );
  }
  return data as T;
}

export function buildMeetingContextText(
  snapshot: WorkspaceSnapshot,
  selectedMeetingId: string | 'all',
): string {
  const meetings =
    selectedMeetingId === 'all'
      ? snapshot.meetings
      : snapshot.meetings.filter((m) => m.id === selectedMeetingId);

  if (meetings.length === 0) {
    return '';
  }

  return meetings
    .map((m) => {
      const participants = snapshot.participants.filter((p) => p.meetingId === m.id);
      const segments = snapshot.transcriptSegments
        .filter((s) => s.meetingId === m.id)
        .sort((a, b) => a.orderIndex - b.orderIndex);
      const minutes = snapshot.meetingMinutes.find((mm) => mm.meetingId === m.id);
      const actions = snapshot.actionItems.filter((a) => a.meetingId === m.id);
      const files = snapshot.recordingFiles.filter((f) => f.meetingId === m.id);

      const lines: string[] = [
        `Reunião: ${m.title}`,
        `ID: ${m.id}`,
        `Data: ${formatDateTimePtBr(m.scheduledAt)} | Modalidade: ${MODALITY_LABELS[m.modality]} | Status: ${MEETING_STATUS_LABELS[m.status]}`,
        `Objetivo: ${m.objective || 'Não informado'}`,
        `Pauta: ${m.agenda || 'Não informada'}`,
      ];

      if (m.locationOrLink) lines.push(`Local/Link: ${m.locationOrLink}`);
      if (m.notes) lines.push(`Anotações: ${m.notes}`);

      if (participants.length > 0) {
        lines.push(
          `Participantes (${participants.length}): ${participants
            .map((p) => `${p.name}${p.role ? ` (${p.role})` : ''}`)
            .join(', ')}`,
        );
      }

      if (files.length > 0) {
        lines.push(
          `Arquivos referenciados (metadados): ${files.map((f) => f.fileName).join(', ')}`,
        );
      }

      if (minutes) {
        lines.push(`Ata — Resumo: ${minutes.summary}`);
        if (minutes.decisions.length > 0) {
          lines.push(`Ata — Decisões: ${minutes.decisions.join(' ; ')}`);
        }
        if (minutes.nextSteps.length > 0) {
          lines.push(`Ata — Próximos passos: ${minutes.nextSteps.join(' ; ')}`);
        }
        if (minutes.openQuestions.length > 0) {
          lines.push(`Ata — Pontos em aberto: ${minutes.openQuestions.join(' ; ')}`);
        }
      }

      if (actions.length > 0) {
        lines.push('Plano de ação:');
        for (const a of actions) {
          lines.push(
            `  - [${ACTION_STATUS_LABELS[a.status]}] ${a.title} | Responsável: ${
              a.assigneeName || 'Não definido'
            } | Prazo: ${formatDatePtBr(a.dueDate)}`,
          );
        }
      }

      if (segments.length > 0) {
        lines.push('Transcrição registrada:');
        for (const s of segments) {
          const ts = s.timestampLabel ? `[${s.timestampLabel}] ` : '';
          const spk = s.speakerName ? `${s.speakerName}: ` : s.speakerId ? `[${s.speakerId}] ` : '';
          lines.push(`  - ${ts}${spk}${s.content}`);
        }
      }

      return lines.join('\n');
    })
    .join('\n\n---\n\n');
}

export const aiService = {
  async getStatus(): Promise<ServerAiStatus> {
    const res = await fetch('/api/ai/status', {
      method: 'GET',
      headers: { Accept: 'application/json' },
    });
    return parseJsonResponse<ServerAiStatus>(res);
  },

  async sendChat(params: {
    message: string;
    retrievedSegments: RetrievedSegmentChunk[];
    scopedToolsData: ScopedToolsPayload;
    retrievalMode: 'lexical' | 'hybrid_embeddings';
    history: ChatTurnPayload[];
    model?: string;
  }): Promise<RagChatResponse> {
    const res = await fetch('/api/ai/chat', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', Accept: 'application/json' },
      body: JSON.stringify(params),
    });
    return parseJsonResponse<RagChatResponse>(res);
  },

  async embedTexts(texts: string[]): Promise<number[][]> {
    const res = await fetch('/api/ai/embed', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', Accept: 'application/json' },
      body: JSON.stringify({ texts }),
    });
    const data = await parseJsonResponse<{ embeddings: number[][]; model: string }>(res);
    return data.embeddings;
  },

  async generateMinutes(params: {
    meetingContext: string;
    model?: string;
  }): Promise<GeneratedMinutesResult> {
    const res = await fetch('/api/ai/minutes', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', Accept: 'application/json' },
      body: JSON.stringify(params),
    });
    return parseJsonResponse<GeneratedMinutesResult>(res);
  },

  async getTranscriptionProviders(): Promise<TranscriptionProvidersResponse> {
    const res = await fetch('/api/transcription/providers', {
      method: 'GET',
      headers: { Accept: 'application/json' },
    });
    return parseJsonResponse<TranscriptionProvidersResponse>(res);
  },

  async testTranscriptionProvider(
    providerId: TranscriptionProviderId,
  ): Promise<{ provider: TranscriptionProviderRuntimeState }> {
    const res = await fetch('/api/transcription/test', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', Accept: 'application/json' },
      body: JSON.stringify({ providerId }),
    });
    return parseJsonResponse<{ provider: TranscriptionProviderRuntimeState }>(res);
  },

  async uploadAndTranscribeRecording(params: {
    file: File;
    provider: TranscriptionProviderId;
    language: string;
    autoDetectLanguage: boolean;
    meetingId?: string;
  }): Promise<UploadedRecordingTranscriptionResult> {
    const form = new FormData();
    form.append('file', params.file, params.file.name);
    form.append('provider', params.provider);
    form.append('language', params.language);
    form.append('autoDetectLanguage', params.autoDetectLanguage ? 'true' : 'false');
    if (params.meetingId) {
      form.append('meetingId', params.meetingId);
    }
    const res = await fetch('/api/recordings/upload', {
      method: 'POST',
      headers: { Accept: 'application/json' },
      body: form,
    });
    return parseJsonResponse<UploadedRecordingTranscriptionResult>(res);
  },
};
