import React, { useEffect, useMemo, useRef, useState } from 'react';
import {
  AlertTriangle,
  Check,
  FileAudio,
  Layers,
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
  RecordingFile,
  toLocalDateTimeInputValue,
  TranscriptGap,
  TranscriptionConsentRecord,
  TranscriptSegment,
  TranscriptSource,
} from '../../models/entities';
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
}

type SessionState = 'idle' | 'connecting' | 'running' | 'paused' | 'finalizing' | 'ended';
type CaptureMode = 'live_audio' | 'manual_only';

interface NewMeetingViewProps {
  providerSettings: ProviderSettings;
  activeProviderRuntime: TranscriptionProviderRuntimeState | null;
  onOpenTranscriptionSettings: () => void;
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
  activeProviderRuntime,
  onOpenTranscriptionSettings,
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

  // Recording metadata (independent mandatory workflow for Etapa 03B; NEVER stores raw audio)
  const [recordings, setRecordings] = useState<DraftRecordingMeta[]>([]);
  const [isDragging, setIsDragging] = useState(false);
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

  const registerFileMetadata = (fileList: FileList | null) => {
    if (!fileList || fileList.length === 0) return;
    const next: DraftRecordingMeta[] = [];
    for (let i = 0; i < fileList.length; i += 1) {
      const f = fileList.item(i);
      if (!f) continue;
      // Extract ONLY non-binary metadata; File object is discarded immediately
      next.push({
        tempId: createId(),
        fileName: f.name,
        mimeType: f.type || 'application/octet-stream',
        sizeBytes: f.size,
        lastModifiedIso: f.lastModified ? new Date(f.lastModified).toISOString() : null,
      });
    }
    setRecordings((prev) => [...prev, ...next]);
    if (fileInputRef.current) {
      fileInputRef.current.value = '';
    }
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
        durationSeconds: null,
        lastModifiedIso: r.lastModifiedIso,
        uploadStatus: 'awaiting_server_pipeline',
        notes: 'Apenas metadados registrados; áudio bruto não foi armazenado no navegador.',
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
                              {seg.provider && (
                                <span className="block text-[11px] font-mono text-ink-muted mt-0.5">
                                  {seg.provider} · final
                                </span>
                              )}
                            </div>
                            <div className="flex items-center gap-0.5 shrink-0">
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
                Importação de gravações
              </h2>
              <span className="text-xs text-warn font-medium">Etapa 03B</span>
            </div>

            <NoticeBox tone="info" title="Modalidade independente e obrigatória (Etapa 03B)">
              A importação e transcrição de arquivos pré-gravados (
              <code className="font-mono text-xs">/api/recordings/upload</code>) permanece como
              fluxo independente e obrigatório previsto para a <strong>Etapa 03B</strong>, mesmo com
              o streaming ao vivo ativo. Por enquanto, apenas os <strong>metadados</strong> do
              arquivo são salvos em <code className="font-mono text-xs">RecordingFile</code> —
              nenhum áudio bruto é armazenado no navegador.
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
                Arraste arquivos de áudio ou vídeo aqui
              </p>
              <p className="mt-1 text-xs text-ink-muted">
                MP3, WAV, M4A, OGG, WEBM, MP4 · Apenas metadados locais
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
                className="mt-4 px-3.5 py-2 rounded-md border border-line-strong bg-surface-elevated hover:bg-surface-hover text-xs font-medium text-ink whitespace-nowrap cursor-pointer"
              >
                Selecionar arquivo (metadados)
              </button>
            </div>

            {recordings.length > 0 && (
              <ul className="divide-y divide-line border-t border-line">
                {recordings.map((rec) => (
                  <li key={rec.tempId} className="py-3 flex items-center justify-between gap-3">
                    <div className="flex items-start gap-2.5 min-w-0">
                      <FileAudio
                        className="w-4 h-4 text-accent-text mt-0.5 shrink-0"
                        aria-hidden="true"
                      />
                      <div className="min-w-0">
                        <p className="text-sm font-medium text-ink truncate">{rec.fileName}</p>
                        <p className="text-xs text-ink-muted font-mono tabular-nums truncate">
                          {formatFileSize(rec.sizeBytes)} · {rec.mimeType}
                        </p>
                      </div>
                    </div>
                    <button
                      type="button"
                      onClick={() =>
                        setRecordings((prev) => prev.filter((item) => item.tempId !== rec.tempId))
                      }
                      aria-label={`Remover referência ${rec.fileName}`}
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
    </div>
  );
}
