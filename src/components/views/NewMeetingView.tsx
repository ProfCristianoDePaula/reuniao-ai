import React, { useEffect, useMemo, useRef, useState } from 'react';
import {
  AlertTriangle,
  Check,
  CheckCircle2,
  FileAudio,
  Layers,
  Loader2,
  Mic,
  MicOff,
  MonitorSpeaker,
  Pause,
  Pencil,
  Play,
  Plus,
  RotateCcw,
  Save,
  Settings,
  Square,
  Trash2,
  Upload,
  UserCheck,
  UserPlus,
  X,
} from 'lucide-react';
import {
  CalendarEvent,
  createId,
  formatDateTimePtBr,
  formatDuration,
  formatFileSize,
  Meeting,
  MeetingModality,
  MeetingStatus,
  MODALITY_LABELS,
  Participant,
  ProviderSettings,
  RECORDING_STATUS_LABELS,
  RecordingFile,
  RecordingUploadStatus,
  SpeakerVoiceProfile,
  toLocalDateTimeInputValue,
  TranscriptGap,
  TranscriptionConsentRecord,
  TranscriptSegment,
  TranscriptSource,
} from '../../models/entities';
import { aiService } from '../../services/aiService';
import {
  buildUpdatedVoiceProfile,
  extractSegmentVoiceSignaturesFromFile,
  findExistingVoiceProfile,
  matchVoiceSignature,
} from '../../services/voiceProfileService';
import {
  getProviderDescriptor,
  NormalizedTranscriptSegment,
  TRANSCRIPTION_STATUS_LABELS,
  TranscriptionProviderId,
  TranscriptionProviderRuntimeState,
  TranscriptionProviderStatus,
} from '../../models/transcription';
import {
  AudioCaptureHandle,
  AudioSourceMode,
  startAudioCapture,
} from '../../services/transcription/audioCapture';
import { createTranscriptionProvider } from '../../services/transcription/factory';
import {
  formatReliableDiarizationLabel,
  ITranscriptionProvider,
  TranscriptionConnectionState,
} from '../../services/transcription/types';
import { NoticeBox, TranscriptionStatusText } from '../ui/Common';
import { ConsentModal } from '../ui/ConsentModal';
import { LinkSpeakerModal, LinkSpeakerModalResult } from '../ui/LinkSpeakerModal';

interface DraftParticipant {
  tempId: string;
  name: string;
  role: string;
  email: string;
  department: string;
}

interface DraftRecordingMeta {
  tempId: string;
  fileName: string;
  mimeType: string;
  sizeBytes: number;
  lastModifiedIso: string | null;
  durationSeconds: number | null;
  uploadStatus: RecordingUploadStatus;
  segmentsCount: number;
  errorMessage?: string;
  notes: string;
}

interface DraftSegment {
  tempId: string;
  speakerName: string;
  participantTempId: string | null;
  timestampLabel: string;
  content: string;
  source: TranscriptSource;
  status: 'partial' | 'final';
  provider?: TranscriptionProviderId;
  startMs?: number;
  endMs?: number;
  speakerId?: string;
  capturedAt?: string;
  voiceSignature?: number[];
  voiceProfileId?: string;
  suggestedProfileId?: string;
  suggestedSpeakerName?: string;
  suggestedConfidence?: number;
}

type SessionState = 'idle' | 'connecting' | 'running' | 'paused' | 'finalizing' | 'ended';
type CaptureMode = 'live_audio' | 'manual_only';

interface NewMeetingViewProps {
  providerSettings: ProviderSettings;
  voiceProfiles: SpeakerVoiceProfile[];
  activeProviderRuntime: TranscriptionProviderRuntimeState | null;
  onOpenTranscriptionSettings: () => void;
  onSaveVoiceProfile: (profile: SpeakerVoiceProfile) => Promise<void>;
  onSaveBundle: (bundle: {
    meeting: Meeting;
    participants: Participant[];
    recordingFiles: RecordingFile[];
    transcriptSegments: TranscriptSegment[];
    calendarEvent: CalendarEvent | null;
  }) => Promise<void>;
  onCreatedNavigate: (meetingId: string) => void;
}

const ACCEPTED_MEDIA_TYPES =
  'audio/*,video/*,.mp3,.wav,.m4a,.ogg,.webm,.mp4,.mov,.mkv';

function formatOptionalMs(ms?: number): string {
  if (typeof ms !== 'number' || !Number.isFinite(ms) || ms < 0) return '';
  return formatDuration(Math.floor(ms / 1000));
}

function formatClockTime(iso?: string): string {
  if (!iso) return '';
  const d = new Date(iso);
  if (Number.isNaN(d.getTime())) return '';
  return new Intl.DateTimeFormat('pt-BR', {
    hour: '2-digit',
    minute: '2-digit',
    second: '2-digit',
  }).format(d);
}

export function NewMeetingView({
  providerSettings,
  voiceProfiles,
  activeProviderRuntime,
  onOpenTranscriptionSettings,
  onSaveVoiceProfile,
  onSaveBundle,
  onCreatedNavigate,
}: NewMeetingViewProps) {
  // Stable ID allocated upfront so live NormalizedTranscriptSegments carry the real meetingId
  const draftMeetingIdRef = useRef<string>(createId());

  // Basic meeting fields
  const [title, setTitle] = useState('');
  const [objective, setObjective] = useState('');
  const [agenda, setAgenda] = useState('');
  const [modality, setModality] = useState<MeetingModality>(providerSettings.defaultModality);
  const [scheduledAt, setScheduledAt] = useState(() => toLocalDateTimeInputValue());
  const [locationOrLink, setLocationOrLink] = useState('');
  const [notes, setNotes] = useState('');
  const [addToAgenda, setAddToAgenda] = useState(true);

  // Manual participants
  const [participants, setParticipants] = useState<DraftParticipant[]>([]);
  const [pName, setPName] = useState('');
  const [pRole, setPRole] = useState('');
  const [pEmail, setPEmail] = useState('');
  const [pDept, setPDept] = useState('');

  // Recording metadata (independent workflow Etapa 03B; File refs ficam apenas em RAM para upload)
  const [recordings, setRecordings] = useState<DraftRecordingMeta[]>([]);
  const [isDragging, setIsDragging] = useState(false);
  const pendingFilesMapRef = useRef<Map<string, File>>(new Map());
  const [uploadConsentOpen, setUploadConsentOpen] = useState(false);
  const [uploadConsentQueue, setUploadConsentQueue] = useState<string[]>([]);
  const [linkingSegId, setLinkingSegId] = useState<string | null>(null);
  const fileInputRef = useRef<HTMLInputElement | null>(null);

  // Transcription session state machine (NEVER auto-starts)
  const providerDesc = getProviderDescriptor(providerSettings.transcriptionProvider);
  const [captureMode, setCaptureMode] = useState<CaptureMode>('live_audio');
  const [sourceMode, setSourceMode] = useState<AudioSourceMode>('mic');
  const [consentOpen, setConsentOpen] = useState(false);
  const [consentRecord, setConsentRecord] = useState<TranscriptionConsentRecord | null>(null);

  const [sessionState, setSessionState] = useState<SessionState>('idle');
  const [connectionState, setConnectionState] = useState<TranscriptionConnectionState>('idle');
  const [audioEngine, setAudioEngine] = useState<'AudioWorklet' | 'ScriptProcessor' | null>(null);
  const [audioLevel, setAudioLevel] = useState(0); // 0..1 real RMS
  const [liveStatusOverride, setLiveStatusOverride] = useState<TranscriptionProviderStatus | null>(
    null,
  );
  const [liveError, setLiveError] = useState<string | null>(null);
  const [elapsedSeconds, setElapsedSeconds] = useState(0);
  const [startedAtIso, setStartedAtIso] = useState<string | null>(null);
  const [endedAtIso, setEndedAtIso] = useState<string | null>(null);

  // Gaps & segments
  const [gaps, setGaps] = useState<TranscriptGap[]>([]);
  const activePauseGapIdRef = useRef<string | null>(null);
  const [partialSegment, setPartialSegment] = useState<NormalizedTranscriptSegment | null>(null);
  const [segments, setSegments] = useState<DraftSegment[]>([]);

  // Inline segment editing
  const [editingSegId, setEditingSegId] = useState<string | null>(null);
  const [editingSegText, setEditingSegText] = useState('');
  const [editingSegSpeaker, setEditingSegSpeaker] = useState('');

  // Manual segment entry
  const [segSpeaker, setSegSpeaker] = useState('');
  const [segParticipantId, setSegParticipantId] = useState<string>('');
  const [segContent, setSegContent] = useState('');

  // Live capture handles kept in refs to avoid stale closures in audio callbacks
  const providerRef = useRef<ITranscriptionProvider | null>(null);
  const captureRef = useRef<AudioCaptureHandle | null>(null);
  const unsubRefs = useRef<Array<() => void>>([]);
  const lastLevelPaintRef = useRef<number>(0);

  const [errorMsg, setErrorMsg] = useState<string | null>(null);
  const [saving, setSaving] = useState(false);

  // Deterministic "Falante 1 / Falante 2" map strictly when provider emits reliable speakerId
  const speakerLabelById = useMemo(() => {
    const order = new Map<string, number>();
    const labels = new Map<string, string>();
    for (const seg of segments) {
      if (seg.speakerId && !labels.has(seg.speakerId)) {
        labels.set(seg.speakerId, formatReliableDiarizationLabel(seg.speakerId, order));
      }
    }
    return labels;
  }, [segments]);

  const clearSubscriptions = () => {
    for (const unsub of unsubRefs.current) {
      try {
        unsub();
      } catch {
        // Ignore
      }
    }
    unsubRefs.current = [];
  };

  const stopAudioTracksOnly = async () => {
    const cap = captureRef.current;
    captureRef.current = null;
    if (cap) {
      await cap.stop();
    }
    setAudioLevel(0);
    setAudioEngine(null);
  };

  const teardownLiveSession = async (gracefulFinalize: boolean) => {
    // 1. Always stop microphone / tab tracks first so no more audio enters
    await stopAudioTracksOnly();

    // 2. Finalize protocol (send end_stream and wait bounded window for final transcripts)
    const prov = providerRef.current;
    providerRef.current = null;
    if (prov) {
      if (gracefulFinalize) {
        await prov.stop();
      } else {
        await prov.stop();
      }
    }

    // 3. Remove listeners and discard temporary partial (never duplicate as final)
    clearSubscriptions();
    setPartialSegment(null);
    setConnectionState('closed');
  };

  useEffect(() => {
    return () => {
      void stopAudioTracksOnly();
      const prov = providerRef.current;
      providerRef.current = null;
      if (prov) {
        void prov.stop();
      }
      clearSubscriptions();
    };
  }, []);

  useEffect(() => {
    if (sessionState !== 'running') return;
    const interval = window.setInterval(() => {
      setElapsedSeconds((prev) => prev + 1);
    }, 1000);
    return () => window.clearInterval(interval);
  }, [sessionState]);

  const effectiveProviderStatus: TranscriptionProviderStatus =
    sessionState === 'connecting' || connectionState === 'reconnecting'
      ? 'connecting'
      : liveStatusOverride ??
        activeProviderRuntime?.status ??
        (providerDesc.implemented ? 'not_configured' : 'unavailable');

  const handleAddParticipant = () => {
    const trimmed = pName.trim();
    if (!trimmed) {
      setErrorMsg('Informe o nome do participante antes de adicioná-lo.');
      return;
    }
    setErrorMsg(null);
    setParticipants((prev) => [
      ...prev,
      {
        tempId: createId(),
        name: trimmed,
        role: pRole.trim(),
        email: pEmail.trim(),
        department: pDept.trim(),
      },
    ]);
    setPName('');
    setPRole('');
    setPEmail('');
    setPDept('');
  };

  const handleRemoveParticipant = (tempId: string) => {
    setParticipants((prev) => prev.filter((p) => p.tempId !== tempId));
    if (segParticipantId === tempId) {
      setSegParticipantId('');
    }
  };

  const transcribeQueuedRecording = async (tempId: string) => {
    const file = pendingFilesMapRef.current.get(tempId);
    if (!file) {
      setRecordings((prev) =>
        prev.map((item) =>
          item.tempId === tempId
            ? {
                ...item,
                uploadStatus: 'error',
                errorMessage: 'Arquivo não está mais em memória. Selecione novamente para transcrever.',
              }
            : item,
        ),
      );
      return;
    }

    setRecordings((prev) =>
      prev.map((item) =>
        item.tempId === tempId
          ? { ...item, uploadStatus: 'transcribing', errorMessage: undefined }
          : item,
      ),
    );

    try {
      const result = await aiService.uploadAndTranscribeRecording({
        file,
        provider: providerDesc.id,
        language: providerSettings.transcriptionLanguage || 'pt-BR',
        autoDetectLanguage: providerSettings.autoDetectLanguage,
        meetingId: draftMeetingIdRef.current,
      });

      // Extrai assinaturas acústicas leves (20 floats) em memória enquanto o File ainda está em RAM
      const preparedIds = result.segments.map((seg) => ({
        id: seg.id || createId(),
        startMs: seg.startMs,
        endMs: seg.endMs,
        speakerId: seg.speakerId,
      }));
      const signatureMap = await extractSegmentVoiceSignaturesFromFile(file, preparedIds);

      const speakerMap = new Map<string, number>();
      const nextSegments: DraftSegment[] = result.segments.map((seg, idx) => {
        const segId = preparedIds[idx].id;
        const speakerLabel = seg.speakerId
          ? formatReliableDiarizationLabel(seg.speakerId, speakerMap)
          : '';
        const sig = signatureMap.get(segId);
        const match = matchVoiceSignature(sig, voiceProfiles);
        return {
          tempId: segId,
          speakerName: speakerLabel,
          participantTempId: null,
          timestampLabel: formatOptionalMs(seg.startMs),
          content: seg.text,
          source: 'uploaded_recording',
          status: 'final',
          provider: result.provider,
          startMs: seg.startMs,
          endMs: seg.endMs,
          speakerId: seg.speakerId,
          capturedAt: result.transcribedAt,
          ...(sig ? { voiceSignature: sig } : {}),
          ...(match
            ? {
                suggestedProfileId: match.profile.id,
                suggestedSpeakerName: match.profile.personName,
                suggestedConfidence: match.confidence,
              }
            : {}),
        };
      });

      if (nextSegments.length > 0) {
        setSegments((prev) => [...prev, ...nextSegments]);
      }

      if (typeof result.durationSeconds === 'number' && result.durationSeconds > 0) {
        setElapsedSeconds((prev) => (prev === 0 ? result.durationSeconds! : prev));
      }

      pendingFilesMapRef.current.delete(tempId);

      const summaryNote =
        nextSegments.length > 0
          ? `Transcrito via ${providerDesc.name} (${result.model}) — ${nextSegments.length} ${
              nextSegments.length === 1 ? 'trecho' : 'trechos'
            }. Áudio bruto não armazenado.`
          : `Processado via ${providerDesc.name} (${result.model}) sem fala inteligível detectada. Áudio bruto não armazenado.`;

      setRecordings((prev) =>
        prev.map((item) =>
          item.tempId === tempId
            ? {
                ...item,
                mimeType: result.mimeType || item.mimeType,
                durationSeconds: result.durationSeconds,
                uploadStatus: 'transcribed',
                segmentsCount: nextSegments.length,
                errorMessage: undefined,
                notes: summaryNote,
              }
            : item,
        ),
      );
    } catch (err: unknown) {
      const message =
        err instanceof Error ? err.message : 'Falha ao enviar ou transcrever o arquivo.';
      setRecordings((prev) =>
        prev.map((item) =>
          item.tempId === tempId
            ? {
                ...item,
                uploadStatus: 'error',
                errorMessage: message,
                notes: `Falha na transcrição: ${message}`,
              }
            : item,
        ),
      );
    }
  };

  const runUploadQueue = async (ids: string[]) => {
    for (const id of ids) {
      await transcribeQueuedRecording(id);
    }
  };

  const registerFileMetadata = (fileList: FileList | null) => {
    if (!fileList || fileList.length === 0) return;
    const next: DraftRecordingMeta[] = [];
    const newIds: string[] = [];
    for (let i = 0; i < fileList.length; i += 1) {
      const f = fileList.item(i);
      if (!f) continue;
      const tempId = createId();
      pendingFilesMapRef.current.set(tempId, f);
      newIds.push(tempId);
      next.push({
        tempId,
        fileName: f.name,
        mimeType: f.type || 'application/octet-stream',
        sizeBytes: f.size,
        lastModifiedIso: f.lastModified ? new Date(f.lastModified).toISOString() : null,
        durationSeconds: null,
        uploadStatus: 'awaiting_server_pipeline',
        segmentsCount: 0,
        notes: 'Aguardando confirmação para envio e transcrição em memória.',
      });
    }
    if (next.length === 0) return;

    setRecordings((prev) => [...prev, ...next]);
    if (fileInputRef.current) {
      fileInputRef.current.value = '';
    }

    // Se o consentimento já foi confirmado para este provedor nesta sessão, transcreve imediatamente
    if (consentRecord && consentRecord.providerId === providerDesc.id) {
      void runUploadQueue(newIds);
    } else {
      setUploadConsentQueue((prev) => [...prev, ...newIds]);
      setUploadConsentOpen(true);
    }
  };

  const handleConfirmUploadConsent = () => {
    const queued = [...uploadConsentQueue];
    setUploadConsentQueue([]);
    setUploadConsentOpen(false);
    setConsentRecord({
      providerId: providerDesc.id,
      providerName: `${providerDesc.vendor} — ${providerDesc.name}`,
      model: providerDesc.id === 'gemini_live' ? 'gemini-3.5-transcribe' : providerDesc.model,
      confirmedAt: new Date().toISOString(),
      participantsAuthorized: true,
    });
    if (queued.length > 0) {
      void runUploadQueue(queued);
    }
  };

  const handleRequestTranscribeSingle = (tempId: string) => {
    if (consentRecord && consentRecord.providerId === providerDesc.id) {
      void transcribeQueuedRecording(tempId);
    } else {
      setUploadConsentQueue([tempId]);
      setUploadConsentOpen(true);
    }
  };

  const handleConfirmLinkSpeaker = async (
    targetSeg: DraftSegment,
    choice: LinkSpeakerModalResult,
  ) => {
    setLinkingSegId(null);

    let resolvedParticipantTempId = choice.participantId;
    if (!resolvedParticipantTempId && choice.addToMeetingParticipants) {
      const existingP = participants.find(
        (p) =>
          (choice.personEmail &&
            p.email.trim().toLowerCase() === choice.personEmail.trim().toLowerCase()) ||
          p.name.trim().toLowerCase() === choice.personName.trim().toLowerCase(),
      );
      if (existingP) {
        resolvedParticipantTempId = existingP.tempId;
      } else {
        const newTempId = createId();
        setParticipants((prev) => [
          ...prev,
          {
            tempId: newTempId,
            name: choice.personName,
            role: choice.personRole,
            email: choice.personEmail,
            department: choice.personDepartment,
          },
        ]);
        resolvedParticipantTempId = newTempId;
      }
    }

    const matchesTarget = (s: DraftSegment) =>
      s.tempId === targetSeg.tempId ||
      Boolean(
        choice.applyToSameSpeakerId && targetSeg.speakerId && s.speakerId === targetSeg.speakerId,
      );

    const affected = segments.filter(matchesTarget);
    let savedProfileId: string | undefined;

    if (choice.saveVoicePattern) {
      const sigs = affected
        .map((s) => s.voiceSignature)
        .filter((sig): sig is number[] => Array.isArray(sig) && sig.length > 0);
      if (sigs.length > 0) {
        const durationSec = affected.reduce((acc, s) => {
          if (typeof s.startMs === 'number' && typeof s.endMs === 'number' && s.endMs > s.startMs) {
            return acc + (s.endMs - s.startMs) / 1000;
          }
          return acc;
        }, 0);
        const existingProfile = findExistingVoiceProfile(
          voiceProfiles,
          choice.personName,
          choice.personEmail,
        );
        const updatedProfile = buildUpdatedVoiceProfile({
          existing: existingProfile,
          personName: choice.personName,
          personEmail: choice.personEmail,
          personRole: choice.personRole,
          personDepartment: choice.personDepartment,
          newSignatures: sigs,
          addedDurationSeconds: durationSec,
          sourceProvider: targetSeg.provider,
          meetingId: draftMeetingIdRef.current,
          meetingTitle: title.trim() || 'Nova reunião',
        });
        if (updatedProfile) {
          savedProfileId = updatedProfile.id;
          await onSaveVoiceProfile(updatedProfile);
        }
      }
    }

    setSegments((prev) =>
      prev.map((s) =>
        matchesTarget(s)
          ? {
              ...s,
              speakerName: choice.personName,
              participantTempId: resolvedParticipantTempId,
              ...(savedProfileId ? { voiceProfileId: savedProfileId } : {}),
              suggestedProfileId: undefined,
              suggestedSpeakerName: undefined,
              suggestedConfidence: undefined,
            }
          : s,
      ),
    );
  };

  const handleAcceptSuggestion = async (seg: DraftSegment) => {
    if (!seg.suggestedSpeakerName) return;
    const profile = seg.suggestedProfileId
      ? voiceProfiles.find((vp) => vp.id === seg.suggestedProfileId) ?? null
      : null;
    const existingP = participants.find(
      (p) =>
        (profile?.personEmail &&
          p.email.trim().toLowerCase() === profile.personEmail.trim().toLowerCase()) ||
        p.name.trim().toLowerCase() === seg.suggestedSpeakerName!.trim().toLowerCase(),
    );
    await handleConfirmLinkSpeaker(seg, {
      mode: existingP ? 'existing' : profile ? 'profile' : 'new',
      participantId: existingP?.tempId ?? null,
      personName: profile?.personName ?? seg.suggestedSpeakerName,
      personEmail: profile?.personEmail ?? '',
      personRole: profile?.personRole ?? '',
      personDepartment: profile?.personDepartment ?? '',
      addToMeetingParticipants: !existingP,
      applyToSameSpeakerId: Boolean(seg.speakerId),
      saveVoicePattern: Boolean(seg.voiceSignature && seg.voiceSignature.length > 0),
    });
  };

  const handleDismissSuggestion = (seg: DraftSegment) => {
    setSegments((prev) =>
      prev.map((s) =>
        s.tempId === seg.tempId ||
        (seg.speakerId && s.speakerId === seg.speakerId && s.suggestedProfileId === seg.suggestedProfileId)
          ? {
              ...s,
              suggestedProfileId: undefined,
              suggestedSpeakerName: undefined,
              suggestedConfidence: undefined,
            }
          : s,
      ),
    );
  };

  const handleRequestStart = () => {
    setLiveError(null);
    if (captureMode === 'manual_only') {
      setStartedAtIso(new Date().toISOString());
      setEndedAtIso(null);
      setElapsedSeconds(0);
      setSessionState('running');
      return;
    }
    // Always require explicit consent confirmation before opening mic/tab capture
    setConsentOpen(true);
  };

  const handleConfirmConsentAndStart = async () => {
    setConsentOpen(false);
    setLiveError(null);
    setLiveStatusOverride(null);

    const confirmedAt = new Date().toISOString();
    setConsentRecord({
      providerId: providerDesc.id,
      providerName: `${providerDesc.vendor} — ${providerDesc.name}`,
      model: providerDesc.model,
      confirmedAt,
      participantsAuthorized: true,
    });

    // Live Strategy mode — strictly uses selected provider, NEVER switches automatically
    setSessionState('connecting');
    setConnectionState('connecting');
    const provider = createTranscriptionProvider(providerSettings.transcriptionProvider);
    providerRef.current = provider;

    const unsubs: Array<() => void> = [];

    unsubs.push(
      provider.onResult((seg) => {
        if (seg.status === 'partial') {
          setPartialSegment(seg);
          return;
        }
        setPartialSegment(null);
        const knownReceivedIso = new Date().toISOString();
        setSegments((prev) => {
          // Extra UI safety against duplicate IDs
          if (prev.some((existing) => existing.tempId === seg.id)) {
            return prev.map((existing) =>
              existing.tempId === seg.id
                ? {
                    ...existing,
                    content: seg.text,
                    status: 'final',
                    capturedAt: knownReceivedIso,
                  }
                : existing,
            );
          }
          // NEVER invent startMs, endMs or speaker names
          return [
            ...prev,
            {
              tempId: seg.id,
              speakerName: '',
              participantTempId: null,
              timestampLabel: formatOptionalMs(seg.startMs),
              content: seg.text,
              source: 'live_transcription',
              status: 'final',
              provider: seg.provider,
              capturedAt: knownReceivedIso,
              ...(typeof seg.startMs === 'number' ? { startMs: seg.startMs } : {}),
              ...(typeof seg.endMs === 'number' ? { endMs: seg.endMs } : {}),
              ...(seg.speakerId ? { speakerId: seg.speakerId } : {}),
            },
          ];
        });
      }),
    );

    unsubs.push(
      provider.onError((err) => {
        setLiveStatusOverride(err.status);
        setLiveError(err.message);
        if (err.fatal) {
          void stopAudioTracksOnly();
          setEndedAtIso(new Date().toISOString());
          setSessionState('ended');
        }
      }),
    );

    if (provider.onGap) {
      unsubs.push(
        provider.onGap((gapEv) => {
          if (gapEv.kind === 'reconnected') {
            setGaps((prev) => {
              const lastIdx = [...prev]
                .reverse()
                .findIndex((g) => g.kind === 'connection_lost' && !g.endedAt);
              if (lastIdx === -1) return prev;
              const realIdx = prev.length - 1 - lastIdx;
              return prev.map((g, i) =>
                i === realIdx ? { ...g, endedAt: gapEv.timestamp, reason: gapEv.message } : g,
              );
            });
            return;
          }
          const gapKind: TranscriptGap['kind'] = gapEv.kind;
          setGaps((prev) => [
            ...prev,
            {
              id: createId(),
              startedAt: gapEv.timestamp,
              reason: gapEv.message,
              kind: gapKind,
            },
          ]);
        }),
      );
    }

    if (provider.onConnectionState) {
      unsubs.push(
        provider.onConnectionState((st) => {
          setConnectionState(st);
        }),
      );
    }

    unsubRefs.current = unsubs;

    try {
      // Request audio tracks via user gesture first (mic / tab / both)
      const cap = await startAudioCapture(sourceMode, {
        onChunkBase64: (pcmBase64) => {
          providerRef.current?.sendAudio(pcmBase64);
        },
        onLevel: (rms) => {
          const now = performance.now();
          if (now - lastLevelPaintRef.current >= 55 || rms === 0) {
            lastLevelPaintRef.current = now;
            setAudioLevel(rms);
          }
        },
        onSourceEnded: (_src, reason) => {
          setGaps((prev) => [
            ...prev,
            {
              id: createId(),
              startedAt: new Date().toISOString(),
              reason,
              kind: 'source_ended',
            },
          ]);
          setLiveError(`${reason} A sessão será finalizada preservando os trechos confirmados.`);
          void handleEndSession();
        },
      });
      captureRef.current = cap;
      setAudioEngine(cap.engine);

      // Pause audio emission until WebSocket Live session confirms ready
      cap.pause();

      await provider.start({
        meetingId: draftMeetingIdRef.current,
        language: 'pt-BR',
        autoDetectLanguage: providerDesc.supportsAutoDetect
          ? providerSettings.autoDetectLanguage
          : false,
      });

      cap.resume();
      setLiveStatusOverride('ready');
      setStartedAtIso(new Date().toISOString());
      setEndedAtIso(null);
      setElapsedSeconds(0);
      setSessionState('running');
    } catch (err) {
      await teardownLiveSession(false);
      setSessionState('idle');
      setConnectionState('idle');
      const msg =
        err instanceof Error
          ? err.message
          : 'Não foi possível iniciar a transcrição em tempo real.';
      setLiveError(msg);
    }
  };

  const handlePauseSession = () => {
    if (sessionState !== 'running') return;
    captureRef.current?.pause();
    void providerRef.current?.pause();
    setAudioLevel(0);
    setSessionState('paused');

    if (captureMode === 'live_audio') {
      const gapId = createId();
      activePauseGapIdRef.current = gapId;
      setGaps((prev) => [
        ...prev,
        {
          id: gapId,
          startedAt: new Date().toISOString(),
          reason: 'Envio de áudio pausado manualmente pelo usuário.',
          kind: 'pause',
        },
      ]);
    }
  };

  const handleResumeSession = () => {
    if (sessionState !== 'paused') return;
    if (activePauseGapIdRef.current) {
      const targetId = activePauseGapIdRef.current;
      activePauseGapIdRef.current = null;
      const resumedAt = new Date().toISOString();
      setGaps((prev) =>
        prev.map((g) => (g.id === targetId ? { ...g, endedAt: resumedAt } : g)),
      );
    }
    void providerRef.current?.resume();
    captureRef.current?.resume();
    setSessionState('running');
  };

  const handleEndSession = async () => {
    if (
      sessionState !== 'running' &&
      sessionState !== 'paused' &&
      sessionState !== 'connecting'
    ) {
      return;
    }
    if (activePauseGapIdRef.current) {
      const targetId = activePauseGapIdRef.current;
      activePauseGapIdRef.current = null;
      setGaps((prev) =>
        prev.map((g) =>
          g.id === targetId ? { ...g, endedAt: new Date().toISOString() } : g,
        ),
      );
    }

    if (captureMode === 'live_audio' && providerRef.current) {
      setSessionState('finalizing');
      await teardownLiveSession(true);
    } else {
      await stopAudioTracksOnly();
    }
    setEndedAtIso(new Date().toISOString());
    setSessionState('ended');
  };

  const handleResetSession = async () => {
    await teardownLiveSession(false);
    setSessionState('idle');
    setConnectionState('idle');
    setElapsedSeconds(0);
    setStartedAtIso(null);
    setEndedAtIso(null);
    setLiveError(null);
    setAudioLevel(0);
  };

  const handleAddSegment = () => {
    const content = segContent.trim();
    if (!content) return;
    const matchedParticipant = participants.find((p) => p.tempId === segParticipantId);
    const speakerName = matchedParticipant?.name || segSpeaker.trim();
    setSegments((prev) => [
      ...prev,
      {
        tempId: createId(),
        speakerName,
        participantTempId: matchedParticipant ? matchedParticipant.tempId : null,
        timestampLabel: elapsedSeconds > 0 ? formatDuration(elapsedSeconds) : '',
        content,
        source: 'manual',
        status: 'final',
        capturedAt: new Date().toISOString(),
      },
    ]);
    setSegContent('');
  };

  const startEditSegment = (seg: DraftSegment) => {
    setEditingSegId(seg.tempId);
    setEditingSegText(seg.content);
    setEditingSegSpeaker(seg.speakerName);
  };

  const saveEditSegment = () => {
    if (!editingSegId) return;
    const clean = editingSegText.trim();
    if (!clean) return;
    setSegments((prev) =>
      prev.map((s) =>
        s.tempId === editingSegId
          ? { ...s, content: clean, speakerName: editingSegSpeaker.trim() }
          : s,
      ),
    );
    setEditingSegId(null);
    setEditingSegText('');
    setEditingSegSpeaker('');
  };

  const resolveMeetingStatus = (explicitDraft: boolean): MeetingStatus => {
    if (explicitDraft) return 'draft';
    if (sessionState === 'ended') return 'completed';
    if (sessionState === 'running' || sessionState === 'connecting' || sessionState === 'finalizing') {
      return 'in_progress';
    }
    if (sessionState === 'paused') return 'paused';
    const parsedDate = new Date(scheduledAt);
    if (!Number.isNaN(parsedDate.getTime()) && parsedDate.getTime() > Date.now()) {
      return 'scheduled';
    }
    return 'draft';
  };

  const handleSubmit = async (explicitDraft = false) => {
    const cleanTitle = title.trim();
    if (!cleanTitle) {
      setErrorMsg('Informe o título da reunião para salvar.');
      return;
    }
    const parsedSchedule = new Date(scheduledAt);
    if (Number.isNaN(parsedSchedule.getTime())) {
      setErrorMsg('Informe uma data e hora válidas para a reunião.');
      return;
    }

    setErrorMsg(null);
    setSaving(true);

    try {
      if (
        sessionState === 'running' ||
        sessionState === 'paused' ||
        sessionState === 'connecting'
      ) {
        await teardownLiveSession(true);
      }

      const nowIso = new Date().toISOString();
      const meetingId = draftMeetingIdRef.current;

      const meeting: Meeting = {
        id: meetingId,
        title: cleanTitle,
        objective: objective.trim(),
        agenda: agenda.trim(),
        modality,
        status: resolveMeetingStatus(explicitDraft),
        scheduledAt: parsedSchedule.toISOString(),
        startedAt: startedAtIso,
        endedAt: endedAtIso,
        durationSeconds: elapsedSeconds,
        locationOrLink: locationOrLink.trim(),
        notes: notes.trim(),
        ...(consentRecord ? { consentRecord } : {}),
        ...(gaps.length > 0 ? { transcriptGaps: gaps } : {}),
        createdAt: nowIso,
        updatedAt: nowIso,
      };

      const idMap = new Map<string, string>();
      const participantEntities: Participant[] = participants.map((p) => {
        const realId = createId();
        idMap.set(p.tempId, realId);
        return {
          id: realId,
          meetingId,
          name: p.name,
          role: p.role,
          email: p.email,
          department: p.department,
          createdAt: nowIso,
        };
      });

      const recordingEntities: RecordingFile[] = recordings.map((r) => ({
        id: createId(),
        meetingId,
        fileName: r.fileName,
        mimeType: r.mimeType,
        sizeBytes: r.sizeBytes,
        durationSeconds: r.durationSeconds,
        lastModifiedIso: r.lastModifiedIso,
        uploadStatus:
          r.uploadStatus === 'uploading' || r.uploadStatus === 'transcribing'
            ? 'awaiting_server_pipeline'
            : r.uploadStatus,
        notes: r.notes || 'Apenas metadados registrados; áudio bruto não foi armazenado.',
        createdAt: nowIso,
      }));

      // Persiste SOMENTE segmentos finais com identificadores únicos e horários conhecidos
      const segmentEntities: TranscriptSegment[] = segments
        .filter((s) => s.status === 'final')
        .map((s, idx) => ({
          id: s.tempId,
          meetingId,
          participantId: s.participantTempId ? (idMap.get(s.participantTempId) ?? null) : null,
          speakerName: s.speakerName,
          timestampLabel: s.timestampLabel,
          content: s.content,
          source: s.source,
          status: 'final',
          ...(s.provider ? { provider: s.provider } : {}),
          ...(typeof s.startMs === 'number' ? { startMs: s.startMs } : {}),
          ...(typeof s.endMs === 'number' ? { endMs: s.endMs } : {}),
          ...(s.speakerId ? { speakerId: s.speakerId } : {}),
          ...(s.capturedAt ? { capturedAt: s.capturedAt } : {}),
          ...(s.voiceSignature ? { voiceSignature: s.voiceSignature } : {}),
          ...(s.voiceProfileId ? { voiceProfileId: s.voiceProfileId } : {}),
          ...(s.suggestedProfileId ? { suggestedProfileId: s.suggestedProfileId } : {}),
          ...(s.suggestedSpeakerName ? { suggestedSpeakerName: s.suggestedSpeakerName } : {}),
          ...(typeof s.suggestedConfidence === 'number'
            ? { suggestedConfidence: s.suggestedConfidence }
            : {}),
          orderIndex: idx,
          createdAt: s.capturedAt || nowIso,
          updatedAt: nowIso,
        }));

      let calendarEvent: CalendarEvent | null = null;
      if (addToAgenda) {
        const endDate = new Date(parsedSchedule.getTime() + Math.max(elapsedSeconds, 3600) * 1000);
        calendarEvent = {
          id: createId(),
          meetingId,
          title: cleanTitle,
          description: objective.trim(),
          modality,
          startAt: parsedSchedule.toISOString(),
          endAt: endDate.toISOString(),
          locationOrLink: locationOrLink.trim(),
          status: meeting.status === 'completed' ? 'completed' : 'scheduled',
          createdAt: nowIso,
          updatedAt: nowIso,
        };
      }

      await onSaveBundle({
        meeting,
        participants: participantEntities,
        recordingFiles: recordingEntities,
        transcriptSegments: segmentEntities,
        calendarEvent,
      });

      onCreatedNavigate(meetingId);
    } catch (err) {
      setErrorMsg(
        err instanceof Error ? err.message : 'Não foi possível salvar a reunião no momento.',
      );
    } finally {
      setSaving(false);
    }
  };

  const sessionStateLabel: Record<SessionState, string> = {
    idle: 'Aguardando início',
    connecting: 'Conectando',
    running:
      connectionState === 'reconnecting'
        ? 'Reconectando...'
        : captureMode === 'live_audio'
          ? 'Capturando áudio'
          : 'Sessão manual ativa',
    paused: 'Pausada (envio suspenso)',
    finalizing: 'Finalizando e aguardando trechos...',
    ended: 'Encerrada',
  };

  const isLiveLocked =
    sessionState === 'connecting' ||
    sessionState === 'running' ||
    sessionState === 'paused' ||
    sessionState === 'finalizing';

  const levelPercent = Math.round(Math.max(0, Math.min(1, audioLevel)) * 100);

  return (
    <div className="space-y-8">
      {/* Header */}
      <div className="flex flex-col sm:flex-row sm:items-end justify-between gap-4">
        <div>
          <h1 className="text-2xl sm:text-3xl font-semibold tracking-tight text-ink">
            Nova reunião
          </h1>
          <p className="mt-1 text-sm text-ink-secondary">
            Defina contexto, participantes, transcrição ao vivo autorizada ou importação de
            gravações.
          </p>
        </div>
        <div className="flex items-center gap-2.5 shrink-0">
          <button
            type="button"
            disabled={saving || sessionState === 'finalizing'}
            onClick={() => void handleSubmit(true)}
            className="px-4 py-2 rounded-md border border-line-strong text-sm font-medium text-ink-secondary hover:text-ink hover:bg-surface-hover disabled:opacity-50 whitespace-nowrap shrink-0 cursor-pointer"
          >
            Salvar rascunho
          </button>
          <button
            type="button"
            disabled={saving || sessionState === 'finalizing'}
            onClick={() => void handleSubmit(false)}
            className="px-4 py-2 rounded-md bg-accent hover:bg-accent-hover text-white text-sm font-medium inline-flex items-center gap-2 disabled:opacity-50 whitespace-nowrap shrink-0 cursor-pointer"
          >
            <Save className="w-4 h-4" aria-hidden="true" />
            {saving ? 'Salvando...' : 'Salvar reunião'}
          </button>
        </div>
      </div>

      {errorMsg && (
        <NoticeBox tone="error" title="Verifique os dados informados">
          {errorMsg}
        </NoticeBox>
      )}

      {/* Modality segmented selector */}
      <section aria-label="Modalidade da reunião" className="space-y-2.5">
        <label className="block text-sm font-medium text-ink">Modalidade</label>
        <div className="grid grid-cols-1 sm:grid-cols-3 gap-2 p-1 rounded-lg bg-surface border border-line">
          {(['in_person', 'online', 'recording_import'] as const).map((mod) => {
            const active = modality === mod;
            const hint =
              mod === 'in_person'
                ? 'Sala física ou encontro presencial'
                : mod === 'online'
                  ? 'Videoconferência com link externo'
                  : 'Modalidade independente (Etapa 03B)';
            return (
              <button
                key={mod}
                type="button"
                onClick={() => setModality(mod)}
                aria-pressed={active}
                className={`text-left px-4 py-3 rounded-md cursor-pointer ${
                  active
                    ? 'bg-accent-soft text-ink border border-accent/40'
                    : 'text-ink-secondary hover:text-ink hover:bg-surface-hover border border-transparent'
                }`}
              >
                <p className={`text-sm font-medium ${active ? 'text-accent-text' : 'text-ink'}`}>
                  {MODALITY_LABELS[mod]}
                </p>
                <p className="mt-0.5 text-xs text-ink-muted">{hint}</p>
              </button>
            );
          })}
        </div>
      </section>

      <div className="grid grid-cols-1 xl:grid-cols-12 gap-8 items-start">
        {/* Left column: Meeting metadata + participants */}
        <div className="xl:col-span-7 space-y-8">
          <section className="border border-line rounded-lg bg-surface p-6 space-y-5">
            <h2 className="text-base font-semibold text-ink">Dados da reunião</h2>

            <div className="space-y-1.5">
              <label htmlFor="m-title" className="block text-sm font-medium text-ink-secondary">
                Título <span className="text-danger">*</span>
              </label>
              <input
                id="m-title"
                type="text"
                value={title}
                onChange={(e) => setTitle(e.target.value)}
                placeholder="Ex.: Alinhamento semanal de produto"
                className="w-full rounded-md border border-line-strong bg-canvas px-3.5 py-2 text-sm text-ink placeholder:text-ink-muted"
                required
              />
            </div>

            <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
              <div className="space-y-1.5">
                <label htmlFor="m-date" className="block text-sm font-medium text-ink-secondary">
                  Data e hora <span className="text-danger">*</span>
                </label>
                <input
                  id="m-date"
                  type="datetime-local"
                  value={scheduledAt}
                  onChange={(e) => setScheduledAt(e.target.value)}
                  className="w-full rounded-md border border-line-strong bg-canvas px-3.5 py-2 text-sm font-mono tabular-nums text-ink"
                  required
                />
              </div>

              <div className="space-y-1.5">
                <label
                  htmlFor="m-location"
                  className="block text-sm font-medium text-ink-secondary"
                >
                  {modality === 'online'
                    ? 'Link da videoconferência'
                    : modality === 'in_person'
                      ? 'Sala / Local'
                      : 'Origem da gravação'}
                </label>
                <input
                  id="m-location"
                  type="text"
                  value={locationOrLink}
                  onChange={(e) => setLocationOrLink(e.target.value)}
                  placeholder={
                    modality === 'online'
                      ? 'https://...'
                      : modality === 'in_person'
                        ? 'Sala de reuniões B2'
                        : 'Ex.: Gravador corporativo / Pasta compartilhada'
                  }
                  className="w-full rounded-md border border-line-strong bg-canvas px-3.5 py-2 text-sm text-ink placeholder:text-ink-muted"
                />
              </div>
            </div>

            <div className="space-y-1.5">
              <label htmlFor="m-objective" className="block text-sm font-medium text-ink-secondary">
                Objetivo
              </label>
              <textarea
                id="m-objective"
                rows={2}
                value={objective}
                onChange={(e) => setObjective(e.target.value)}
                placeholder="Qual decisão ou resultado concreto se espera ao final desta reunião?"
                className="w-full rounded-md border border-line-strong bg-canvas px-3.5 py-2 text-sm text-ink placeholder:text-ink-muted resize-y"
              />
            </div>

            <div className="space-y-1.5">
              <label htmlFor="m-agenda" className="block text-sm font-medium text-ink-secondary">
                Pauta
              </label>
              <textarea
                id="m-agenda"
                rows={4}
                value={agenda}
                onChange={(e) => setAgenda(e.target.value)}
                placeholder="Liste os tópicos previstos (um por linha)."
                className="w-full rounded-md border border-line-strong bg-canvas px-3.5 py-2 text-sm text-ink placeholder:text-ink-muted resize-y"
              />
            </div>

            <div className="space-y-1.5">
              <label htmlFor="m-notes" className="block text-sm font-medium text-ink-secondary">
                Observações adicionais
              </label>
              <textarea
                id="m-notes"
                rows={2}
                value={notes}
                onChange={(e) => setNotes(e.target.value)}
                placeholder="Links de apoio, pré-requisitos ou contexto relevante."
                className="w-full rounded-md border border-line-strong bg-canvas px-3.5 py-2 text-sm text-ink placeholder:text-ink-muted resize-y"
              />
            </div>

            <label className="flex items-center gap-2.5 text-sm text-ink-secondary cursor-pointer select-none pt-1">
              <input
                type="checkbox"
                checked={addToAgenda}
                onChange={(e) => setAddToAgenda(e.target.checked)}
                className="h-4 w-4 rounded-xs accent-accent"
              />
              Criar compromisso vinculado automaticamente na Agenda
            </label>
          </section>

          {/* Manual participants */}
          <section className="border border-line rounded-lg bg-surface p-6 space-y-5">
            <div className="flex items-center justify-between gap-2">
              <h2 className="text-base font-semibold text-ink">Participantes</h2>
              <span className="text-xs font-mono tabular-nums text-ink-muted">
                {participants.length} informado{participants.length === 1 ? '' : 's'}
              </span>
            </div>

            <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
              <input
                type="text"
                value={pName}
                onChange={(e) => setPName(e.target.value)}
                placeholder="Nome completo *"
                aria-label="Nome do participante"
                className="rounded-md border border-line-strong bg-canvas px-3 py-2 text-sm text-ink placeholder:text-ink-muted"
              />
              <input
                type="text"
                value={pRole}
                onChange={(e) => setPRole(e.target.value)}
                placeholder="Cargo / Papel"
                aria-label="Cargo do participante"
                className="rounded-md border border-line-strong bg-canvas px-3 py-2 text-sm text-ink placeholder:text-ink-muted"
              />
              <input
                type="email"
                value={pEmail}
                onChange={(e) => setPEmail(e.target.value)}
                placeholder="E-mail (opcional)"
                aria-label="E-mail do participante"
                className="rounded-md border border-line-strong bg-canvas px-3 py-2 text-sm text-ink placeholder:text-ink-muted"
              />
              <div className="flex gap-2">
                <input
                  type="text"
                  value={pDept}
                  onChange={(e) => setPDept(e.target.value)}
                  placeholder="Área / Time"
                  aria-label="Área do participante"
                  className="flex-1 min-w-0 rounded-md border border-line-strong bg-canvas px-3 py-2 text-sm text-ink placeholder:text-ink-muted"
                />
                <button
                  type="button"
                  onClick={handleAddParticipant}
                  className="px-3.5 py-2 rounded-md border border-line-strong bg-surface-elevated hover:bg-surface-hover text-sm font-medium text-ink inline-flex items-center gap-1.5 whitespace-nowrap shrink-0 cursor-pointer"
                >
                  <UserPlus className="w-4 h-4" aria-hidden="true" />
                  Adicionar
                </button>
              </div>
            </div>

            {participants.length === 0 ? (
              <p className="text-xs text-ink-muted pt-1">
                Nenhum participante adicionado ainda. Informe os participantes manualmente acima.
              </p>
            ) : (
              <ul className="divide-y divide-line border-t border-line">
                {participants.map((p) => (
                  <li key={p.tempId} className="py-3 flex items-center justify-between gap-3">
                    <div className="min-w-0">
                      <p className="text-sm font-medium text-ink truncate">{p.name}</p>
                      <p className="text-xs text-ink-muted truncate">
                        {[p.role, p.department, p.email].filter(Boolean).join(' · ') ||
                          'Sem detalhes adicionais'}
                      </p>
                    </div>
                    <button
                      type="button"
                      onClick={() => handleRemoveParticipant(p.tempId)}
                      aria-label={`Remover ${p.name}`}
                      className="p-1.5 rounded-md text-ink-muted hover:text-danger hover:bg-surface-hover shrink-0 cursor-pointer"
                    >
                      <Trash2 className="w-4 h-4" />
                    </button>
                  </li>
                ))}
              </ul>
            )}
          </section>
        </div>

        {/* Right column: Live Transcription Panel + Independent File Import (Etapa 03B) */}
        <div className="xl:col-span-5 space-y-8">
          <section className="border border-line rounded-lg bg-surface p-6 space-y-5">
            <div className="flex items-center justify-between gap-2">
              <h2 className="text-base font-semibold text-ink">Painel de transcrição</h2>
              <span className="inline-flex items-center gap-1.5 text-xs font-medium">
                {/* Real live capture telemetry indicator — strictly shown during active streaming */}
                {sessionState === 'running' && captureMode === 'live_audio' && (
                  <span
                    aria-hidden="true"
                    className={`w-2 h-2 rounded-full ${
                      connectionState === 'reconnecting'
                        ? 'bg-warn animate-pulse'
                        : 'bg-danger animate-pulse'
                    }`}
                  />
                )}
                <span
                  className={
                    sessionState === 'running'
                      ? connectionState === 'reconnecting'
                        ? 'text-warn'
                        : 'text-ok'
                      : sessionState === 'connecting' || sessionState === 'finalizing'
                        ? 'text-accent-text'
                        : sessionState === 'paused'
                          ? 'text-warn'
                          : 'text-ink-muted'
                  }
                >
                  {sessionStateLabel[sessionState]}
                </span>
              </span>
            </div>

            {/* Active provider summary */}
            <div className="border border-line rounded-md bg-canvas px-4 py-3 space-y-1.5">
              <div className="flex items-center justify-between gap-2">
                <p className="text-xs font-medium text-ink truncate">
                  {providerDesc.vendor} · {providerDesc.name}
                </p>
                <TranscriptionStatusText
                  status={effectiveProviderStatus}
                  label={TRANSCRIPTION_STATUS_LABELS[effectiveProviderStatus]}
                />
              </div>
              <div className="flex flex-wrap items-center justify-between gap-2 text-xs text-ink-muted">
                <span className="font-mono truncate">
                  {providerDesc.model} ·{' '}
                  {providerDesc.supportsAutoDetect && providerSettings.autoDetectLanguage
                    ? 'auto (pt-BR)'
                    : 'pt-BR'}
                  {audioEngine ? ` · ${audioEngine}` : ''}
                </span>
                <button
                  type="button"
                  onClick={onOpenTranscriptionSettings}
                  className="text-accent-text hover:underline inline-flex items-center gap-1 whitespace-nowrap shrink-0 cursor-pointer"
                >
                  <Settings className="w-3 h-3" aria-hidden="true" />
                  Configurar
                </button>
              </div>
            </div>

            {/* Mode selector: Live audio vs Manual only */}
            <div className="grid grid-cols-2 gap-1 p-1 rounded-md bg-canvas border border-line">
              <button
                type="button"
                disabled={isLiveLocked}
                onClick={() => setCaptureMode('live_audio')}
                className={`px-3 py-1.5 rounded-xs text-xs font-medium inline-flex items-center justify-center gap-1.5 whitespace-nowrap cursor-pointer disabled:opacity-50 ${
                  captureMode === 'live_audio'
                    ? 'bg-accent-soft text-accent-text'
                    : 'text-ink-secondary hover:text-ink'
                }`}
              >
                <Mic className="w-3.5 h-3.5" aria-hidden="true" />
                Áudio ao vivo
              </button>
              <button
                type="button"
                disabled={isLiveLocked}
                onClick={() => setCaptureMode('manual_only')}
                className={`px-3 py-1.5 rounded-xs text-xs font-medium inline-flex items-center justify-center gap-1.5 whitespace-nowrap cursor-pointer disabled:opacity-50 ${
                  captureMode === 'manual_only'
                    ? 'bg-accent-soft text-accent-text'
                    : 'text-ink-secondary hover:text-ink'
                }`}
              >
                <MicOff className="w-3.5 h-3.5" aria-hidden="true" />
                Somente manual
              </button>
            </div>

            {/* Audio source picker when live_audio */}
            {captureMode === 'live_audio' && (
              <div className="space-y-1.5">
                <span className="block text-xs font-medium text-ink-secondary">
                  Fonte de áudio (sem envio de imagens da tela)
                </span>
                <div className="grid grid-cols-3 gap-1 p-1 rounded-md bg-canvas border border-line">
                  {(
                    [
                      { id: 'mic', label: 'Microfone', Icon: Mic },
                      { id: 'tab', label: 'Aba', Icon: MonitorSpeaker },
                      { id: 'both', label: 'Ambos', Icon: Layers },
                    ] as const
                  ).map(({ id, label, Icon }) => (
                    <button
                      key={id}
                      type="button"
                      disabled={isLiveLocked}
                      onClick={() => setSourceMode(id)}
                      className={`px-2.5 py-1.5 rounded-xs text-xs font-medium inline-flex items-center justify-center gap-1.5 whitespace-nowrap cursor-pointer disabled:opacity-50 ${
                        sourceMode === id
                          ? 'bg-surface-elevated text-ink border border-line-strong'
                          : 'text-ink-muted hover:text-ink border border-transparent'
                      }`}
                    >
                      <Icon className="w-3.5 h-3.5" aria-hidden="true" />
                      {label}
                    </button>
                  ))}
                </div>
                {(sourceMode === 'tab' || sourceMode === 'both') && (
                  <p className="text-[11px] text-ink-muted leading-relaxed">
                    Ao compartilhar a guia, marque <strong>“Compartilhar áudio da guia”</strong>.
                    Faixas de vídeo são desabilitadas e nunca enviadas. Se o preview embutido
                    bloquear <code className="font-mono">getDisplayMedia</code>, teste em uma aba
                    HTTPS dedicada.
                  </p>
                )}
              </div>
            )}

            {/* Timer + Real RMS Audio Level Meter */}
            <div className="border border-line rounded-md bg-canvas px-4 py-3.5 space-y-3">
              <div className="flex items-center justify-between gap-4">
                <div>
                  <p className="text-xs text-ink-muted">Cronômetro da sessão</p>
                  <p className="mt-0.5 text-2xl font-mono font-semibold tabular-nums text-ink">
                    {formatDuration(elapsedSeconds)}
                  </p>
                </div>
                {sessionState === 'ended' && (
                  <button
                    type="button"
                    onClick={() => void handleResetSession()}
                    className="px-3 py-1.5 rounded-md border border-line-strong text-xs font-medium text-ink-secondary hover:text-ink hover:bg-surface-hover inline-flex items-center gap-1.5 cursor-pointer"
                  >
                    <RotateCcw className="w-3.5 h-3.5" aria-hidden="true" />
                    Nova sessão
                  </button>
                )}
              </div>

              {captureMode === 'live_audio' && (
                <div className="space-y-1">
                  <div className="flex items-center justify-between text-[11px] text-ink-muted">
                    <span>Nível real de áudio (RMS)</span>
                    <span className="font-mono tabular-nums">{levelPercent}%</span>
                  </div>
                  <div
                    role="progressbar"
                    aria-label="Nível real de áudio capturado"
                    aria-valuemin={0}
                    aria-valuemax={100}
                    aria-valuenow={levelPercent}
                    className="h-1.5 w-full rounded-xs bg-surface-elevated overflow-hidden"
                  >
                    <div
                      className={`h-full transition-all duration-75 ${
                        levelPercent > 80
                          ? 'bg-danger'
                          : levelPercent > 50
                            ? 'bg-warn'
                            : 'bg-accent'
                      }`}
                      style={{ width: `${levelPercent}%` }}
                    />
                  </div>
                </div>
              )}
            </div>

            {/* Required controls: Iniciar, Pausar, Retomar, Encerrar */}
            <div className="grid grid-cols-2 sm:grid-cols-4 gap-2">
              <button
                type="button"
                onClick={handleRequestStart}
                disabled={sessionState !== 'idle'}
                className="px-3 py-2 rounded-md bg-accent hover:bg-accent-hover disabled:bg-surface-elevated disabled:text-ink-muted text-white text-xs font-medium inline-flex items-center justify-center gap-1.5 whitespace-nowrap cursor-pointer disabled:cursor-not-allowed"
              >
                <Play className="w-3.5 h-3.5" aria-hidden="true" />
                Iniciar
              </button>
              <button
                type="button"
                onClick={handlePauseSession}
                disabled={sessionState !== 'running'}
                className="px-3 py-2 rounded-md border border-line-strong bg-surface-elevated hover:bg-surface-hover disabled:opacity-45 text-ink text-xs font-medium inline-flex items-center justify-center gap-1.5 whitespace-nowrap cursor-pointer disabled:cursor-not-allowed"
              >
                <Pause className="w-3.5 h-3.5" aria-hidden="true" />
                Pausar
              </button>
              <button
                type="button"
                onClick={handleResumeSession}
                disabled={sessionState !== 'paused'}
                className="px-3 py-2 rounded-md border border-line-strong bg-surface-elevated hover:bg-surface-hover disabled:opacity-45 text-ink text-xs font-medium inline-flex items-center justify-center gap-1.5 whitespace-nowrap cursor-pointer disabled:cursor-not-allowed"
              >
                <Play className="w-3.5 h-3.5" aria-hidden="true" />
                Retomar
              </button>
              <button
                type="button"
                onClick={() => void handleEndSession()}
                disabled={
                  sessionState !== 'running' &&
                  sessionState !== 'paused' &&
                  sessionState !== 'connecting'
                }
                className="px-3 py-2 rounded-md border border-danger/45 bg-danger/10 hover:bg-danger/20 disabled:opacity-40 text-danger text-xs font-medium inline-flex items-center justify-center gap-1.5 whitespace-nowrap cursor-pointer disabled:cursor-not-allowed"
              >
                <Square className="w-3.5 h-3.5" aria-hidden="true" />
                Encerrar
              </button>
            </div>

            {consentRecord && (
              <p className="text-[11px] text-ink-muted">
                Autorização confirmada em{' '}
                <span className="font-mono tabular-nums">
                  {formatDateTimePtBr(consentRecord.confirmedAt)}
                </span>{' '}
                para {consentRecord.providerName} ({consentRecord.model}).
              </p>
            )}

            {liveError && (
              <NoticeBox tone="error" title="Aviso de captura / transcrição">
                {liveError}
              </NoticeBox>
            )}

            {connectionState === 'reconnecting' && (
              <NoticeBox tone="warn" title="Reconectando ao mesmo provedor">
                A conexão foi interrompida temporariamente. Os segmentos finais já confirmados foram
                preservados e o sistema está tentando reconectar ao {providerDesc.name} (sem troca
                automática de fornecedor).
              </NoticeBox>
            )}

            {captureMode === 'live_audio' && !providerDesc.implemented && (
              <NoticeBox tone="warn" title="Provedor selecionado indisponível">
                {providerDesc.name} ainda não possui adaptador testado. Alterne para{' '}
                <strong>Gemini Live (gemini-3.5-transcribe-live)</strong> em Configurações ou use o
                modo manual. O sistema nunca troca de fornecedor automaticamente.
              </NoticeBox>
            )}

            {/* Transcript gaps indicator */}
            {gaps.length > 0 && (
              <div className="border border-warn/35 bg-warn/8 rounded-md p-3 space-y-1.5">
                <p className="text-xs font-medium text-warn inline-flex items-center gap-1.5">
                  <AlertTriangle className="w-3.5 h-3.5 shrink-0" aria-hidden="true" />
                  {gaps.length} lacuna{gaps.length === 1 ? '' : 's'} sinalizada
                  {gaps.length === 1 ? '' : 's'} nesta sessão
                </p>
                <ul className="space-y-1 text-[11px] text-ink-secondary">
                  {gaps.map((g) => (
                    <li key={g.id} className="leading-snug">
                      <span className="font-mono tabular-nums text-ink-muted">
                        {formatClockTime(g.startedAt)}
                        {g.endedAt ? `–${formatClockTime(g.endedAt)}` : ''}
                      </span>{' '}
                      · {g.reason}
                    </li>
                  ))}
                </ul>
              </div>
            )}

            {/* Temporary live partial segment (never duplicated as final) */}
            {partialSegment && (
              <div
                aria-live="polite"
                className="border border-accent/35 bg-accent-soft/30 rounded-md px-3.5 py-2.5 text-xs leading-relaxed"
              >
                <span className="font-mono text-accent-text mr-2">parcial (temporário)</span>
                <span className="text-ink italic">{partialSegment.text}</span>
              </div>
            )}

            {/* Manual transcript segment entry */}
            <div className="space-y-3 pt-2 border-t border-line">
              <p className="text-xs font-medium text-ink-secondary">Inserir trecho manual</p>
              <div className="grid grid-cols-1 sm:grid-cols-2 gap-2">
                {participants.length > 0 ? (
                  <select
                    value={segParticipantId}
                    onChange={(e) => setSegParticipantId(e.target.value)}
                    aria-label="Selecionar orador"
                    className="rounded-md border border-line-strong bg-canvas px-3 py-2 text-xs text-ink"
                  >
                    <option value="">Sem atribuição / outro</option>
                    {participants.map((p) => (
                      <option key={p.tempId} value={p.tempId}>
                        {p.name}
                      </option>
                    ))}
                  </select>
                ) : null}
                {!segParticipantId && (
                  <input
                    type="text"
                    value={segSpeaker}
                    onChange={(e) => setSegSpeaker(e.target.value)}
                    placeholder="Orador (opcional)"
                    aria-label="Nome do orador"
                    className={`rounded-md border border-line-strong bg-canvas px-3 py-2 text-xs text-ink placeholder:text-ink-muted ${
                      participants.length === 0 ? 'sm:col-span-2' : ''
                    }`}
                  />
                )}
              </div>
              <div className="flex gap-2">
                <input
                  type="text"
                  value={segContent}
                  onChange={(e) => setSegContent(e.target.value)}
                  onKeyDown={(e) => {
                    if (e.key === 'Enter') {
                      e.preventDefault();
                      handleAddSegment();
                    }
                  }}
                  placeholder="Digite o trecho falado ou registro relevante..."
                  aria-label="Conteúdo da transcrição"
                  className="flex-1 min-w-0 rounded-md border border-line-strong bg-canvas px-3 py-2 text-sm text-ink placeholder:text-ink-muted"
                />
                <button
                  type="button"
                  onClick={handleAddSegment}
                  className="px-3 py-2 rounded-md border border-line-strong bg-surface-elevated hover:bg-surface-hover text-xs font-medium text-ink inline-flex items-center gap-1 whitespace-nowrap shrink-0 cursor-pointer"
                >
                  <Plus className="w-3.5 h-3.5" aria-hidden="true" />
                  Inserir
                </button>
              </div>
            </div>

            {/* Final segments list with inline edit */}
            {segments.length > 0 && (
              <div className="space-y-2 pt-2 border-t border-line">
                <div className="flex items-center justify-between text-xs text-ink-muted">
                  <span>Segmentos finais confirmados</span>
                  <span className="font-mono tabular-nums">{segments.length}</span>
                </div>
                <ul className="max-h-72 overflow-y-auto divide-y divide-line">
                  {segments.map((seg) => {
                    const isEditing = editingSegId === seg.tempId;
                    const diarizedLabel = seg.speakerId
                      ? speakerLabelById.get(seg.speakerId) ?? ''
                      : '';
                    const displaySpeaker = seg.speakerName || diarizedLabel;
                    const knownTime = seg.timestampLabel || formatClockTime(seg.capturedAt);

                    return (
                      <li key={seg.tempId} className="py-2.5">
                        {isEditing ? (
                          <div className="space-y-2 bg-canvas border border-line-strong rounded-md p-2.5">
                            <input
                              type="text"
                              value={editingSegSpeaker}
                              onChange={(e) => setEditingSegSpeaker(e.target.value)}
                              placeholder="Orador (opcional — não atribuído automaticamente)"
                              className="w-full rounded-xs border border-line-strong bg-surface px-2.5 py-1 text-xs text-ink placeholder:text-ink-muted"
                            />
                            <textarea
                              rows={2}
                              value={editingSegText}
                              onChange={(e) => setEditingSegText(e.target.value)}
                              className="w-full rounded-xs border border-line-strong bg-surface px-2.5 py-1.5 text-xs text-ink resize-y"
                            />
                            <div className="flex justify-end gap-1.5">
                              <button
                                type="button"
                                onClick={() => setEditingSegId(null)}
                                className="px-2 py-1 rounded-xs border border-line-strong text-[11px] text-ink-secondary hover:text-ink inline-flex items-center gap-1 cursor-pointer"
                              >
                                <X className="w-3 h-3" />
                                Cancelar
                              </button>
                              <button
                                type="button"
                                onClick={saveEditSegment}
                                className="px-2 py-1 rounded-xs bg-accent text-white text-[11px] font-medium inline-flex items-center gap-1 cursor-pointer"
                              >
                                <Check className="w-3 h-3" />
                                Salvar
                              </button>
                            </div>
                          </div>
                        ) : (
                          <div className="flex items-start justify-between gap-2">
                            <div className="min-w-0 text-xs leading-relaxed">
                              {knownTime && (
                                <span className="font-mono tabular-nums text-accent-text mr-1.5">
                                  [{knownTime}]
                                </span>
                              )}
                              {displaySpeaker && (
                                <span className="font-medium text-ink mr-1.5">
                                  {displaySpeaker}:
                                </span>
                              )}
                              <span className="text-ink-secondary">{seg.content}</span>
                              {(seg.provider || seg.voiceProfileId) && (
                                <span className="block text-[11px] font-mono text-ink-muted mt-0.5">
                                  {seg.provider ? `${seg.provider} · final` : 'manual'}
                                  {seg.voiceProfileId ? ' · padrão vocal salvo' : ''}
                                </span>
                              )}
                              {seg.suggestedSpeakerName && !seg.participantTempId && (
                                <div className="mt-1.5 flex flex-wrap items-center gap-2 text-[11px] border-l-2 border-accent pl-2 text-ink-secondary">
                                  <span>
                                    Voz semelhante a{' '}
                                    <strong className="text-ink">{seg.suggestedSpeakerName}</strong>
                                    {typeof seg.suggestedConfidence === 'number'
                                      ? ` (${Math.round(seg.suggestedConfidence * 100)}%)`
                                      : ''}
                                  </span>
                                  <button
                                    type="button"
                                    onClick={() => void handleAcceptSuggestion(seg)}
                                    className="text-accent-text hover:underline font-medium cursor-pointer"
                                  >
                                    Confirmar
                                  </button>
                                  <button
                                    type="button"
                                    onClick={() => handleDismissSuggestion(seg)}
                                    className="text-ink-muted hover:text-ink cursor-pointer"
                                  >
                                    Ignorar
                                  </button>
                                </div>
                              )}
                            </div>
                            <div className="flex items-center gap-0.5 shrink-0">
                              <button
                                type="button"
                                onClick={() => setLinkingSegId(seg.tempId)}
                                title="Vincular participante e salvar padrão vocal"
                                aria-label="Vincular participante à fala"
                                className={`p-1 cursor-pointer ${
                                  seg.participantTempId || seg.voiceProfileId
                                    ? 'text-accent-text hover:text-ink'
                                    : 'text-ink-muted hover:text-ink'
                                }`}
                              >
                                <UserCheck className="w-3.5 h-3.5" />
                              </button>
                              <button
                                type="button"
                                onClick={() => startEditSegment(seg)}
                                aria-label="Editar trecho"
                                className="p-1 text-ink-muted hover:text-ink cursor-pointer"
                              >
                                <Pencil className="w-3.5 h-3.5" />
                              </button>
                              <button
                                type="button"
                                onClick={() =>
                                  setSegments((prev) =>
                                    prev.filter((item) => item.tempId !== seg.tempId),
                                  )
                                }
                                aria-label="Remover trecho"
                                className="p-1 text-ink-muted hover:text-danger cursor-pointer"
                              >
                                <Trash2 className="w-3.5 h-3.5" />
                              </button>
                            </div>
                          </div>
                        )}
                      </li>
                    );
                  })}
                </ul>
              </div>
            )}
          </section>

          {/* Independent mandatory file import workflow (Etapa 03B) */}
          <section className="border border-line rounded-lg bg-surface p-6 space-y-4">
            <div className="flex items-center justify-between gap-2">
              <h2 className="text-base font-semibold text-ink">
                Importação e transcrição de gravações
              </h2>
              <span className="text-xs text-accent-text font-medium">
                {providerDesc.vendor}
              </span>
            </div>

            <NoticeBox tone="info" title="Transcrição automática após upload (sem salvar áudio bruto)">
              Ao selecionar ou arrastar um arquivo, ele é enviado em memória para{' '}
              <code className="font-mono text-xs">/api/recordings/upload</code> e transcrito
              automaticamente pelo provedor ativo (<strong>{providerDesc.name}</strong>). Os trechos
              finais são adicionados à transcrição acima; apenas os <strong>metadados</strong> são
              salvos em <code className="font-mono text-xs">RecordingFile</code>.
            </NoticeBox>

            <div
              onDragOver={(e) => {
                e.preventDefault();
                setIsDragging(true);
              }}
              onDragLeave={() => setIsDragging(false)}
              onDrop={(e) => {
                e.preventDefault();
                setIsDragging(false);
                registerFileMetadata(e.dataTransfer.files);
              }}
              className={`border border-dashed rounded-lg p-6 text-center transition-colors ${
                isDragging
                  ? 'border-accent bg-accent-soft/40'
                  : 'border-line-strong bg-canvas/60'
              }`}
            >
              <Upload className="w-6 h-6 text-ink-muted mx-auto" aria-hidden="true" />
              <p className="mt-2.5 text-sm font-medium text-ink">
                Arraste arquivos de áudio ou vídeo para transcrever
              </p>
              <p className="mt-1 text-xs text-ink-muted">
                MP3, WAV, M4A, OGG, OPUS, WEBM, FLAC, AAC, MP4 · Até{' '}
                {providerDesc.id === 'gemini_live' ? '18 MB (Gemini)' : '25 MB'}
              </p>
              <input
                ref={fileInputRef}
                type="file"
                multiple
                accept={ACCEPTED_MEDIA_TYPES}
                onChange={(e) => registerFileMetadata(e.target.files)}
                className="sr-only"
                id="recording-file-input"
              />
              <button
                type="button"
                onClick={() => fileInputRef.current?.click()}
                className="mt-4 px-3.5 py-2 rounded-md bg-accent hover:bg-accent-hover text-xs font-medium text-white whitespace-nowrap cursor-pointer"
              >
                Selecionar e transcrever arquivo
              </button>
            </div>

            {recordings.length > 0 && (
              <ul className="divide-y divide-line border-t border-line">
                {recordings.map((rec) => {
                  const isBusy =
                    rec.uploadStatus === 'uploading' || rec.uploadStatus === 'transcribing';
                  const hasFileInMemory = pendingFilesMapRef.current.has(rec.tempId);
                  return (
                    <li
                      key={rec.tempId}
                      className="py-3 flex flex-col sm:flex-row sm:items-center justify-between gap-3"
                    >
                      <div className="flex items-start gap-2.5 min-w-0">
                        {isBusy ? (
                          <Loader2
                            className="w-4 h-4 text-accent-text mt-0.5 shrink-0 animate-spin"
                            aria-hidden="true"
                          />
                        ) : rec.uploadStatus === 'transcribed' ? (
                          <CheckCircle2
                            className="w-4 h-4 text-ok mt-0.5 shrink-0"
                            aria-hidden="true"
                          />
                        ) : rec.uploadStatus === 'error' ? (
                          <AlertTriangle
                            className="w-4 h-4 text-danger mt-0.5 shrink-0"
                            aria-hidden="true"
                          />
                        ) : (
                          <FileAudio
                            className="w-4 h-4 text-accent-text mt-0.5 shrink-0"
                            aria-hidden="true"
                          />
                        )}
                        <div className="min-w-0">
                          <p className="text-sm font-medium text-ink truncate">{rec.fileName}</p>
                          <p className="text-xs text-ink-muted font-mono tabular-nums truncate">
                            {formatFileSize(rec.sizeBytes)} · {rec.mimeType}
                            {rec.durationSeconds !== null
                              ? ` · ${formatDuration(rec.durationSeconds)}`
                              : ''}
                          </p>
                          <p
                            className={`text-xs mt-0.5 ${
                              rec.uploadStatus === 'transcribed'
                                ? 'text-ok'
                                : rec.uploadStatus === 'error'
                                  ? 'text-danger'
                                  : isBusy
                                    ? 'text-accent-text'
                                    : 'text-warn'
                            }`}
                          >
                            {rec.uploadStatus === 'transcribed'
                              ? rec.segmentsCount > 0
                                ? `Transcrito · ${rec.segmentsCount} ${
                                    rec.segmentsCount === 1
                                      ? 'trecho adicionado'
                                      : 'trechos adicionados'
                                  }`
                                : 'Processado · Nenhuma fala inteligível detectada'
                              : rec.uploadStatus === 'error' && rec.errorMessage
                                ? rec.errorMessage
                                : RECORDING_STATUS_LABELS[rec.uploadStatus]}
                          </p>
                        </div>
                      </div>
                      <div className="flex items-center gap-1.5 shrink-0">
                        {!isBusy &&
                          hasFileInMemory &&
                          (rec.uploadStatus === 'error' ||
                            rec.uploadStatus === 'awaiting_server_pipeline') && (
                            <button
                              type="button"
                              onClick={() => handleRequestTranscribeSingle(rec.tempId)}
                              className="px-2.5 py-1 rounded-md border border-line-strong bg-surface-elevated hover:bg-surface-hover text-xs font-medium text-ink cursor-pointer whitespace-nowrap"
                            >
                              {rec.uploadStatus === 'error' ? 'Tentar novamente' : 'Transcrever'}
                            </button>
                          )}
                        <button
                          type="button"
                          disabled={isBusy}
                          onClick={() => {
                            pendingFilesMapRef.current.delete(rec.tempId);
                            setRecordings((prev) =>
                              prev.filter((item) => item.tempId !== rec.tempId),
                            );
                          }}
                          aria-label={`Remover referência ${rec.fileName}`}
                          className="p-1.5 rounded-md text-ink-muted hover:text-danger hover:bg-surface-hover disabled:opacity-40 shrink-0 cursor-pointer"
                        >
                          <Trash2 className="w-4 h-4" />
                        </button>
                      </div>
                    </li>
                  );
                })}
              </ul>
            )}
          </section>
        </div>
      </div>

      {/* Explicit participant consent modal before any live audio capture starts */}
      <ConsentModal
        open={consentOpen}
        provider={providerDesc}
        sourceMode={sourceMode}
        autoDetectLanguage={providerSettings.autoDetectLanguage}
        onCancel={() => setConsentOpen(false)}
        onConfirm={() => void handleConfirmConsentAndStart()}
      />

      {/* Explicit participant consent modal before uploading pre-recorded audio files */}
      <ConsentModal
        open={uploadConsentOpen}
        provider={providerDesc}
        sourceMode="file_upload"
        autoDetectLanguage={providerSettings.autoDetectLanguage}
        fileSummary={
          uploadConsentQueue.length === 1
            ? recordings.find((r) => r.tempId === uploadConsentQueue[0])?.fileName
            : uploadConsentQueue.length > 1
              ? `${uploadConsentQueue.length} arquivos selecionados`
              : undefined
        }
        onCancel={() => {
          setUploadConsentQueue([]);
          setUploadConsentOpen(false);
        }}
        onConfirm={handleConfirmUploadConsent}
      />

      {/* Link participant + save reusable voice pattern modal */}
      {(() => {
        const target = linkingSegId
          ? segments.find((s) => s.tempId === linkingSegId) ?? null
          : null;
        const sameCount = target?.speakerId
          ? segments.filter((s) => s.speakerId === target.speakerId).length
          : 1;
        const diarizedLbl = target?.speakerId
          ? speakerLabelById.get(target.speakerId) ?? target.speakerId
          : undefined;
        return (
          <LinkSpeakerModal
            open={Boolean(target)}
            segmentExcerpt={target?.content ?? ''}
            currentParticipantId={target?.participantTempId ?? null}
            currentSpeakerName={target?.speakerName ?? ''}
            speakerIdLabel={diarizedLbl}
            sameSpeakerSegmentCount={sameCount}
            hasVoiceSignature={Boolean(
              target?.voiceSignature && target.voiceSignature.length > 0,
            )}
            participants={participants.map((p) => ({
              id: p.tempId,
              name: p.name,
              role: p.role,
              email: p.email,
              department: p.department,
            }))}
            voiceProfiles={voiceProfiles}
            onCancel={() => setLinkingSegId(null)}
            onConfirm={(choice) => {
              if (!target) return;
              void handleConfirmLinkSpeaker(target, choice);
            }}
          />
        );
      })()}
    </div>
  );
}
