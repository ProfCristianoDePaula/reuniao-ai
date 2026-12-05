import {
  DEFAULT_TRANSCRIPTION_MODEL,
  DEFAULT_TRANSCRIPTION_PROVIDER_ID,
  TranscriptionProviderId,
  TranscriptSegmentStatus,
} from './transcription';

export type NavSection =
  | 'dashboard'
  | 'new-meeting'
  | 'history'
  | 'action-plan'
  | 'agenda'
  | 'ai-chat'
  | 'settings';

export type MeetingModality = 'in_person' | 'online' | 'recording_import';

export type MeetingStatus = 'draft' | 'scheduled' | 'in_progress' | 'paused' | 'completed' | 'cancelled';

export type RecordingUploadStatus =
  | 'metadata_only'
  | 'awaiting_server_pipeline'
  | 'uploading'
  | 'transcribing'
  | 'transcribed'
  | 'error';

export type TranscriptSource =
  | 'manual'
  | 'imported_text'
  | 'live_transcription'
  | 'uploaded_recording';

export type ActionItemStatus = 'pending' | 'in_progress' | 'completed' | 'blocked';

export type ActionItemPriority = 'low' | 'medium' | 'high';

export type CalendarEventStatus = 'scheduled' | 'completed' | 'cancelled';

export type AiProviderMode = 'none' | 'gemini_server';

export interface TranscriptGap {
  id: string;
  startedAt: string; // ISO known wall-clock time
  endedAt?: string;
  reason: string;
  kind: 'pause' | 'connection_lost' | 'source_ended' | 'quota_exceeded' | 'finalize_timeout';
}

export interface TranscriptionConsentRecord {
  providerId: TranscriptionProviderId;
  providerName: string;
  model: string;
  confirmedAt: string; // ISO
  participantsAuthorized: true;
}

export interface Meeting {
  id: string;
  title: string;
  objective: string;
  agenda: string;
  modality: MeetingModality;
  status: MeetingStatus;
  scheduledAt: string; // ISO string
  startedAt: string | null;
  endedAt: string | null;
  durationSeconds: number;
  locationOrLink: string;
  notes: string;
  consentRecord?: TranscriptionConsentRecord;
  transcriptGaps?: TranscriptGap[];
  createdAt: string;
  updatedAt: string;
}

export interface Participant {
  id: string;
  meetingId: string;
  name: string;
  role: string;
  email: string;
  department: string;
  createdAt: string;
}

/**
 * Armazena exclusivamente metadados do arquivo selecionado pelo usuário.
 * Áudio bruto, blobs binários e base64 NÃO são persistidos no navegador.
 */
export interface RecordingFile {
  id: string;
  meetingId: string;
  fileName: string;
  mimeType: string;
  sizeBytes: number;
  durationSeconds: number | null;
  lastModifiedIso: string | null;
  uploadStatus: RecordingUploadStatus;
  notes: string;
  createdAt: string;
}

export interface TranscriptSegment {
  id: string;
  meetingId: string;
  participantId: string | null;
  speakerName: string;
  timestampLabel: string; // vazio quando o provedor não informa tempo
  content: string;
  source: TranscriptSource;
  status?: TranscriptSegmentStatus;
  provider?: TranscriptionProviderId;
  startMs?: number;
  endMs?: number;
  speakerId?: string;
  capturedAt?: string; // horário real conhecido de recebimento do segmento final
  /** Assinatura acústica compacta (20 floats normalizados, sem áudio bruto, irreversível). */
  voiceSignature?: number[];
  /** ID do SpeakerVoiceProfile vinculado quando o usuário confirmou o participante. */
  voiceProfileId?: string;
  /** Sugestão gerada por similaridade acústica (nunca aplicada automaticamente sem confirmação). */
  suggestedProfileId?: string;
  suggestedSpeakerName?: string;
  suggestedConfidence?: number; // 0..1
  orderIndex: number;
  createdAt: string;
  updatedAt: string;
}

/**
 * Padrão acústico reutilizável de um participante para reconhecer e sugerir
 * automaticamente o nome em futuros áudios. Armazena apenas um vetor numérico
 * normalizado (20 floats) — nenhum áudio bruto ou blob binário é salvo.
 */
export interface SpeakerVoiceProfile {
  id: string;
  personName: string;
  personEmail: string;
  personRole: string;
  personDepartment: string;
  embedding: number[];
  sampleCount: number;
  totalDurationSeconds: number;
  sourceProvider?: TranscriptionProviderId;
  lastMeetingId: string | null;
  lastMeetingTitle: string;
  createdAt: string;
  updatedAt: string;
}

export type MinutesApprovalStatus = 'draft' | 'approved';

export interface MeetingMinutes {
  id: string;
  meetingId: string;
  summary: string;
  decisions: string[];
  nextSteps: string[];
  openQuestions: string[];
  authoredBy: 'manual' | 'server_ai';
  modelUsed: string | null;
  approvalStatus?: MinutesApprovalStatus;
  approvedBy?: string;
  approvedRole?: string;
  approvedAt?: string | null;
  approvalNotes?: string;
  createdAt: string;
  updatedAt: string;
}

export function isMinutesApproved(minutes: MeetingMinutes | null | undefined): boolean {
  return minutes?.approvalStatus === 'approved';
}

export interface ActionItem {
  id: string;
  meetingId: string;
  participantId: string | null;
  assigneeName: string;
  title: string;
  description: string;
  dueDate: string | null; // YYYY-MM-DD
  priority: ActionItemPriority;
  status: ActionItemStatus;
  createdAt: string;
  updatedAt: string;
}

export interface CalendarEvent {
  id: string;
  meetingId: string | null;
  title: string;
  description: string;
  modality: MeetingModality;
  startAt: string; // ISO string
  endAt: string; // ISO string
  locationOrLink: string;
  status: CalendarEventStatus;
  createdAt: string;
  updatedAt: string;
}

/**
 * Preferências não sensíveis do provedor.
 * Nenhuma chave de API, token ou segredo é armazenado nesta entidade.
 */
export interface ProviderSettings {
  id: 'default';
  aiProvider: AiProviderMode;
  preferredModel: string;
  minutesModel: string;
  transcriptionProvider: TranscriptionProviderId;
  transcriptionModel: string;
  transcriptionLanguage: 'pt-BR';
  autoDetectLanguage: boolean;
  defaultLanguage: 'pt-BR';
  defaultModality: MeetingModality;
  confirmBeforeDelete: boolean;
  audioStoragePolicy: 'metadata_only_no_browser_audio';
  updatedAt: string;
}

export interface WorkspaceSnapshot {
  meetings: Meeting[];
  participants: Participant[];
  recordingFiles: RecordingFile[];
  transcriptSegments: TranscriptSegment[];
  meetingMinutes: MeetingMinutes[];
  actionItems: ActionItem[];
  calendarEvents: CalendarEvent[];
  voiceProfiles: SpeakerVoiceProfile[];
  providerSettings: ProviderSettings;
}

export const MODALITY_LABELS: Record<MeetingModality, string> = {
  in_person: 'Presencial',
  online: 'Online',
  recording_import: 'Importação de gravação',
};

export const MEETING_STATUS_LABELS: Record<MeetingStatus, string> = {
  draft: 'Rascunho',
  scheduled: 'Agendada',
  in_progress: 'Em andamento',
  paused: 'Pausada',
  completed: 'Encerrada',
  cancelled: 'Cancelada',
};

export const ACTION_STATUS_LABELS: Record<ActionItemStatus, string> = {
  pending: 'Pendente',
  in_progress: 'Em execução',
  completed: 'Concluída',
  blocked: 'Bloqueada',
};

export const ACTION_PRIORITY_LABELS: Record<ActionItemPriority, string> = {
  low: 'Baixa',
  medium: 'Média',
  high: 'Alta',
};

export const CALENDAR_STATUS_LABELS: Record<CalendarEventStatus, string> = {
  scheduled: 'Agendado',
  completed: 'Realizado',
  cancelled: 'Cancelado',
};

export const MINUTES_APPROVAL_LABELS: Record<MinutesApprovalStatus, string> = {
  draft: 'MINUTA — não aprovada',
  approved: 'Aprovada',
};

export const RECORDING_STATUS_LABELS: Record<RecordingUploadStatus, string> = {
  metadata_only: 'Somente metadados (sem áudio no navegador)',
  awaiting_server_pipeline: 'Aguardando envio para transcrição',
  uploading: 'Enviando arquivo...',
  transcribing: 'Transcrevendo áudio...',
  transcribed: 'Transcrito (áudio não armazenado)',
  error: 'Erro na transcrição',
};

export const DEFAULT_PROVIDER_SETTINGS: ProviderSettings = {
  id: 'default',
  aiProvider: 'gemini_server',
  preferredModel: 'gemini-4-hydrogen',
  minutesModel: 'gemini-4-hydrogen',
  transcriptionProvider: DEFAULT_TRANSCRIPTION_PROVIDER_ID,
  transcriptionModel: DEFAULT_TRANSCRIPTION_MODEL,
  transcriptionLanguage: 'pt-BR',
  autoDetectLanguage: false,
  defaultLanguage: 'pt-BR',
  defaultModality: 'online',
  confirmBeforeDelete: true,
  audioStoragePolicy: 'metadata_only_no_browser_audio',
  updatedAt: new Date(0).toISOString(),
};

export function createId(): string {
  if (typeof crypto !== 'undefined' && typeof crypto.randomUUID === 'function') {
    return crypto.randomUUID();
  }
  return `id-${Date.now()}-${Math.random().toString(36).slice(2, 10)}`;
}

export function sanitizeExternalUrl(raw: string): string | null {
  const trimmed = raw.trim();
  if (!trimmed) return null;
  try {
    const parsed = new URL(trimmed);
    if (parsed.protocol === 'http:' || parsed.protocol === 'https:') {
      return parsed.toString();
    }
    return null;
  } catch {
    return null;
  }
}

export function formatDateTimePtBr(iso: string | null | undefined): string {
  if (!iso) return '—';
  const date = new Date(iso);
  if (Number.isNaN(date.getTime())) return '—';
  return new Intl.DateTimeFormat('pt-BR', {
    day: '2-digit',
    month: '2-digit',
    year: 'numeric',
    hour: '2-digit',
    minute: '2-digit',
  }).format(date);
}

export function formatDatePtBr(dateOrIso: string | null | undefined): string {
  if (!dateOrIso) return '—';
  // Handle YYYY-MM-DD cleanly without timezone shift
  if (/^\d{4}-\d{2}-\d{2}$/.test(dateOrIso)) {
    const [y, m, d] = dateOrIso.split('-');
    return `${d}/${m}/${y}`;
  }
  const date = new Date(dateOrIso);
  if (Number.isNaN(date.getTime())) return '—';
  return new Intl.DateTimeFormat('pt-BR', {
    day: '2-digit',
    month: '2-digit',
    year: 'numeric',
  }).format(date);
}

export function formatDuration(seconds: number): string {
  const safe = Math.max(0, Math.floor(seconds));
  const h = Math.floor(safe / 3600);
  const m = Math.floor((safe % 3600) / 60);
  const s = safe % 60;
  const pad = (n: number) => String(n).padStart(2, '0');
  return `${pad(h)}:${pad(m)}:${pad(s)}`;
}

export function formatFileSize(bytes: number): string {
  if (!Number.isFinite(bytes) || bytes < 0) return '0 B';
  if (bytes < 1024) return `${bytes} B`;
  const kb = bytes / 1024;
  if (kb < 1024) return `${kb.toFixed(1)} KB`;
  const mb = kb / 1024;
  if (mb < 1024) return `${mb.toFixed(1)} MB`;
  return `${(mb / 1024).toFixed(2)} GB`;
}

export function toLocalDateTimeInputValue(date: Date = new Date()): string {
  const pad = (n: number) => String(n).padStart(2, '0');
  return `${date.getFullYear()}-${pad(date.getMonth() + 1)}-${pad(date.getDate())}T${pad(
    date.getHours(),
  )}:${pad(date.getMinutes())}`;
}
