import React, { useEffect, useMemo, useRef, useState } from 'react';
import {
  AlertTriangle,
  ArrowLeft,
  Check,
  CheckCircle2,
  Download,
  ExternalLink,
  Eye,
  FileAudio,
  Loader2,
  Pencil,
  Plus,
  Printer,
  Save,
  Search,
  Trash2,
  Upload,
  UserCheck,
  UserPlus,
  Wand2,
  X,
} from 'lucide-react';
import { formatReliableDiarizationLabel } from '../../services/transcription/types';
import { getProviderDescriptor } from '../../models/transcription';
import { ConsentModal } from '../ui/ConsentModal';
import { LinkSpeakerModal, LinkSpeakerModalResult } from '../ui/LinkSpeakerModal';
import {
  buildUpdatedVoiceProfile,
  extractSegmentVoiceSignaturesFromFile,
  findExistingVoiceProfile,
  matchVoiceSignature,
} from '../../services/voiceProfileService';
import {
  ActionItem,
  ActionItemPriority,
  ActionItemStatus,
  createId,
  formatDatePtBr,
  formatDateTimePtBr,
  formatDuration,
  formatFileSize,
  isMinutesApproved,
  Meeting,
  MEETING_STATUS_LABELS,
  MeetingMinutes,
  MeetingModality,
  MeetingStatus,
  MinutesApprovalStatus,
  MODALITY_LABELS,
  Participant,
  RECORDING_STATUS_LABELS,
  RecordingFile,
  sanitizeExternalUrl,
  SpeakerVoiceProfile,
  toLocalDateTimeInputValue,
  TranscriptSegment,
  WorkspaceSnapshot,
} from '../../models/entities';
import { aiService, buildMeetingContextText, ServerAiStatus } from '../../services/aiService';
import {
  downloadMinutesDocx,
  downloadMinutesMarkdown,
  MinutesExportBundle,
} from '../../services/minutesExportService';
import { searchMeetingsBySubject } from '../../services/ragService';
import {
  ActionPriorityText,
  ActionStatusText,
  ConfirmDialog,
  EmptyState,
  MeetingStatusText,
  NoticeBox,
} from '../ui/Common';
import {
  DeleteDerivedDataModal,
  DerivedDeletePreset,
} from '../ui/DeleteDerivedDataModal';
import {
  MinutesPreviewModal,
  MinutesPrintPortal,
} from '../ui/MinutesPreviewModal';

export type HistoryDetailTab =
  | 'overview'
  | 'participants'
  | 'transcript'
  | 'minutes'
  | 'actions'
  | 'files';

interface HistoryViewProps {
  snapshot: WorkspaceSnapshot;
  selectedMeetingId: string | null;
  initialTab?: HistoryDetailTab;
  highlightedSegmentId?: string | null;
  onClearHighlight?: () => void;
  onSelectMeeting: (id: string | null, tab?: HistoryDetailTab, segmentId?: string | null) => void;
  onCreateNewMeeting: () => void;
  onSaveMeeting: (m: Meeting) => Promise<void>;
  onDeleteMeeting: (id: string) => Promise<void>;
  onSaveParticipant: (p: Participant) => Promise<void>;
  onDeleteParticipant: (id: string) => Promise<void>;
  onSaveRecording: (r: RecordingFile) => Promise<void>;
  onDeleteRecording: (id: string) => Promise<void>;
  onSaveSegment: (s: TranscriptSegment) => Promise<void>;
  onDeleteSegment: (id: string) => Promise<void>;
  onSaveMinutes: (mm: MeetingMinutes) => Promise<void>;
  onDeleteMinutes: (id: string) => Promise<void>;
  onDeleteDerivedData: (
    meetingId: string,
    options: {
      deleteTranscripts: boolean;
      deleteMinutes: boolean;
      actionItemsPolicy: 'keep' | 'delete';
    },
  ) => Promise<void>;
  onSaveActionItem: (a: ActionItem) => Promise<void>;
  onDeleteActionItem: (id: string) => Promise<void>;
  onSaveVoiceProfile: (profile: SpeakerVoiceProfile) => Promise<void>;
  aiStatus: ServerAiStatus | null;
  onNotify: (tone: 'success' | 'error' | 'info', text: string) => void;
}

export function HistoryView({
  snapshot,
  selectedMeetingId,
  initialTab = 'overview',
  highlightedSegmentId = null,
  onClearHighlight,
  onSelectMeeting,
  onCreateNewMeeting,
  onSaveMeeting,
  onDeleteMeeting,
  onSaveParticipant,
  onDeleteParticipant,
  onSaveRecording,
  onDeleteRecording,
  onSaveSegment,
  onDeleteSegment,
  onSaveMinutes,
  onDeleteMinutes,
  onDeleteDerivedData,
  onSaveActionItem,
  onDeleteActionItem,
  onSaveVoiceProfile,
  aiStatus,
  onNotify,
}: HistoryViewProps) {
  const [search, setSearch] = useState('');
  const [modalityFilter, setModalityFilter] = useState<MeetingModality | 'all'>('all');
  const [statusFilter, setStatusFilter] = useState<MeetingStatus | 'all'>('all');
  const [deleteTarget, setDeleteTarget] = useState<Meeting | null>(null);

  const selectedMeeting = useMemo(
    () => snapshot.meetings.find((m) => m.id === selectedMeetingId) ?? null,
    [snapshot.meetings, selectedMeetingId],
  );

  const searchMatches = useMemo(
    () => searchMeetingsBySubject(snapshot, search, modalityFilter, statusFilter),
    [snapshot, search, modalityFilter, statusFilter],
  );

  const countMap = useMemo(() => {
    const p = new Map<string, number>();
    const s = new Map<string, number>();
    const a = new Map<string, number>();
    const mm = new Map<string, boolean>();
    for (const item of snapshot.participants) p.set(item.meetingId, (p.get(item.meetingId) ?? 0) + 1);
    for (const item of snapshot.transcriptSegments)
      s.set(item.meetingId, (s.get(item.meetingId) ?? 0) + 1);
    for (const item of snapshot.actionItems) a.set(item.meetingId, (a.get(item.meetingId) ?? 0) + 1);
    for (const item of snapshot.meetingMinutes) mm.set(item.meetingId, isMinutesApproved(item));
    return { p, s, a, mm };
  }, [snapshot]);

  const requestDelete = (meeting: Meeting) => {
    if (!snapshot.providerSettings.confirmBeforeDelete) {
      void onDeleteMeeting(meeting.id).then(() => {
        if (selectedMeetingId === meeting.id) onSelectMeeting(null);
      });
      return;
    }
    setDeleteTarget(meeting);
  };

  if (selectedMeeting) {
    return (
      <>
        <MeetingDetail
          key={selectedMeeting.id}
          meeting={selectedMeeting}
          snapshot={snapshot}
          initialTab={initialTab}
          highlightedSegmentId={highlightedSegmentId}
          onClearHighlight={onClearHighlight}
          onBack={() => onSelectMeeting(null)}
          onRequestDelete={() => requestDelete(selectedMeeting)}
          onSaveMeeting={onSaveMeeting}
          onSaveParticipant={onSaveParticipant}
          onDeleteParticipant={onDeleteParticipant}
          onSaveRecording={onSaveRecording}
          onDeleteRecording={onDeleteRecording}
          onSaveSegment={onSaveSegment}
          onDeleteSegment={onDeleteSegment}
          onSaveMinutes={onSaveMinutes}
          onDeleteMinutes={onDeleteMinutes}
          onDeleteDerivedData={onDeleteDerivedData}
          onSaveActionItem={onSaveActionItem}
          onDeleteActionItem={onDeleteActionItem}
          onSaveVoiceProfile={onSaveVoiceProfile}
          aiStatus={aiStatus}
          onNotify={onNotify}
        />
        <ConfirmDialog
          open={Boolean(deleteTarget)}
          title="Excluir reunião permanentemente?"
          description={
            deleteTarget
              ? `A reunião "${deleteTarget.title}" e todos os participantes, trechos de transcrição, metadados de arquivos, ata e ações vinculados serão removidos do banco local. Eventos na Agenda serão mantidos desvinculados.`
              : ''
          }
          confirmLabel="Excluir reunião"
          danger
          onCancel={() => setDeleteTarget(null)}
          onConfirm={() => {
            if (!deleteTarget) return;
            const id = deleteTarget.id;
            setDeleteTarget(null);
            void onDeleteMeeting(id).then(() => onSelectMeeting(null));
          }}
        />
      </>
    );
  }

  return (
    <div className="space-y-6">
      <div className="flex flex-col sm:flex-row sm:items-end justify-between gap-4">
        <div>
          <h1 className="text-2xl sm:text-3xl font-semibold tracking-tight text-ink">Histórico</h1>
          <p className="mt-1 text-sm text-ink-secondary">
            Consulte, filtre, edite ou abra qualquer reunião para gerenciar participantes,
            transcrição, ata e ações.
          </p>
        </div>
        <p className="text-xs font-mono tabular-nums text-ink-muted">
          {searchMatches.length} de {snapshot.meetings.length} registro
          {snapshot.meetings.length === 1 ? '' : 's'}
        </p>
      </div>

      {/* Filters bar */}
      <div className="flex flex-col md:flex-row gap-3">
        <div className="relative flex-1 min-w-0">
          <Search
            className="w-4 h-4 text-ink-muted absolute left-3 top-1/2 -translate-y-1/2 pointer-events-none"
            aria-hidden="true"
          />
          <input
            type="search"
            value={search}
            onChange={(e) => setSearch(e.target.value)}
            placeholder="Pesquisar por assunto (título, pauta, participantes, ata, ações ou transcrição)..."
            aria-label="Pesquisar reuniões por assunto"
            className="w-full rounded-md border border-line-strong bg-surface pl-9 pr-3.5 py-2 text-sm text-ink placeholder:text-ink-muted"
          />
        </div>
        <select
          value={modalityFilter}
          onChange={(e) => setModalityFilter(e.target.value as MeetingModality | 'all')}
          aria-label="Filtrar por modalidade"
          className="rounded-md border border-line-strong bg-surface px-3 py-2 text-sm text-ink"
        >
          <option value="all">Todas as modalidades</option>
          <option value="in_person">Presencial</option>
          <option value="online">Online</option>
          <option value="recording_import">Importação de gravação</option>
        </select>
        <select
          value={statusFilter}
          onChange={(e) => setStatusFilter(e.target.value as MeetingStatus | 'all')}
          aria-label="Filtrar por status"
          className="rounded-md border border-line-strong bg-surface px-3 py-2 text-sm text-ink"
        >
          <option value="all">Todos os status</option>
          {(Object.keys(MEETING_STATUS_LABELS) as MeetingStatus[]).map((st) => (
            <option key={st} value={st}>
              {MEETING_STATUS_LABELS[st]}
            </option>
          ))}
        </select>
      </div>

      {snapshot.meetings.length === 0 ? (
        <EmptyState
          title="Histórico vazio"
          description="Você ainda não registrou nenhuma reunião. Crie a primeira reunião para preencher seu histórico real."
          actionLabel="Nova reunião"
          onAction={onCreateNewMeeting}
        />
      ) : searchMatches.length === 0 ? (
        <EmptyState
          title="Nenhum resultado para os filtros aplicados"
          description="Ajuste a busca por assunto ou limpe os filtros de modalidade e status."
          actionLabel="Limpar filtros"
          onAction={() => {
            setSearch('');
            setModalityFilter('all');
            setStatusFilter('all');
          }}
        />
      ) : (
        <div className="border border-line rounded-lg bg-surface overflow-x-auto">
          <table className="w-full text-left border-collapse min-w-[740px]">
            <thead>
              <tr className="border-b border-line text-xs font-medium text-ink-muted">
                <th className="py-3 px-4">Reunião</th>
                <th className="py-3 px-4">Modalidade</th>
                <th className="py-3 px-4">Data</th>
                <th className="py-3 px-4 text-right">Duração</th>
                <th className="py-3 px-4 text-right">Registros</th>
                <th className="py-3 px-4 text-right">Status</th>
                <th className="py-3 px-4 text-right">Ações</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-line text-sm">
              {searchMatches.map((match) => {
                const m = match.meeting;
                const pCount = countMap.p.get(m.id) ?? 0;
                const sCount = countMap.s.get(m.id) ?? 0;
                const aCount = countMap.a.get(m.id) ?? 0;
                const hasMin = countMap.mm.has(m.id);
                const minApproved = countMap.mm.get(m.id) === true;

                const targetTab: HistoryDetailTab = match.firstMatchedSegmentId
                  ? 'transcript'
                  : match.matchedFields.includes('ata') &&
                      !match.matchedFields.includes('título') &&
                      !match.matchedFields.includes('objetivo')
                    ? 'minutes'
                    : 'overview';

                return (
                  <tr
                    key={m.id}
                    onClick={() =>
                      onSelectMeeting(m.id, targetTab, match.firstMatchedSegmentId)
                    }
                    className="hover:bg-surface-hover cursor-pointer"
                  >
                    <td className="py-3 px-4">
                      <p className="font-medium text-ink truncate max-w-[300px]">{m.title}</p>
                      <p className="text-xs text-ink-muted truncate max-w-[300px] mt-0.5">
                        {match.firstMatchedSnippet
                          ? `“${match.firstMatchedSnippet}${match.firstMatchedSnippet.length >= 140 ? '…' : ''}”`
                          : m.objective || 'Sem objetivo informado'}
                      </p>
                      {match.matchedFields.length > 0 && (
                        <p className="text-[11px] text-accent-text mt-0.5 truncate max-w-[300px]">
                          Em: {match.matchedFields.join(', ')}
                          {match.matchedSegmentCount > 0
                            ? ` (${match.matchedSegmentCount} trecho${match.matchedSegmentCount === 1 ? '' : 's'})`
                            : ''}
                        </p>
                      )}
                    </td>
                    <td className="py-3 px-4 text-xs text-ink-secondary whitespace-nowrap">
                      {MODALITY_LABELS[m.modality]}
                    </td>
                    <td className="py-3 px-4 text-xs font-mono tabular-nums text-ink-secondary whitespace-nowrap">
                      {formatDateTimePtBr(m.scheduledAt)}
                    </td>
                    <td className="py-3 px-4 text-xs font-mono tabular-nums text-ink-secondary text-right whitespace-nowrap">
                      {formatDuration(m.durationSeconds)}
                    </td>
                    <td className="py-3 px-4 text-xs text-ink-muted text-right whitespace-nowrap font-mono tabular-nums">
                      {pCount} part. · {sCount} trech. · {aCount} aç.
                      {hasMin ? (minApproved ? ' · Ata aprovada' : ' · Minuta') : ''}
                    </td>
                    <td className="py-3 px-4 text-right whitespace-nowrap">
                      <MeetingStatusText status={m.status} />
                    </td>
                    <td
                      className="py-3 px-4 text-right whitespace-nowrap"
                      onClick={(e) => e.stopPropagation()}
                    >
                      <button
                        type="button"
                        onClick={() => requestDelete(m)}
                        aria-label={`Excluir ${m.title}`}
                        className="p-1.5 rounded-md text-ink-muted hover:text-danger hover:bg-surface-elevated cursor-pointer"
                      >
                        <Trash2 className="w-4 h-4" />
                      </button>
                    </td>
                  </tr>
                );
              })}
            </tbody>
          </table>
        </div>
      )}

      <ConfirmDialog
        open={Boolean(deleteTarget)}
        title="Excluir reunião permanentemente?"
        description={
          deleteTarget
            ? `A reunião "${deleteTarget.title}" e todos os registros vinculados (participantes, transcrições, metadados de arquivos, ata e ações) serão removidos do IndexedDB.`
            : ''
        }
        confirmLabel="Excluir reunião"
        danger
        onCancel={() => setDeleteTarget(null)}
        onConfirm={() => {
          if (!deleteTarget) return;
          const id = deleteTarget.id;
          setDeleteTarget(null);
          void onDeleteMeeting(id);
        }}
      />
    </div>
  );
}

interface MeetingDetailProps {
  meeting: Meeting;
  snapshot: WorkspaceSnapshot;
  initialTab?: HistoryDetailTab;
  highlightedSegmentId?: string | null;
  onClearHighlight?: () => void;
  onBack: () => void;
  onRequestDelete: () => void;
  onSaveMeeting: (m: Meeting) => Promise<void>;
  onSaveParticipant: (p: Participant) => Promise<void>;
  onDeleteParticipant: (id: string) => Promise<void>;
  onSaveRecording: (r: RecordingFile) => Promise<void>;
  onDeleteRecording: (id: string) => Promise<void>;
  onSaveSegment: (s: TranscriptSegment) => Promise<void>;
  onDeleteSegment: (id: string) => Promise<void>;
  onSaveMinutes: (mm: MeetingMinutes) => Promise<void>;
  onDeleteMinutes: (id: string) => Promise<void>;
  onDeleteDerivedData: (
    meetingId: string,
    options: {
      deleteTranscripts: boolean;
      deleteMinutes: boolean;
      actionItemsPolicy: 'keep' | 'delete';
    },
  ) => Promise<void>;
  onSaveActionItem: (a: ActionItem) => Promise<void>;
  onDeleteActionItem: (id: string) => Promise<void>;
  onSaveVoiceProfile: (profile: SpeakerVoiceProfile) => Promise<void>;
  aiStatus: ServerAiStatus | null;
  onNotify: (tone: 'success' | 'error' | 'info', text: string) => void;
}

function MeetingDetail({
  meeting,
  snapshot,
  initialTab = 'overview',
  highlightedSegmentId = null,
  onClearHighlight,
  onBack,
  onRequestDelete,
  onSaveMeeting,
  onSaveParticipant,
  onDeleteParticipant,
  onSaveRecording,
  onDeleteRecording,
  onSaveSegment,
  onDeleteSegment,
  onSaveMinutes,
  onDeleteMinutes: _onDeleteMinutes,
  onDeleteDerivedData,
  onSaveActionItem,
  onDeleteActionItem,
  onSaveVoiceProfile,
  aiStatus,
  onNotify,
}: MeetingDetailProps) {
  const [tab, setTab] = useState<HistoryDetailTab>(initialTab);

  useEffect(() => {
    setTab(initialTab);
  }, [initialTab]);

  useEffect(() => {
    if (tab !== 'transcript' || !highlightedSegmentId) return;
    const timer = window.setTimeout(() => {
      const el = document.getElementById(`transcript-seg-${highlightedSegmentId}`);
      el?.scrollIntoView({ behavior: 'smooth', block: 'center' });
    }, 60);
    return () => window.clearTimeout(timer);
  }, [tab, highlightedSegmentId]);

  // Overview edit state
  const [title, setTitle] = useState(meeting.title);
  const [objective, setObjective] = useState(meeting.objective);
  const [agenda, setAgenda] = useState(meeting.agenda);
  const [modality, setModality] = useState<MeetingModality>(meeting.modality);
  const [status, setStatus] = useState<MeetingStatus>(meeting.status);
  const [scheduledAt, setScheduledAt] = useState(() =>
    toLocalDateTimeInputValue(new Date(meeting.scheduledAt)),
  );
  const [locationOrLink, setLocationOrLink] = useState(meeting.locationOrLink);
  const [notes, setNotes] = useState(meeting.notes);

  // Linked entities
  const participants = snapshot.participants.filter((p) => p.meetingId === meeting.id);
  const segments = snapshot.transcriptSegments
    .filter((s) => s.meetingId === meeting.id)
    .sort((a, b) => a.orderIndex - b.orderIndex);
  const recordings = snapshot.recordingFiles.filter((r) => r.meetingId === meeting.id);
  const minutes = snapshot.meetingMinutes.find((mm) => mm.meetingId === meeting.id) ?? null;
  const actions = snapshot.actionItems.filter((a) => a.meetingId === meeting.id);

  const activeTranscriptionProvider = useMemo(
    () => getProviderDescriptor(snapshot.providerSettings.transcriptionProvider),
    [snapshot.providerSettings.transcriptionProvider],
  );
  const pendingFilesMapRef = useRef<Map<string, File>>(new Map());
  const nextOrderIndexRef = useRef<number>(
    segments.length > 0 ? segments[segments.length - 1].orderIndex + 1 : 0,
  );
  useEffect(() => {
    const computed = segments.length > 0 ? segments[segments.length - 1].orderIndex + 1 : 0;
    if (computed > nextOrderIndexRef.current) {
      nextOrderIndexRef.current = computed;
    }
  }, [segments]);
  const [uploadBusyIds, setUploadBusyIds] = useState<Set<string>>(() => new Set());
  const [uploadErrors, setUploadErrors] = useState<Record<string, string>>({});
  const [isDraggingFile, setIsDraggingFile] = useState(false);
  const [uploadConsentOpen, setUploadConsentOpen] = useState(false);
  const [uploadConsentQueue, setUploadConsentQueue] = useState<RecordingFile[]>([]);
  const [confirmedUploadProvider, setConfirmedUploadProvider] = useState<string | null>(
    meeting.consentRecord?.providerId ?? null,
  );
  const [linkingSegment, setLinkingSegment] = useState<TranscriptSegment | null>(null);

  // New participant form
  const [pName, setPName] = useState('');
  const [pRole, setPRole] = useState('');
  const [pEmail, setPEmail] = useState('');
  const [pDept, setPDept] = useState('');

  // New transcript segment form
  const [segParticipantId, setSegParticipantId] = useState('');
  const [segSpeaker, setSegSpeaker] = useState('');
  const [segTimestamp, setSegTimestamp] = useState('');
  const [segContent, setSegContent] = useState('');

  // Inline edit state for persisted final transcript segments
  const [editingSegId, setEditingSegId] = useState<string | null>(null);
  const [editingSegText, setEditingSegText] = useState('');
  const [editingSegSpeaker, setEditingSegSpeaker] = useState('');

  const speakerLabelMap = useMemo(() => {
    const order = new Map<string, number>();
    const map = new Map<string, string>();
    for (const s of segments) {
      if (s.speakerId && !map.has(s.speakerId)) {
        map.set(s.speakerId, formatReliableDiarizationLabel(s.speakerId, order));
      }
    }
    return map;
  }, [segments]);

  // Minutes form & approval fields
  const [minSummary, setMinSummary] = useState(minutes?.summary ?? '');
  const [minDecisions, setMinDecisions] = useState((minutes?.decisions ?? []).join('\n'));
  const [minNextSteps, setMinNextSteps] = useState((minutes?.nextSteps ?? []).join('\n'));
  const [minOpenQuestions, setMinOpenQuestions] = useState(
    (minutes?.openQuestions ?? []).join('\n'),
  );
  const [minApprovalStatus, setMinApprovalStatus] = useState<MinutesApprovalStatus>(
    minutes?.approvalStatus === 'approved' ? 'approved' : 'draft',
  );
  const [minApprovedBy, setMinApprovedBy] = useState(minutes?.approvedBy ?? '');
  const [minApprovedRole, setMinApprovedRole] = useState(minutes?.approvedRole ?? '');
  const [minApprovedAt, setMinApprovedAt] = useState<string | null>(minutes?.approvedAt ?? null);
  const [minApprovalNotes, setMinApprovalNotes] = useState(minutes?.approvalNotes ?? '');
  const [generatingMin, setGeneratingMin] = useState(false);

  // Preview, print/PDF & DOCX export state
  const [previewOpen, setPreviewOpen] = useState(false);
  const [exportingDocx, setExportingDocx] = useState(false);
  const [printBundle, setPrintBundle] = useState<MinutesExportBundle | null>(null);

  // Confirmed deletion modals (derived data & single transcript segment)
  const [derivedDeletePreset, setDerivedDeletePreset] = useState<DerivedDeletePreset | null>(null);
  const [segmentDeleteTarget, setSegmentDeleteTarget] = useState<TranscriptSegment | null>(null);

  // Quick action item form
  const [actTitle, setActTitle] = useState('');
  const [actParticipantId, setActParticipantId] = useState('');
  const [actAssignee, setActAssignee] = useState('');
  const [actDue, setActDue] = useState('');
  const [actPriority, setActPriority] = useState<ActionItemPriority>('medium');

  const fileInputRef = useRef<HTMLInputElement | null>(null);
  const safeUrl = sanitizeExternalUrl(meeting.locationOrLink);

  const handleSaveOverview = async () => {
    const cleanTitle = title.trim();
    if (!cleanTitle) {
      onNotify('error', 'O título da reunião é obrigatório.');
      return;
    }
    const parsed = new Date(scheduledAt);
    if (Number.isNaN(parsed.getTime())) {
      onNotify('error', 'Data e hora inválidas.');
      return;
    }
    await onSaveMeeting({
      ...meeting,
      title: cleanTitle,
      objective: objective.trim(),
      agenda: agenda.trim(),
      modality,
      status,
      scheduledAt: parsed.toISOString(),
      locationOrLink: locationOrLink.trim(),
      notes: notes.trim(),
      updatedAt: new Date().toISOString(),
    });
  };

  const handleAddParticipant = async () => {
    if (!pName.trim()) {
      onNotify('error', 'Informe o nome do participante.');
      return;
    }
    await onSaveParticipant({
      id: createId(),
      meetingId: meeting.id,
      name: pName.trim(),
      role: pRole.trim(),
      email: pEmail.trim(),
      department: pDept.trim(),
      createdAt: new Date().toISOString(),
    });
    setPName('');
    setPRole('');
    setPEmail('');
    setPDept('');
  };

  const handleAddSegment = async () => {
    if (!segContent.trim()) return;
    const matched = participants.find((p) => p.id === segParticipantId);
    const nowIso = new Date().toISOString();
    await onSaveSegment({
      id: createId(),
      meetingId: meeting.id,
      participantId: matched ? matched.id : null,
      speakerName: matched?.name || segSpeaker.trim(),
      timestampLabel: segTimestamp.trim(),
      content: segContent.trim(),
      source: 'manual',
      status: 'final',
      orderIndex: segments.length > 0 ? segments[segments.length - 1].orderIndex + 1 : 0,
      createdAt: nowIso,
      updatedAt: nowIso,
    });
    setSegContent('');
  };

  const transcribeRecordingFile = async (rec: RecordingFile) => {
    const file = pendingFilesMapRef.current.get(rec.id);
    if (!file) {
      const msg = 'Arquivo não está mais em memória. Envie novamente para transcrever.';
      setUploadErrors((prev) => ({ ...prev, [rec.id]: msg }));
      onNotify('error', msg);
      return;
    }

    setUploadBusyIds((prev) => {
      const next = new Set(prev);
      next.add(rec.id);
      return next;
    });
    setUploadErrors((prev) => {
      const next = { ...prev };
      delete next[rec.id];
      return next;
    });

    try {
      const result = await aiService.uploadAndTranscribeRecording({
        file,
        provider: activeTranscriptionProvider.id,
        language: snapshot.providerSettings.transcriptionLanguage || 'pt-BR',
        autoDetectLanguage: snapshot.providerSettings.autoDetectLanguage,
        meetingId: meeting.id,
      });

      const speakerOrder = new Map<string, number>();
      for (const s of segments) {
        if (s.speakerId) {
          formatReliableDiarizationLabel(s.speakerId, speakerOrder);
        }
      }

      // Extrai assinatura acústica leve (20 floats) em memória antes de descartar o File
      const preparedIds = result.segments.map((seg) => ({
        id: seg.id || createId(),
        startMs: seg.startMs,
        endMs: seg.endMs,
        speakerId: seg.speakerId,
      }));
      const signatureMap = await extractSegmentVoiceSignaturesFromFile(file, preparedIds);

      const nowIso = result.transcribedAt || new Date().toISOString();
      for (let idx = 0; idx < result.segments.length; idx += 1) {
        const seg = result.segments[idx];
        const segId = preparedIds[idx].id;
        const orderIndex = nextOrderIndexRef.current;
        nextOrderIndexRef.current += 1;
        const speakerLabel = seg.speakerId
          ? formatReliableDiarizationLabel(seg.speakerId, speakerOrder)
          : '';
        const timestampLabel =
          typeof seg.startMs === 'number' && Number.isFinite(seg.startMs) && seg.startMs >= 0
            ? formatDuration(Math.floor(seg.startMs / 1000))
            : '';
        const sig = signatureMap.get(segId);
        const match = matchVoiceSignature(sig, snapshot.voiceProfiles);

        await onSaveSegment({
          id: segId,
          meetingId: meeting.id,
          participantId: null,
          speakerName: speakerLabel,
          timestampLabel,
          content: seg.text,
          source: 'uploaded_recording',
          status: 'final',
          provider: result.provider,
          ...(typeof seg.startMs === 'number' ? { startMs: seg.startMs } : {}),
          ...(typeof seg.endMs === 'number' ? { endMs: seg.endMs } : {}),
          ...(seg.speakerId ? { speakerId: seg.speakerId } : {}),
          ...(sig ? { voiceSignature: sig } : {}),
          ...(match
            ? {
                suggestedProfileId: match.profile.id,
                suggestedSpeakerName: match.profile.personName,
                suggestedConfidence: match.confidence,
              }
            : {}),
          capturedAt: nowIso,
          orderIndex,
          createdAt: nowIso,
          updatedAt: nowIso,
        });
      }

      pendingFilesMapRef.current.delete(rec.id);

      const summaryNote =
        result.segments.length > 0
          ? `Transcrito via ${activeTranscriptionProvider.name} (${result.model}) — ${
              result.segments.length
            } ${result.segments.length === 1 ? 'trecho' : 'trechos'}. Áudio bruto não armazenado.`
          : `Processado via ${activeTranscriptionProvider.name} (${result.model}) sem fala inteligível detectada. Áudio bruto não armazenado.`;

      await onSaveRecording({
        ...rec,
        mimeType: result.mimeType || rec.mimeType,
        durationSeconds: result.durationSeconds ?? rec.durationSeconds,
        uploadStatus: 'transcribed',
        notes: summaryNote,
      });

      onNotify(
        result.segments.length > 0 ? 'success' : 'info',
        result.segments.length > 0
          ? `"${rec.fileName}" transcrito com ${result.segments.length} ${
              result.segments.length === 1 ? 'trecho adicionado' : 'trechos adicionados'
            }.`
          : `"${rec.fileName}" processado, mas nenhuma fala inteligível foi detectada.`,
      );
    } catch (err: unknown) {
      const msg = err instanceof Error ? err.message : 'Falha ao transcrever o arquivo.';
      setUploadErrors((prev) => ({ ...prev, [rec.id]: msg }));
      await onSaveRecording({
        ...rec,
        uploadStatus: 'error',
        notes: `Falha na transcrição: ${msg}`,
      });
      onNotify('error', `Erro ao transcrever "${rec.fileName}": ${msg}`);
    } finally {
      setUploadBusyIds((prev) => {
        const next = new Set(prev);
        next.delete(rec.id);
        return next;
      });
    }
  };

  const runRecordingTranscriptionQueue = async (items: RecordingFile[]) => {
    for (const item of items) {
      await transcribeRecordingFile(item);
    }
  };

  const handleFileMetadata = async (files: FileList | null) => {
    if (!files || files.length === 0) return;
    const created: RecordingFile[] = [];
    for (let i = 0; i < files.length; i += 1) {
      const f = files.item(i);
      if (!f) continue;
      const rec: RecordingFile = {
        id: createId(),
        meetingId: meeting.id,
        fileName: f.name,
        mimeType: f.type || 'application/octet-stream',
        sizeBytes: f.size,
        durationSeconds: null,
        lastModifiedIso: f.lastModified ? new Date(f.lastModified).toISOString() : null,
        uploadStatus: 'awaiting_server_pipeline',
        notes: 'Aguardando confirmação para envio e transcrição em memória.',
        createdAt: new Date().toISOString(),
      };
      pendingFilesMapRef.current.set(rec.id, f);
      await onSaveRecording(rec);
      created.push(rec);
    }
    if (fileInputRef.current) fileInputRef.current.value = '';
    if (created.length === 0) return;

    if (confirmedUploadProvider === activeTranscriptionProvider.id) {
      void runRecordingTranscriptionQueue(created);
    } else {
      setUploadConsentQueue((prev) => [...prev, ...created]);
      setUploadConsentOpen(true);
    }
  };

  const handleConfirmHistoryUploadConsent = async () => {
    const queued = [...uploadConsentQueue];
    setUploadConsentQueue([]);
    setUploadConsentOpen(false);
    setConfirmedUploadProvider(activeTranscriptionProvider.id);

    if (!meeting.consentRecord) {
      await onSaveMeeting({
        ...meeting,
        consentRecord: {
          providerId: activeTranscriptionProvider.id,
          providerName: `${activeTranscriptionProvider.vendor} — ${activeTranscriptionProvider.name}`,
          model:
            activeTranscriptionProvider.id === 'gemini_live'
              ? 'gemini-3.5-transcribe'
              : activeTranscriptionProvider.model,
          confirmedAt: new Date().toISOString(),
          participantsAuthorized: true,
        },
        updatedAt: new Date().toISOString(),
      });
    }

    if (queued.length > 0) {
      void runRecordingTranscriptionQueue(queued);
    }
  };

  const handleConfirmLinkSpeaker = async (
    targetSeg: TranscriptSegment,
    choice: LinkSpeakerModalResult,
  ) => {
    setLinkingSegment(null);
    const nowIso = new Date().toISOString();

    let resolvedParticipantId = choice.participantId;
    if (!resolvedParticipantId && choice.addToMeetingParticipants) {
      const existingP = participants.find(
        (p) =>
          (choice.personEmail &&
            p.email.trim().toLowerCase() === choice.personEmail.trim().toLowerCase()) ||
          p.name.trim().toLowerCase() === choice.personName.trim().toLowerCase(),
      );
      if (existingP) {
        resolvedParticipantId = existingP.id;
      } else {
        const newParticipant: Participant = {
          id: createId(),
          meetingId: meeting.id,
          name: choice.personName,
          role: choice.personRole,
          email: choice.personEmail,
          department: choice.personDepartment,
          createdAt: nowIso,
        };
        await onSaveParticipant(newParticipant);
        resolvedParticipantId = newParticipant.id;
      }
    }

    const affected = segments.filter(
      (s) =>
        s.id === targetSeg.id ||
        Boolean(
          choice.applyToSameSpeakerId && targetSeg.speakerId && s.speakerId === targetSeg.speakerId,
        ),
    );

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
          snapshot.voiceProfiles,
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
          meetingId: meeting.id,
          meetingTitle: meeting.title,
        });
        if (updatedProfile) {
          savedProfileId = updatedProfile.id;
          await onSaveVoiceProfile(updatedProfile);
        }
      }
    }

    for (const seg of affected) {
      const nextSeg: TranscriptSegment = {
        ...seg,
        participantId: resolvedParticipantId,
        speakerName: choice.personName,
        ...(savedProfileId ? { voiceProfileId: savedProfileId } : {}),
        updatedAt: nowIso,
      };
      delete nextSeg.suggestedProfileId;
      delete nextSeg.suggestedSpeakerName;
      delete nextSeg.suggestedConfidence;
      await onSaveSegment(nextSeg);
    }

    onNotify(
      'success',
      savedProfileId
        ? `${affected.length} ${affected.length === 1 ? 'fala vinculada' : 'falas vinculadas'} a ${choice.personName} e padrão vocal atualizado.`
        : `${affected.length} ${affected.length === 1 ? 'fala vinculada' : 'falas vinculadas'} a ${choice.personName}.`,
    );
  };

  const handleAcceptHistorySuggestion = async (seg: TranscriptSegment) => {
    if (!seg.suggestedSpeakerName) return;
    const profile = seg.suggestedProfileId
      ? snapshot.voiceProfiles.find((vp) => vp.id === seg.suggestedProfileId) ?? null
      : null;
    const existingP = participants.find(
      (p) =>
        (profile?.personEmail &&
          p.email.trim().toLowerCase() === profile.personEmail.trim().toLowerCase()) ||
        p.name.trim().toLowerCase() === seg.suggestedSpeakerName!.trim().toLowerCase(),
    );
    await handleConfirmLinkSpeaker(seg, {
      mode: existingP ? 'existing' : profile ? 'profile' : 'new',
      participantId: existingP?.id ?? null,
      personName: profile?.personName ?? seg.suggestedSpeakerName,
      personEmail: profile?.personEmail ?? '',
      personRole: profile?.personRole ?? '',
      personDepartment: profile?.personDepartment ?? '',
      addToMeetingParticipants: !existingP,
      applyToSameSpeakerId: Boolean(seg.speakerId),
      saveVoicePattern: Boolean(seg.voiceSignature && seg.voiceSignature.length > 0),
    });
  };

  const handleDismissHistorySuggestion = async (seg: TranscriptSegment) => {
    const targets = segments.filter(
      (s) =>
        s.id === seg.id ||
        Boolean(
          seg.speakerId &&
            s.speakerId === seg.speakerId &&
            s.suggestedProfileId === seg.suggestedProfileId,
        ),
    );
    for (const item of targets) {
      const next: TranscriptSegment = { ...item, updatedAt: new Date().toISOString() };
      delete next.suggestedProfileId;
      delete next.suggestedSpeakerName;
      delete next.suggestedConfidence;
      await onSaveSegment(next);
    }
  };

  const splitLines = (text: string): string[] =>
    text
      .split('\n')
      .map((l) => l.trim())
      .filter(Boolean);

  const buildCurrentMinutesSnapshot = (): MeetingMinutes => {
    const nowIso = new Date().toISOString();
    const isApproved = minApprovalStatus === 'approved';
    return {
      id: minutes?.id ?? createId(),
      meetingId: meeting.id,
      summary: minSummary.trim(),
      decisions: splitLines(minDecisions),
      nextSteps: splitLines(minNextSteps),
      openQuestions: splitLines(minOpenQuestions),
      authoredBy: minutes?.authoredBy ?? 'manual',
      modelUsed: minutes?.modelUsed ?? null,
      approvalStatus: minApprovalStatus,
      approvedBy: minApprovedBy.trim(),
      approvedRole: minApprovedRole.trim(),
      approvedAt: isApproved ? minApprovedAt || nowIso : null,
      approvalNotes: minApprovalNotes.trim(),
      createdAt: minutes?.createdAt ?? nowIso,
      updatedAt: nowIso,
    };
  };

  const hasMinutesContent =
    Boolean(minutes) ||
    Boolean(minSummary.trim()) ||
    Boolean(minDecisions.trim()) ||
    Boolean(minNextSteps.trim()) ||
    Boolean(minOpenQuestions.trim());

  const hasUnsavedMinutesChanges = useMemo(() => {
    if (!minutes) {
      return Boolean(
        minSummary.trim() ||
          minDecisions.trim() ||
          minNextSteps.trim() ||
          minOpenQuestions.trim() ||
          minApprovedBy.trim() ||
          minApprovedRole.trim() ||
          minApprovalNotes.trim() ||
          minApprovalStatus === 'approved',
      );
    }
    return (
      minSummary.trim() !== minutes.summary.trim() ||
      splitLines(minDecisions).join('\n') !== minutes.decisions.join('\n') ||
      splitLines(minNextSteps).join('\n') !== minutes.nextSteps.join('\n') ||
      splitLines(minOpenQuestions).join('\n') !== minutes.openQuestions.join('\n') ||
      minApprovalStatus !== (minutes.approvalStatus === 'approved' ? 'approved' : 'draft') ||
      minApprovedBy.trim() !== (minutes.approvedBy ?? '').trim() ||
      minApprovedRole.trim() !== (minutes.approvedRole ?? '').trim() ||
      minApprovalNotes.trim() !== (minutes.approvalNotes ?? '').trim()
    );
  }, [
    minutes,
    minSummary,
    minDecisions,
    minNextSteps,
    minOpenQuestions,
    minApprovalStatus,
    minApprovedBy,
    minApprovedRole,
    minApprovalNotes,
  ]);

  // Bundle restrito exclusivamente à reunião selecionada
  const buildExportBundle = (): MinutesExportBundle => ({
    meeting,
    participants,
    minutes: buildCurrentMinutesSnapshot(),
    actionItems: actions,
    exportedAt: new Date().toISOString(),
  });

  const handleExportMarkdown = () => {
    try {
      const fileName = downloadMinutesMarkdown(buildExportBundle());
      onNotify('success', `Ata exportada em Markdown (${fileName}).`);
    } catch (err) {
      onNotify(
        'error',
        err instanceof Error ? err.message : 'Falha ao exportar ata em Markdown.',
      );
    }
  };

  const handleExportDocx = async () => {
    setExportingDocx(true);
    try {
      const fileName = await downloadMinutesDocx(buildExportBundle());
      onNotify('success', `Ata exportada em DOCX real (${fileName}).`);
    } catch (err) {
      onNotify(
        'error',
        err instanceof Error ? err.message : 'Falha ao gerar arquivo DOCX.',
      );
    } finally {
      setExportingDocx(false);
    }
  };

  useEffect(() => {
    return () => {
      document.body.classList.remove('printing-minutes');
    };
  }, []);

  const handlePrintPdf = () => {
    const bundle = buildExportBundle();
    setPrintBundle(bundle);
    document.body.classList.add('printing-minutes');

    let cleaned = false;
    const mql = typeof window.matchMedia === 'function' ? window.matchMedia('print') : null;
    const onMediaChange = (ev: MediaQueryListEvent) => {
      if (!ev.matches) cleanup();
    };
    const cleanup = () => {
      if (cleaned) return;
      cleaned = true;
      document.body.classList.remove('printing-minutes');
      window.removeEventListener('afterprint', cleanup);
      mql?.removeEventListener('change', onMediaChange);
      setPrintBundle(null);
    };

    window.addEventListener('afterprint', cleanup);
    mql?.addEventListener('change', onMediaChange);

    window.setTimeout(() => {
      window.print();
      // Se o diálogo for síncrono, window.print() só retorna após fechar;
      // se for assíncrono em iframe sem afterprint, após foco ou 30s limpa com segurança.
      window.addEventListener('focus', cleanup, { once: true });
      window.setTimeout(cleanup, 30_000);
    }, 80);
  };

  const handleSaveMinutesManual = async () => {
    const nowIso = new Date().toISOString();
    const isApproved = minApprovalStatus === 'approved';
    const nextApprovedAt = isApproved ? minApprovedAt || nowIso : null;
    if (isApproved && !minApprovedAt) {
      setMinApprovedAt(nextApprovedAt);
    }
    await onSaveMinutes({
      id: minutes?.id ?? createId(),
      meetingId: meeting.id,
      summary: minSummary.trim(),
      decisions: splitLines(minDecisions),
      nextSteps: splitLines(minNextSteps),
      openQuestions: splitLines(minOpenQuestions),
      authoredBy: 'manual',
      modelUsed: null,
      approvalStatus: minApprovalStatus,
      approvedBy: minApprovedBy.trim(),
      approvedRole: minApprovedRole.trim(),
      approvedAt: nextApprovedAt,
      approvalNotes: minApprovalNotes.trim(),
      createdAt: minutes?.createdAt ?? nowIso,
      updatedAt: nowIso,
    });
  };

  const handleGenerateMinutesWithAi = async () => {
    const context = buildMeetingContextText(snapshot, meeting.id);
    if (!context.trim()) {
      onNotify('error', 'Adicione objetivo, pauta ou trechos de transcrição antes de gerar a ata.');
      return;
    }
    setGeneratingMin(true);
    try {
      const result = await aiService.generateMinutes({
        meetingContext: context,
        model: snapshot.providerSettings.minutesModel || snapshot.providerSettings.preferredModel,
      });
      setMinSummary(result.summary);
      setMinDecisions(result.decisions.join('\n'));
      setMinNextSteps(result.nextSteps.join('\n'));
      setMinOpenQuestions(result.openQuestions.join('\n'));
      // Toda ata gerada/regerada por IA nasce explicitamente como MINUTA — não aprovada
      setMinApprovalStatus('draft');
      setMinApprovedAt(null);
      const nowIso = new Date().toISOString();
      await onSaveMinutes({
        id: minutes?.id ?? createId(),
        meetingId: meeting.id,
        summary: result.summary,
        decisions: result.decisions,
        nextSteps: result.nextSteps,
        openQuestions: result.openQuestions,
        authoredBy: 'server_ai',
        modelUsed: result.model,
        approvalStatus: 'draft',
        approvedBy: minApprovedBy.trim(),
        approvedRole: minApprovedRole.trim(),
        approvedAt: null,
        approvalNotes: minApprovalNotes.trim(),
        createdAt: minutes?.createdAt ?? nowIso,
        updatedAt: nowIso,
      });
      onNotify(
        'success',
        `Minuta de ata gerada via servidor (${result.model}). Revise antes de aprovar.`,
      );
    } catch (err) {
      onNotify(
        'error',
        err instanceof Error ? err.message : 'Falha ao gerar ata no servidor.',
      );
    } finally {
      setGeneratingMin(false);
    }
  };

  const handleConfirmDerivedDeletion = async (options: {
    deleteTranscripts: boolean;
    deleteMinutes: boolean;
    actionItemsPolicy: 'keep' | 'delete';
  }) => {
    await onDeleteDerivedData(meeting.id, options);
    if (options.deleteMinutes) {
      setMinSummary('');
      setMinDecisions('');
      setMinNextSteps('');
      setMinOpenQuestions('');
      setMinApprovalStatus('draft');
      setMinApprovedBy('');
      setMinApprovedRole('');
      setMinApprovedAt(null);
      setMinApprovalNotes('');
    }
    setDerivedDeletePreset(null);
  };

  const handleAddAction = async () => {
    if (!actTitle.trim()) {
      onNotify('error', 'Informe a descrição da ação.');
      return;
    }
    const matched = participants.find((p) => p.id === actParticipantId);
    const nowIso = new Date().toISOString();
    await onSaveActionItem({
      id: createId(),
      meetingId: meeting.id,
      participantId: matched ? matched.id : null,
      assigneeName: matched?.name || actAssignee.trim(),
      title: actTitle.trim(),
      description: '',
      dueDate: actDue || null,
      priority: actPriority,
      status: 'pending',
      createdAt: nowIso,
      updatedAt: nowIso,
    });
    setActTitle('');
    setActAssignee('');
    setActParticipantId('');
    setActDue('');
    setActPriority('medium');
  };

  const tabs: Array<{ id: HistoryDetailTab; label: string; count?: number }> = [
    { id: 'overview', label: 'Detalhes' },
    { id: 'participants', label: 'Participantes', count: participants.length },
    { id: 'transcript', label: 'Transcrição', count: segments.length },
    { id: 'minutes', label: 'Ata' },
    { id: 'actions', label: 'Ações', count: actions.length },
    { id: 'files', label: 'Arquivos', count: recordings.length },
  ];

  const canUseServerAi =
    snapshot.providerSettings.aiProvider === 'gemini_server' && Boolean(aiStatus?.configured);

  return (
    <div className="space-y-6">
      <div className="flex flex-col sm:flex-row sm:items-start justify-between gap-4">
        <div className="space-y-1.5 min-w-0">
          <button
            type="button"
            onClick={onBack}
            className="text-xs font-medium text-ink-secondary hover:text-ink inline-flex items-center gap-1.5 cursor-pointer"
          >
            <ArrowLeft className="w-3.5 h-3.5" aria-hidden="true" />
            Voltar ao histórico
          </button>
          <h1 className="text-2xl font-semibold tracking-tight text-ink break-words">
            {meeting.title}
          </h1>
          <div className="flex flex-wrap items-center gap-x-2 gap-y-1 text-xs text-ink-muted">
            <MeetingStatusText status={meeting.status} />
            <span aria-hidden="true">·</span>
            <span>{MODALITY_LABELS[meeting.modality]}</span>
            <span aria-hidden="true">·</span>
            <span className="font-mono tabular-nums">{formatDateTimePtBr(meeting.scheduledAt)}</span>
            <span aria-hidden="true">·</span>
            <span className="font-mono tabular-nums">{formatDuration(meeting.durationSeconds)}</span>
            {safeUrl && (
              <>
                <span aria-hidden="true">·</span>
                <a
                  href={safeUrl}
                  target="_blank"
                  rel="noopener noreferrer"
                  className="text-accent-text hover:underline inline-flex items-center gap-1"
                >
                  Abrir link
                  <ExternalLink className="w-3 h-3" aria-hidden="true" />
                </a>
              </>
            )}
          </div>
        </div>

        <button
          type="button"
          onClick={onRequestDelete}
          className="px-3.5 py-2 rounded-md border border-danger/40 text-danger hover:bg-danger/10 text-xs font-medium inline-flex items-center gap-1.5 whitespace-nowrap shrink-0 cursor-pointer"
        >
          <Trash2 className="w-3.5 h-3.5" aria-hidden="true" />
          Excluir reunião
        </button>
      </div>

      {/* Sub-navigation tabs */}
      <div
        role="tablist"
        aria-label="Seções da reunião"
        className="flex items-center gap-1 overflow-x-auto border-b border-line pb-px"
      >
        {tabs.map((t) => {
          const active = tab === t.id;
          return (
            <button
              key={t.id}
              type="button"
              role="tab"
              aria-selected={active}
              onClick={() => setTab(t.id)}
              className={`px-3.5 py-2.5 text-sm font-medium whitespace-nowrap shrink-0 border-b-2 -mb-px cursor-pointer ${
                active
                  ? 'border-accent text-accent-text'
                  : 'border-transparent text-ink-secondary hover:text-ink'
              }`}
            >
              {t.label}
              {typeof t.count === 'number' && (
                <span className="ml-1.5 text-xs font-mono tabular-nums text-ink-muted">
                  {t.count}
                </span>
              )}
            </button>
          );
        })}
      </div>

      {/* Overview tab */}
      {tab === 'overview' && (
        <div className="border border-line rounded-lg bg-surface p-6 space-y-5 max-w-3xl">
          <div className="space-y-1.5">
            <label htmlFor="ed-title" className="block text-sm font-medium text-ink-secondary">
              Título
            </label>
            <input
              id="ed-title"
              type="text"
              value={title}
              onChange={(e) => setTitle(e.target.value)}
              className="w-full rounded-md border border-line-strong bg-canvas px-3.5 py-2 text-sm text-ink"
            />
          </div>

          <div className="grid grid-cols-1 sm:grid-cols-3 gap-4">
            <div className="space-y-1.5">
              <label htmlFor="ed-mod" className="block text-sm font-medium text-ink-secondary">
                Modalidade
              </label>
              <select
                id="ed-mod"
                value={modality}
                onChange={(e) => setModality(e.target.value as MeetingModality)}
                className="w-full rounded-md border border-line-strong bg-canvas px-3 py-2 text-sm text-ink"
              >
                <option value="in_person">Presencial</option>
                <option value="online">Online</option>
                <option value="recording_import">Importação de gravação</option>
              </select>
            </div>
            <div className="space-y-1.5">
              <label htmlFor="ed-status" className="block text-sm font-medium text-ink-secondary">
                Status
              </label>
              <select
                id="ed-status"
                value={status}
                onChange={(e) => setStatus(e.target.value as MeetingStatus)}
                className="w-full rounded-md border border-line-strong bg-canvas px-3 py-2 text-sm text-ink"
              >
                {(Object.keys(MEETING_STATUS_LABELS) as MeetingStatus[]).map((st) => (
                  <option key={st} value={st}>
                    {MEETING_STATUS_LABELS[st]}
                  </option>
                ))}
              </select>
            </div>
            <div className="space-y-1.5">
              <label htmlFor="ed-date" className="block text-sm font-medium text-ink-secondary">
                Data e hora
              </label>
              <input
                id="ed-date"
                type="datetime-local"
                value={scheduledAt}
                onChange={(e) => setScheduledAt(e.target.value)}
                className="w-full rounded-md border border-line-strong bg-canvas px-3 py-2 text-sm font-mono tabular-nums text-ink"
              />
            </div>
          </div>

          <div className="space-y-1.5">
            <label htmlFor="ed-loc" className="block text-sm font-medium text-ink-secondary">
              Local / Link / Origem
            </label>
            <input
              id="ed-loc"
              type="text"
              value={locationOrLink}
              onChange={(e) => setLocationOrLink(e.target.value)}
              className="w-full rounded-md border border-line-strong bg-canvas px-3.5 py-2 text-sm text-ink"
            />
          </div>

          <div className="space-y-1.5">
            <label htmlFor="ed-obj" className="block text-sm font-medium text-ink-secondary">
              Objetivo
            </label>
            <textarea
              id="ed-obj"
              rows={2}
              value={objective}
              onChange={(e) => setObjective(e.target.value)}
              className="w-full rounded-md border border-line-strong bg-canvas px-3.5 py-2 text-sm text-ink"
            />
          </div>

          <div className="space-y-1.5">
            <label htmlFor="ed-agenda" className="block text-sm font-medium text-ink-secondary">
              Pauta
            </label>
            <textarea
              id="ed-agenda"
              rows={4}
              value={agenda}
              onChange={(e) => setAgenda(e.target.value)}
              className="w-full rounded-md border border-line-strong bg-canvas px-3.5 py-2 text-sm text-ink"
            />
          </div>

          <div className="space-y-1.5">
            <label htmlFor="ed-notes" className="block text-sm font-medium text-ink-secondary">
              Observações
            </label>
            <textarea
              id="ed-notes"
              rows={3}
              value={notes}
              onChange={(e) => setNotes(e.target.value)}
              className="w-full rounded-md border border-line-strong bg-canvas px-3.5 py-2 text-sm text-ink"
            />
          </div>

          <div className="pt-2 flex justify-end">
            <button
              type="button"
              onClick={() => void handleSaveOverview()}
              className="px-4 py-2 rounded-md bg-accent hover:bg-accent-hover text-white text-sm font-medium inline-flex items-center gap-2 cursor-pointer"
            >
              <Save className="w-4 h-4" aria-hidden="true" />
              Salvar alterações
            </button>
          </div>

          {/* Granular confirmed deletion of derived data */}
          <div className="pt-5 mt-5 border-t border-line space-y-3">
            <div>
              <h3 className="text-sm font-medium text-ink">
                Exclusão controlada de dados derivados
              </h3>
              <p className="text-xs text-ink-muted mt-0.5 leading-relaxed">
                Remova transcrições ou ata mantendo os metadados desta reunião. Por padrão,{' '}
                <strong>tarefas já cadastradas no Plano de Ação são mantidas</strong>, podendo ser
                removidas apenas mediante escolha explícita na confirmação.
              </p>
            </div>
            <div className="flex flex-wrap gap-2">
              <button
                type="button"
                disabled={segments.length === 0}
                onClick={() => setDerivedDeletePreset('transcripts')}
                className="px-3 py-1.5 rounded-md border border-line-strong text-xs text-ink-secondary hover:text-danger hover:border-danger/40 disabled:opacity-40 inline-flex items-center gap-1.5 whitespace-nowrap cursor-pointer disabled:cursor-not-allowed"
              >
                <Trash2 className="w-3.5 h-3.5" aria-hidden="true" />
                Excluir transcrições ({segments.length})
              </button>
              <button
                type="button"
                disabled={!minutes}
                onClick={() => setDerivedDeletePreset('minutes')}
                className="px-3 py-1.5 rounded-md border border-line-strong text-xs text-ink-secondary hover:text-danger hover:border-danger/40 disabled:opacity-40 inline-flex items-center gap-1.5 whitespace-nowrap cursor-pointer disabled:cursor-not-allowed"
              >
                <Trash2 className="w-3.5 h-3.5" aria-hidden="true" />
                Excluir ata
              </button>
              <button
                type="button"
                disabled={segments.length === 0 && !minutes}
                onClick={() => setDerivedDeletePreset('all_derived')}
                className="px-3 py-1.5 rounded-md border border-danger/35 text-xs text-danger hover:bg-danger/10 disabled:opacity-40 inline-flex items-center gap-1.5 whitespace-nowrap cursor-pointer disabled:cursor-not-allowed"
              >
                <Trash2 className="w-3.5 h-3.5" aria-hidden="true" />
                Excluir dados derivados
              </button>
            </div>
          </div>
        </div>
      )}

      {/* Participants tab */}
      {tab === 'participants' && (
        <div className="border border-line rounded-lg bg-surface p-6 space-y-5 max-w-3xl">
          <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
            <input
              type="text"
              value={pName}
              onChange={(e) => setPName(e.target.value)}
              placeholder="Nome completo *"
              className="rounded-md border border-line-strong bg-canvas px-3 py-2 text-sm text-ink placeholder:text-ink-muted"
            />
            <input
              type="text"
              value={pRole}
              onChange={(e) => setPRole(e.target.value)}
              placeholder="Cargo / Papel"
              className="rounded-md border border-line-strong bg-canvas px-3 py-2 text-sm text-ink placeholder:text-ink-muted"
            />
            <input
              type="email"
              value={pEmail}
              onChange={(e) => setPEmail(e.target.value)}
              placeholder="E-mail"
              className="rounded-md border border-line-strong bg-canvas px-3 py-2 text-sm text-ink placeholder:text-ink-muted"
            />
            <div className="flex gap-2">
              <input
                type="text"
                value={pDept}
                onChange={(e) => setPDept(e.target.value)}
                placeholder="Área / Time"
                className="flex-1 min-w-0 rounded-md border border-line-strong bg-canvas px-3 py-2 text-sm text-ink placeholder:text-ink-muted"
              />
              <button
                type="button"
                onClick={() => void handleAddParticipant()}
                className="px-3.5 py-2 rounded-md bg-accent hover:bg-accent-hover text-white text-xs font-medium inline-flex items-center gap-1.5 whitespace-nowrap shrink-0 cursor-pointer"
              >
                <UserPlus className="w-3.5 h-3.5" aria-hidden="true" />
                Adicionar
              </button>
            </div>
          </div>

          {participants.length === 0 ? (
            <p className="text-sm text-ink-muted py-4">Nenhum participante vinculado a esta reunião.</p>
          ) : (
            <ul className="divide-y divide-line border-t border-line">
              {participants.map((p) => (
                <li key={p.id} className="py-3 flex items-center justify-between gap-3">
                  <div>
                    <p className="text-sm font-medium text-ink">{p.name}</p>
                    <p className="text-xs text-ink-muted">
                      {[p.role, p.department, p.email].filter(Boolean).join(' · ') || '—'}
                    </p>
                  </div>
                  <button
                    type="button"
                    onClick={() => void onDeleteParticipant(p.id)}
                    aria-label={`Remover ${p.name}`}
                    className="p-1.5 rounded-md text-ink-muted hover:text-danger hover:bg-surface-hover cursor-pointer"
                  >
                    <Trash2 className="w-4 h-4" />
                  </button>
                </li>
              ))}
            </ul>
          )}
        </div>
      )}

      {/* Transcript tab */}
      {tab === 'transcript' && (
        <div className="space-y-5 max-w-4xl">
          {meeting.consentRecord && (
            <p className="text-xs text-ink-muted border border-line rounded-md bg-surface px-4 py-2.5">
              Consentimento dos participantes confirmado em{' '}
              <span className="font-mono tabular-nums text-ink-secondary">
                {formatDateTimePtBr(meeting.consentRecord.confirmedAt)}
              </span>{' '}
              · Fornecedor: <span className="text-ink">{meeting.consentRecord.providerName}</span> (
              <span className="font-mono">{meeting.consentRecord.model}</span>).
            </p>
          )}

          {meeting.transcriptGaps && meeting.transcriptGaps.length > 0 && (
            <div className="border border-warn/35 bg-warn/8 rounded-lg p-4 space-y-2">
              <p className="text-xs font-medium text-warn inline-flex items-center gap-1.5">
                <AlertTriangle className="w-4 h-4 shrink-0" aria-hidden="true" />
                {meeting.transcriptGaps.length} lacuna
                {meeting.transcriptGaps.length === 1 ? '' : 's'} registrada
                {meeting.transcriptGaps.length === 1 ? '' : 's'} durante a captura
              </p>
              <ul className="space-y-1 text-xs text-ink-secondary">
                {meeting.transcriptGaps.map((g) => (
                  <li key={g.id}>
                    <span className="font-mono tabular-nums text-ink-muted">
                      {formatDateTimePtBr(g.startedAt)}
                      {g.endedAt ? ` — ${formatDateTimePtBr(g.endedAt)}` : ''}
                    </span>{' '}
                    · {g.reason}
                  </li>
                ))}
              </ul>
            </div>
          )}

          <div className="border border-line rounded-lg bg-surface p-5 space-y-3">
            <div className="flex flex-wrap items-center justify-between gap-2">
              <p className="text-xs font-medium text-ink-secondary">
                Adicionar trecho manual à transcrição
              </p>
              {segments.length > 0 && (
                <button
                  type="button"
                  onClick={() => setDerivedDeletePreset('transcripts')}
                  className="text-xs font-medium text-danger hover:underline inline-flex items-center gap-1 cursor-pointer"
                >
                  <Trash2 className="w-3.5 h-3.5" aria-hidden="true" />
                  Excluir toda a transcrição ({segments.length})
                </button>
              )}
            </div>
            <div className="grid grid-cols-1 sm:grid-cols-4 gap-3">
              <input
                type="text"
                value={segTimestamp}
                onChange={(e) => setSegTimestamp(e.target.value)}
                placeholder="Horário (opcional)"
                aria-label="Marca de tempo"
                className="rounded-md border border-line-strong bg-canvas px-3 py-2 text-sm font-mono tabular-nums text-ink placeholder:text-ink-muted"
              />
              {participants.length > 0 && (
                <select
                  value={segParticipantId}
                  onChange={(e) => setSegParticipantId(e.target.value)}
                  aria-label="Participante"
                  className="rounded-md border border-line-strong bg-canvas px-3 py-2 text-sm text-ink"
                >
                  <option value="">Sem atribuição / outro</option>
                  {participants.map((p) => (
                    <option key={p.id} value={p.id}>
                      {p.name}
                    </option>
                  ))}
                </select>
              )}
              {!segParticipantId && (
                <input
                  type="text"
                  value={segSpeaker}
                  onChange={(e) => setSegSpeaker(e.target.value)}
                  placeholder="Orador (opcional)"
                  className="rounded-md border border-line-strong bg-canvas px-3 py-2 text-sm text-ink placeholder:text-ink-muted sm:col-span-2"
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
                    void handleAddSegment();
                  }
                }}
                placeholder="Trecho falado..."
                className="flex-1 min-w-0 rounded-md border border-line-strong bg-canvas px-3.5 py-2 text-sm text-ink placeholder:text-ink-muted"
              />
              <button
                type="button"
                onClick={() => void handleAddSegment()}
                className="px-4 py-2 rounded-md bg-accent hover:bg-accent-hover text-white text-xs font-medium inline-flex items-center gap-1.5 whitespace-nowrap shrink-0 cursor-pointer"
              >
                <Plus className="w-3.5 h-3.5" aria-hidden="true" />
                Adicionar trecho
              </button>
            </div>
          </div>

          {segments.length === 0 ? (
            <EmptyState
              title="Nenhum trecho de transcrição registrado"
              description="Adicione os primeiros trechos manualmente acima ou capture em tempo real ao criar uma nova reunião."
            />
          ) : (
            <ul className="border border-line rounded-lg bg-surface divide-y divide-line">
              {segments.map((seg) => {
                const isEditing = editingSegId === seg.id;
                const diarizedLabel = seg.speakerId ? speakerLabelMap.get(seg.speakerId) ?? '' : '';
                const displaySpeaker = seg.speakerName || diarizedLabel;
                const displayTime =
                  seg.timestampLabel ||
                  (seg.capturedAt
                    ? new Intl.DateTimeFormat('pt-BR', {
                        hour: '2-digit',
                        minute: '2-digit',
                        second: '2-digit',
                      }).format(new Date(seg.capturedAt))
                    : '');

                const isHighlighted = highlightedSegmentId === seg.id;

                return (
                  <li
                    key={seg.id}
                    id={`transcript-seg-${seg.id}`}
                    className={`p-4 transition-colors ${
                      isHighlighted ? 'bg-accent-soft/45 ring-1 ring-inset ring-accent/55' : ''
                    }`}
                  >
                    {isHighlighted && (
                      <div className="flex items-center justify-between gap-2 mb-2 text-xs text-accent-text">
                        <span>Trecho referenciado</span>
                        {onClearHighlight && (
                          <button
                            type="button"
                            onClick={onClearHighlight}
                            className="text-ink-muted hover:text-ink cursor-pointer"
                          >
                            Limpar destaque
                          </button>
                        )}
                      </div>
                    )}
                    {isEditing ? (
                      <div className="space-y-2.5 bg-canvas border border-line-strong rounded-md p-3">
                        <input
                          type="text"
                          value={editingSegSpeaker}
                          onChange={(e) => setEditingSegSpeaker(e.target.value)}
                          placeholder="Orador (opcional — não atribuído automaticamente)"
                          className="w-full rounded-md border border-line-strong bg-surface px-3 py-1.5 text-xs text-ink placeholder:text-ink-muted"
                        />
                        <textarea
                          rows={2}
                          value={editingSegText}
                          onChange={(e) => setEditingSegText(e.target.value)}
                          className="w-full rounded-md border border-line-strong bg-surface px-3 py-2 text-sm text-ink resize-y"
                        />
                        <div className="flex justify-end gap-2">
                          <button
                            type="button"
                            onClick={() => setEditingSegId(null)}
                            className="px-3 py-1.5 rounded-md border border-line-strong text-xs text-ink-secondary hover:text-ink inline-flex items-center gap-1 cursor-pointer"
                          >
                            <X className="w-3.5 h-3.5" />
                            Cancelar
                          </button>
                          <button
                            type="button"
                            onClick={() => {
                              const clean = editingSegText.trim();
                              if (!clean) return;
                              void onSaveSegment({
                                ...seg,
                                content: clean,
                                speakerName: editingSegSpeaker.trim(),
                                updatedAt: new Date().toISOString(),
                              }).then(() => setEditingSegId(null));
                            }}
                            className="px-3 py-1.5 rounded-md bg-accent hover:bg-accent-hover text-white text-xs font-medium inline-flex items-center gap-1 cursor-pointer"
                          >
                            <Check className="w-3.5 h-3.5" />
                            Salvar
                          </button>
                        </div>
                      </div>
                    ) : (
                      <div className="flex items-start justify-between gap-4">
                        <div className="text-sm leading-relaxed min-w-0">
                          {displayTime && (
                            <span className="font-mono tabular-nums text-xs text-accent-text mr-2">
                              [{displayTime}]
                            </span>
                          )}
                          {displaySpeaker && (
                            <span className="font-medium text-ink mr-1.5">{displaySpeaker}:</span>
                          )}
                          <span className="text-ink-secondary">{seg.content}</span>
                          {(seg.provider || seg.voiceProfileId || seg.participantId) && (
                            <span className="block mt-1 text-xs font-mono text-ink-muted">
                              {seg.provider
                                ? `${seg.provider} · ${seg.status === 'partial' ? 'parcial' : 'final'}`
                                : 'manual'}
                              {seg.participantId ? ' · vinculado' : ''}
                              {seg.voiceProfileId ? ' · padrão vocal salvo' : ''}
                            </span>
                          )}
                          {seg.suggestedSpeakerName && !seg.participantId && (
                            <div className="mt-2 flex flex-wrap items-center gap-2.5 text-xs border-l-2 border-accent pl-2.5 text-ink-secondary">
                              <span>
                                Padrão vocal semelhante a{' '}
                                <strong className="text-ink">{seg.suggestedSpeakerName}</strong>
                                {typeof seg.suggestedConfidence === 'number'
                                  ? ` (${Math.round(seg.suggestedConfidence * 100)}%)`
                                  : ''}
                              </span>
                              <button
                                type="button"
                                onClick={() => void handleAcceptHistorySuggestion(seg)}
                                className="text-accent-text hover:underline font-medium cursor-pointer"
                              >
                                Confirmar
                              </button>
                              <button
                                type="button"
                                onClick={() => void handleDismissHistorySuggestion(seg)}
                                className="text-ink-muted hover:text-ink cursor-pointer"
                              >
                                Ignorar
                              </button>
                            </div>
                          )}
                        </div>
                        <div className="flex items-center gap-1 shrink-0">
                          <button
                            type="button"
                            onClick={() => setLinkingSegment(seg)}
                            title="Vincular participante e salvar padrão vocal"
                            aria-label="Vincular participante à fala"
                            className={`p-1.5 cursor-pointer ${
                              seg.participantId || seg.voiceProfileId
                                ? 'text-accent-text hover:text-ink'
                                : 'text-ink-muted hover:text-ink'
                            }`}
                          >
                            <UserCheck className="w-4 h-4" />
                          </button>
                          <button
                            type="button"
                            onClick={() => {
                              setEditingSegId(seg.id);
                              setEditingSegText(seg.content);
                              setEditingSegSpeaker(seg.speakerName);
                            }}
                            aria-label="Editar trecho"
                            className="p-1.5 text-ink-muted hover:text-ink cursor-pointer"
                          >
                            <Pencil className="w-4 h-4" />
                          </button>
                          <button
                            type="button"
                            onClick={() => {
                              if (snapshot.providerSettings.confirmBeforeDelete) {
                                setSegmentDeleteTarget(seg);
                              } else {
                                void onDeleteSegment(seg.id);
                              }
                            }}
                            aria-label="Excluir trecho"
                            className="p-1.5 text-ink-muted hover:text-danger cursor-pointer"
                          >
                            <Trash2 className="w-4 h-4" />
                          </button>
                        </div>
                      </div>
                    )}
                  </li>
                );
              })}
            </ul>
          )}
        </div>
      )}

      {/* Minutes tab */}
      {tab === 'minutes' && (
        <div className="space-y-5 max-w-4xl">
          {/* Unmistakable approval status banner */}
          <div
            className={`rounded-lg border px-4 py-3 flex flex-col sm:flex-row sm:items-center justify-between gap-2 ${
              minApprovalStatus === 'approved'
                ? 'border-ok/40 bg-ok/8 text-ok'
                : 'border-warn/45 bg-warn/10 text-warn'
            }`}
          >
            <div className="flex items-start gap-2.5 text-xs">
              {minApprovalStatus === 'approved' ? (
                <CheckCircle2 className="w-4 h-4 shrink-0 mt-0.5" aria-hidden="true" />
              ) : (
                <AlertTriangle className="w-4 h-4 shrink-0 mt-0.5" aria-hidden="true" />
              )}
              <div>
                <p className="font-semibold tracking-wide uppercase">
                  {minApprovalStatus === 'approved' ? 'Ata aprovada' : 'MINUTA — não aprovada'}
                </p>
                <p className="text-ink-secondary mt-0.5">
                  {minApprovalStatus === 'approved'
                    ? `Aprovada${
                        minApprovedBy.trim()
                          ? ` por ${minApprovedBy.trim()}${
                              minApprovedRole.trim() ? ` (${minApprovedRole.trim()})` : ''
                            }`
                          : ''
                      }${minApprovedAt ? ` em ${formatDateTimePtBr(minApprovedAt)}` : ''}.`
                    : 'Todas as exportações (Markdown, PDF/impressão e DOCX) identificarão este documento como MINUTA — não aprovada até aprovação formal.'}
                </p>
              </div>
            </div>
            {hasUnsavedMinutesChanges && (
              <span className="text-[11px] font-mono text-ink-muted whitespace-nowrap shrink-0">
                Alterações não salvas
              </span>
            )}
          </div>

          {/* Export toolbar (selected meeting only) */}
          <div className="border border-line rounded-lg bg-surface px-4 py-3 flex flex-col md:flex-row md:items-center justify-between gap-3">
            <div className="min-w-0">
              <p className="text-xs font-medium text-ink">
                Exportar ata desta reunião
              </p>
              <p className="text-[11.5px] text-ink-muted mt-0.5">
                Escopo restrito a “{meeting.title}” · inclui metadados, decisões, plano de ação (
                {actions.length}), pendências e aprovação.
              </p>
            </div>
            <div className="flex flex-wrap items-center gap-2 shrink-0">
              <button
                type="button"
                disabled={!hasMinutesContent}
                onClick={() => setPreviewOpen(true)}
                className="px-3 py-1.5 rounded-md border border-line-strong bg-canvas hover:bg-surface-hover disabled:opacity-40 text-xs font-medium text-ink inline-flex items-center gap-1.5 whitespace-nowrap cursor-pointer disabled:cursor-not-allowed"
              >
                <Eye className="w-3.5 h-3.5" aria-hidden="true" />
                Prévia
              </button>
              <button
                type="button"
                disabled={!hasMinutesContent}
                onClick={handleExportMarkdown}
                className="px-3 py-1.5 rounded-md border border-line-strong bg-canvas hover:bg-surface-hover disabled:opacity-40 text-xs font-medium text-ink inline-flex items-center gap-1.5 whitespace-nowrap cursor-pointer disabled:cursor-not-allowed"
              >
                <Download className="w-3.5 h-3.5" aria-hidden="true" />
                Markdown (.md)
              </button>
              <button
                type="button"
                disabled={!hasMinutesContent}
                onClick={handlePrintPdf}
                className="px-3 py-1.5 rounded-md border border-line-strong bg-canvas hover:bg-surface-hover disabled:opacity-40 text-xs font-medium text-ink inline-flex items-center gap-1.5 whitespace-nowrap cursor-pointer disabled:cursor-not-allowed"
              >
                <Printer className="w-3.5 h-3.5" aria-hidden="true" />
                Imprimir / PDF
              </button>
              <button
                type="button"
                disabled={!hasMinutesContent || exportingDocx}
                onClick={() => void handleExportDocx()}
                className="px-3 py-1.5 rounded-md bg-accent hover:bg-accent-hover disabled:opacity-40 text-xs font-medium text-white inline-flex items-center gap-1.5 whitespace-nowrap cursor-pointer disabled:cursor-not-allowed"
              >
                {exportingDocx ? (
                  <Loader2 className="w-3.5 h-3.5 animate-spin" aria-hidden="true" />
                ) : (
                  <Download className="w-3.5 h-3.5" aria-hidden="true" />
                )}
                DOCX (.docx)
              </button>
            </div>
          </div>

          {/* Minutes editor card */}
          <div className="border border-line rounded-lg bg-surface p-6 space-y-5">
            <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3">
              <div>
                <h2 className="text-base font-semibold text-ink">Conteúdo da ata</h2>
                <p className="text-xs text-ink-muted mt-0.5">
                  {minutes
                    ? `Última atualização em ${formatDateTimePtBr(minutes.updatedAt)} · Origem: ${
                        minutes.authoredBy === 'server_ai'
                          ? `IA no servidor (${minutes.modelUsed ?? 'Gemini'})`
                          : 'Manual'
                      }`
                    : 'Nenhuma ata salva para esta reunião ainda.'}
                </p>
              </div>
              <button
                type="button"
                disabled={!canUseServerAi || generatingMin}
                onClick={() => void handleGenerateMinutesWithAi()}
                title={
                  canUseServerAi
                    ? 'Estruturar minuta de ata com base exclusivamente nos dados reais cadastrados'
                    : 'Configure o provedor Gemini no servidor e ative em Configurações'
                }
                className="px-3.5 py-2 rounded-md border border-accent/50 bg-accent-soft hover:bg-accent/25 disabled:opacity-45 text-accent-text text-xs font-medium inline-flex items-center gap-1.5 whitespace-nowrap shrink-0 cursor-pointer disabled:cursor-not-allowed"
              >
                <Wand2 className="w-3.5 h-3.5" aria-hidden="true" />
                {generatingMin ? 'Gerando no servidor...' : 'Estruturar ata com IA'}
              </button>
            </div>

            {!canUseServerAi && (
              <p className="text-xs text-ink-muted">
                A geração assistida requer o provedor Gemini ativo no servidor e habilitado em{' '}
                <strong>Configurações</strong>. Você pode redigir e salvar a ata manualmente abaixo
                normalmente.
              </p>
            )}

            <div className="space-y-1.5">
              <label htmlFor="min-sum" className="block text-sm font-medium text-ink-secondary">
                Resumo executivo
              </label>
              <textarea
                id="min-sum"
                rows={4}
                value={minSummary}
                onChange={(e) => setMinSummary(e.target.value)}
                placeholder="Síntese objetiva dos pontos tratados..."
                className="w-full rounded-md border border-line-strong bg-canvas px-3.5 py-2 text-sm text-ink placeholder:text-ink-muted"
              />
            </div>

            <div className="space-y-1.5">
              <label htmlFor="min-dec" className="block text-sm font-medium text-ink-secondary">
                Decisões tomadas (uma por linha)
              </label>
              <textarea
                id="min-dec"
                rows={3}
                value={minDecisions}
                onChange={(e) => setMinDecisions(e.target.value)}
                className="w-full rounded-md border border-line-strong bg-canvas px-3.5 py-2 text-sm text-ink"
              />
            </div>

            <div className="space-y-1.5">
              <label htmlFor="min-next" className="block text-sm font-medium text-ink-secondary">
                Próximos passos (um por linha)
              </label>
              <textarea
                id="min-next"
                rows={3}
                value={minNextSteps}
                onChange={(e) => setMinNextSteps(e.target.value)}
                className="w-full rounded-md border border-line-strong bg-canvas px-3.5 py-2 text-sm text-ink"
              />
            </div>

            <div className="space-y-1.5">
              <label htmlFor="min-open" className="block text-sm font-medium text-ink-secondary">
                Pendências e pontos em aberto (um por linha)
              </label>
              <textarea
                id="min-open"
                rows={3}
                value={minOpenQuestions}
                onChange={(e) => setMinOpenQuestions(e.target.value)}
                className="w-full rounded-md border border-line-strong bg-canvas px-3.5 py-2 text-sm text-ink"
              />
            </div>

            {/* Approval fields */}
            <div className="pt-5 border-t border-line space-y-4">
              <div>
                <h3 className="text-sm font-semibold text-ink">Campos de aprovação</h3>
                <p className="text-xs text-ink-muted mt-0.5">
                  Enquanto não for marcada como aprovada, a ata será tratada e exportada como{' '}
                  <strong>MINUTA — não aprovada</strong>.
                </p>
              </div>

              <div className="grid grid-cols-1 sm:grid-cols-3 gap-3">
                <div className="space-y-1">
                  <label
                    htmlFor="min-approval-status"
                    className="block text-xs font-medium text-ink-secondary"
                  >
                    Situação
                  </label>
                  <select
                    id="min-approval-status"
                    value={minApprovalStatus}
                    onChange={(e) => {
                      const next = e.target.value as MinutesApprovalStatus;
                      setMinApprovalStatus(next);
                      if (next === 'approved' && !minApprovedAt) {
                        setMinApprovedAt(new Date().toISOString());
                      }
                      if (next === 'draft') {
                        setMinApprovedAt(null);
                      }
                    }}
                    className="w-full rounded-md border border-line-strong bg-canvas px-3 py-2 text-sm text-ink"
                  >
                    <option value="draft">MINUTA — não aprovada</option>
                    <option value="approved">Aprovada</option>
                  </select>
                </div>

                <div className="space-y-1">
                  <label
                    htmlFor="min-approved-by"
                    className="block text-xs font-medium text-ink-secondary"
                  >
                    Responsável pela aprovação
                  </label>
                  <input
                    id="min-approved-by"
                    type="text"
                    value={minApprovedBy}
                    onChange={(e) => setMinApprovedBy(e.target.value)}
                    placeholder="Nome do aprovador"
                    className="w-full rounded-md border border-line-strong bg-canvas px-3 py-2 text-sm text-ink placeholder:text-ink-muted"
                  />
                </div>

                <div className="space-y-1">
                  <label
                    htmlFor="min-approved-role"
                    className="block text-xs font-medium text-ink-secondary"
                  >
                    Cargo / Função
                  </label>
                  <input
                    id="min-approved-role"
                    type="text"
                    value={minApprovedRole}
                    onChange={(e) => setMinApprovedRole(e.target.value)}
                    placeholder="Ex.: Coordenação, Diretoria"
                    className="w-full rounded-md border border-line-strong bg-canvas px-3 py-2 text-sm text-ink placeholder:text-ink-muted"
                  />
                </div>
              </div>

              <div className="space-y-1">
                <label
                  htmlFor="min-approval-notes"
                  className="block text-xs font-medium text-ink-secondary"
                >
                  Observações de aprovação (opcional)
                </label>
                <input
                  id="min-approval-notes"
                  type="text"
                  value={minApprovalNotes}
                  onChange={(e) => setMinApprovalNotes(e.target.value)}
                  placeholder="Ex.: Aprovada em reunião de acompanhamento sem ressalvas"
                  className="w-full rounded-md border border-line-strong bg-canvas px-3 py-2 text-sm text-ink placeholder:text-ink-muted"
                />
              </div>

              {minApprovalStatus === 'approved' && minApprovedAt && (
                <p className="text-xs font-mono tabular-nums text-ok">
                  Data registrada de aprovação: {formatDateTimePtBr(minApprovedAt)}
                </p>
              )}
            </div>

            <div className="flex flex-wrap items-center justify-between gap-3 pt-2 border-t border-line">
              {minutes ? (
                <button
                  type="button"
                  onClick={() => setDerivedDeletePreset('minutes')}
                  className="text-xs font-medium text-danger hover:underline inline-flex items-center gap-1 cursor-pointer"
                >
                  <Trash2 className="w-3.5 h-3.5" aria-hidden="true" />
                  Excluir ata
                </button>
              ) : (
                <span />
              )}
              <button
                type="button"
                onClick={() => void handleSaveMinutesManual()}
                className="px-4 py-2 rounded-md bg-accent hover:bg-accent-hover text-white text-sm font-medium inline-flex items-center gap-2 cursor-pointer"
              >
                <Save className="w-4 h-4" aria-hidden="true" />
                Salvar ata
              </button>
            </div>
          </div>
        </div>
      )}

      {/* Actions tab */}
      {tab === 'actions' && (
        <div className="space-y-5 max-w-4xl">
          <div className="border border-line rounded-lg bg-surface p-5 space-y-3">
            <p className="text-sm font-medium text-ink">Nova ação vinculada</p>
            <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-3">
              <input
                type="text"
                value={actTitle}
                onChange={(e) => setActTitle(e.target.value)}
                placeholder="Título da ação *"
                className="sm:col-span-2 rounded-md border border-line-strong bg-canvas px-3 py-2 text-sm text-ink placeholder:text-ink-muted"
              />
              {participants.length > 0 ? (
                <select
                  value={actParticipantId}
                  onChange={(e) => setActParticipantId(e.target.value)}
                  className="rounded-md border border-line-strong bg-canvas px-3 py-2 text-sm text-ink"
                >
                  <option value="">Outro responsável</option>
                  {participants.map((p) => (
                    <option key={p.id} value={p.id}>
                      {p.name}
                    </option>
                  ))}
                </select>
              ) : (
                <input
                  type="text"
                  value={actAssignee}
                  onChange={(e) => setActAssignee(e.target.value)}
                  placeholder="Responsável"
                  className="rounded-md border border-line-strong bg-canvas px-3 py-2 text-sm text-ink placeholder:text-ink-muted"
                />
              )}
              <input
                type="date"
                value={actDue}
                onChange={(e) => setActDue(e.target.value)}
                className="rounded-md border border-line-strong bg-canvas px-3 py-2 text-sm font-mono tabular-nums text-ink"
              />
            </div>
            <div className="flex flex-wrap items-center justify-between gap-3">
              <div className="flex items-center gap-2">
                {!actParticipantId && participants.length > 0 && (
                  <input
                    type="text"
                    value={actAssignee}
                    onChange={(e) => setActAssignee(e.target.value)}
                    placeholder="Nome do responsável"
                    className="rounded-md border border-line-strong bg-canvas px-3 py-1.5 text-xs text-ink placeholder:text-ink-muted"
                  />
                )}
                <select
                  value={actPriority}
                  onChange={(e) => setActPriority(e.target.value as ActionItemPriority)}
                  aria-label="Prioridade"
                  className="rounded-md border border-line-strong bg-canvas px-3 py-1.5 text-xs text-ink"
                >
                  <option value="low">Prioridade baixa</option>
                  <option value="medium">Prioridade média</option>
                  <option value="high">Prioridade alta</option>
                </select>
              </div>
              <button
                type="button"
                onClick={() => void handleAddAction()}
                className="px-4 py-2 rounded-md bg-accent hover:bg-accent-hover text-white text-xs font-medium inline-flex items-center gap-1.5 cursor-pointer"
              >
                <Plus className="w-3.5 h-3.5" aria-hidden="true" />
                Criar ação
              </button>
            </div>
          </div>

          {actions.length === 0 ? (
            <EmptyState
              title="Nenhuma ação vinculada"
              description="Cadastre encaminhamentos e responsáveis diretamente nesta reunião."
            />
          ) : (
            <ul className="border border-line rounded-lg bg-surface divide-y divide-line">
              {actions.map((item) => (
                <li
                  key={item.id}
                  className="p-4 flex flex-col sm:flex-row sm:items-center justify-between gap-3"
                >
                  <div className="min-w-0">
                    <p
                      className={`text-sm font-medium ${
                        item.status === 'completed' ? 'line-through text-ink-muted' : 'text-ink'
                      }`}
                    >
                      {item.title}
                    </p>
                    <p className="mt-1 text-xs text-ink-muted flex flex-wrap items-center gap-2">
                      <ActionStatusText status={item.status} />
                      <span aria-hidden="true">·</span>
                      <ActionPriorityText priority={item.priority} />
                      <span aria-hidden="true">·</span>
                      <span>{item.assigneeName || 'Sem responsável'}</span>
                      <span aria-hidden="true">·</span>
                      <span className="font-mono tabular-nums">
                        {item.dueDate ? formatDatePtBr(item.dueDate) : 'Sem prazo'}
                      </span>
                    </p>
                  </div>
                  <div className="flex items-center gap-2 shrink-0">
                    <select
                      value={item.status}
                      onChange={(e) =>
                        void onSaveActionItem({
                          ...item,
                          status: e.target.value as ActionItemStatus,
                          updatedAt: new Date().toISOString(),
                        })
                      }
                      aria-label={`Alterar status de ${item.title}`}
                      className="rounded-md border border-line-strong bg-canvas px-2.5 py-1.5 text-xs text-ink"
                    >
                      <option value="pending">Pendente</option>
                      <option value="in_progress">Em execução</option>
                      <option value="completed">Concluída</option>
                      <option value="blocked">Bloqueada</option>
                    </select>
                    <button
                      type="button"
                      onClick={() => void onDeleteActionItem(item.id)}
                      aria-label={`Excluir ação ${item.title}`}
                      className="p-1.5 text-ink-muted hover:text-danger cursor-pointer"
                    >
                      <Trash2 className="w-4 h-4" />
                    </button>
                  </div>
                </li>
              ))}
            </ul>
          )}
        </div>
      )}

      {/* Files (RecordingFile upload + automatic transcription) tab */}
      {tab === 'files' && (
        <div className="space-y-5 max-w-3xl">
          <NoticeBox tone="info" title="Upload com transcrição automática (sem salvar áudio bruto)">
            Ao enviar um arquivo, ele é processado em memória por{' '}
            <strong>{activeTranscriptionProvider.name}</strong> ({activeTranscriptionProvider.vendor}
            ) via <code className="font-mono text-xs">/api/recordings/upload</code> e os trechos são
            salvos diretamente na aba <strong>Transcrição</strong>. Apenas os metadados do arquivo
            permanecem no banco local.
          </NoticeBox>

          <div
            onDragOver={(e) => {
              e.preventDefault();
              setIsDraggingFile(true);
            }}
            onDragLeave={() => setIsDraggingFile(false)}
            onDrop={(e) => {
              e.preventDefault();
              setIsDraggingFile(false);
              void handleFileMetadata(e.dataTransfer.files);
            }}
            className={`border border-dashed rounded-lg p-6 text-center transition-colors ${
              isDraggingFile
                ? 'border-accent bg-accent-soft/40'
                : 'border-line-strong bg-surface'
            }`}
          >
            <Upload className="w-6 h-6 text-ink-muted mx-auto" aria-hidden="true" />
            <p className="mt-2 text-sm font-medium text-ink">
              Arraste arquivos de áudio ou vídeo para transcrever
            </p>
            <p className="mt-1 text-xs text-ink-muted">
              MP3, WAV, M4A, OGG, OPUS, WEBM, FLAC, AAC, MP4 · Até{' '}
              {activeTranscriptionProvider.id === 'gemini_live' ? '18 MB (Gemini)' : '25 MB'}
            </p>
            <input
              ref={fileInputRef}
              type="file"
              multiple
              accept="audio/*,video/*,.mp3,.wav,.m4a,.ogg,.opus,.webm,.flac,.aac,.mp4,.mov,.mkv"
              onChange={(e) => void handleFileMetadata(e.target.files)}
              className="sr-only"
            />
            <button
              type="button"
              onClick={() => fileInputRef.current?.click()}
              className="mt-4 px-3.5 py-2 rounded-md bg-accent hover:bg-accent-hover text-xs font-medium text-white inline-flex items-center gap-1.5 cursor-pointer"
            >
              <Upload className="w-3.5 h-3.5" aria-hidden="true" />
              Enviar e transcrever arquivo
            </button>
          </div>

          {recordings.length === 0 ? (
            <EmptyState
              title="Nenhum arquivo enviado"
              description="Envie uma gravação de áudio ou vídeo para transcrevê-la automaticamente e anexar os trechos a esta reunião."
            />
          ) : (
            <ul className="border border-line rounded-lg bg-surface divide-y divide-line">
              {recordings.map((rec) => {
                const isBusy = uploadBusyIds.has(rec.id);
                const hasFileInMemory = pendingFilesMapRef.current.has(rec.id);
                const errText = uploadErrors[rec.id];
                return (
                  <li
                    key={rec.id}
                    className="p-4 flex flex-col sm:flex-row sm:items-center justify-between gap-3"
                  >
                    <div className="flex items-start gap-3 min-w-0">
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
                        <p className="text-xs text-ink-muted font-mono tabular-nums mt-0.5">
                          {formatFileSize(rec.sizeBytes)} · {rec.mimeType}
                          {rec.durationSeconds !== null
                            ? ` · ${formatDuration(rec.durationSeconds)}`
                            : ''}
                        </p>
                        <p
                          className={`text-xs mt-0.5 ${
                            isBusy
                              ? 'text-accent-text'
                              : rec.uploadStatus === 'transcribed'
                                ? 'text-ok'
                                : rec.uploadStatus === 'error'
                                  ? 'text-danger'
                                  : 'text-warn'
                          }`}
                        >
                          {isBusy
                            ? 'Enviando e transcrevendo áudio...'
                            : errText ||
                              (rec.uploadStatus === 'transcribed' && rec.notes
                                ? rec.notes
                                : RECORDING_STATUS_LABELS[rec.uploadStatus])}
                        </p>
                      </div>
                    </div>
                    <div className="flex items-center gap-2 shrink-0">
                      {!isBusy && rec.uploadStatus === 'transcribed' && (
                        <button
                          type="button"
                          onClick={() => setTab('transcript')}
                          className="px-2.5 py-1 rounded-md border border-line-strong bg-surface-elevated hover:bg-surface-hover text-xs font-medium text-ink cursor-pointer whitespace-nowrap"
                        >
                          Ver transcrição
                        </button>
                      )}
                      {!isBusy &&
                        hasFileInMemory &&
                        (rec.uploadStatus === 'error' ||
                          rec.uploadStatus === 'awaiting_server_pipeline') && (
                          <button
                            type="button"
                            onClick={() => {
                              if (confirmedUploadProvider === activeTranscriptionProvider.id) {
                                void transcribeRecordingFile(rec);
                              } else {
                                setUploadConsentQueue([rec]);
                                setUploadConsentOpen(true);
                              }
                            }}
                            className="px-2.5 py-1 rounded-md border border-line-strong bg-surface-elevated hover:bg-surface-hover text-xs font-medium text-ink cursor-pointer whitespace-nowrap"
                          >
                            {rec.uploadStatus === 'error' ? 'Tentar novamente' : 'Transcrever'}
                          </button>
                        )}
                      <button
                        type="button"
                        disabled={isBusy}
                        onClick={() => {
                          pendingFilesMapRef.current.delete(rec.id);
                          void onDeleteRecording(rec.id);
                        }}
                        aria-label={`Remover ${rec.fileName}`}
                        className="p-1.5 text-ink-muted hover:text-danger disabled:opacity-40 shrink-0 cursor-pointer"
                      >
                        <Trash2 className="w-4 h-4" />
                      </button>
                    </div>
                  </li>
                );
              })}
            </ul>
          )}
        </div>
      )}
      {/* Preview modal (Markdown & Document view) */}
      <MinutesPreviewModal
        open={previewOpen}
        bundle={previewOpen ? buildExportBundle() : null}
        hasUnsavedChanges={hasUnsavedMinutesChanges}
        exportingDocx={exportingDocx}
        onClose={() => setPreviewOpen(false)}
        onExportMarkdown={handleExportMarkdown}
        onExportDocx={() => void handleExportDocx()}
        onPrintPdf={handlePrintPdf}
      />

      {/* Dedicated A4 print portal (visible only during window.print()) */}
      <MinutesPrintPortal bundle={printBundle} />

      {/* Confirmed deletion modal for transcripts, minutes, and derived data */}
      <DeleteDerivedDataModal
        open={derivedDeletePreset !== null}
        preset={derivedDeletePreset ?? 'all_derived'}
        meetingTitle={meeting.title}
        transcriptCount={segments.length}
        hasMinutes={Boolean(minutes)}
        minutesApproved={isMinutesApproved(minutes)}
        actionCount={actions.length}
        onCancel={() => setDerivedDeletePreset(null)}
        onConfirm={handleConfirmDerivedDeletion}
      />

      {/* Confirmed deletion modal for a single transcript segment */}
      <ConfirmDialog
        open={Boolean(segmentDeleteTarget)}
        title="Excluir trecho da transcrição?"
        description={
          segmentDeleteTarget
            ? `O trecho "${segmentDeleteTarget.content.slice(0, 110)}${
                segmentDeleteTarget.content.length > 110 ? '…' : ''
              }" será removido permanentemente. Tarefas já cadastradas não são afetadas.`
            : ''
        }
        confirmLabel="Excluir trecho"
        danger
        onCancel={() => setSegmentDeleteTarget(null)}
        onConfirm={() => {
          if (!segmentDeleteTarget) return;
          const id = segmentDeleteTarget.id;
          setSegmentDeleteTarget(null);
          void onDeleteSegment(id);
        }}
      />
      {/* Confirmed consent modal before sending pre-recorded audio files */}
      <ConsentModal
        open={uploadConsentOpen}
        provider={activeTranscriptionProvider}
        sourceMode="file_upload"
        autoDetectLanguage={snapshot.providerSettings.autoDetectLanguage}
        fileSummary={
          uploadConsentQueue.length === 1
            ? uploadConsentQueue[0].fileName
            : uploadConsentQueue.length > 1
              ? `${uploadConsentQueue.length} arquivos selecionados`
              : undefined
        }
        onCancel={() => {
          setUploadConsentQueue([]);
          setUploadConsentOpen(false);
        }}
        onConfirm={() => void handleConfirmHistoryUploadConsent()}
      />

      {/* Link participant + save reusable voice pattern modal */}
      <LinkSpeakerModal
        open={Boolean(linkingSegment)}
        segmentExcerpt={linkingSegment?.content ?? ''}
        currentParticipantId={linkingSegment?.participantId ?? null}
        currentSpeakerName={linkingSegment?.speakerName ?? ''}
        speakerIdLabel={
          linkingSegment?.speakerId
            ? speakerLabelMap.get(linkingSegment.speakerId) ?? linkingSegment.speakerId
            : undefined
        }
        sameSpeakerSegmentCount={
          linkingSegment?.speakerId
            ? segments.filter((s) => s.speakerId === linkingSegment.speakerId).length
            : 1
        }
        hasVoiceSignature={Boolean(
          linkingSegment?.voiceSignature && linkingSegment.voiceSignature.length > 0,
        )}
        participants={participants.map((p) => ({
          id: p.id,
          name: p.name,
          role: p.role,
          email: p.email,
          department: p.department,
        }))}
        voiceProfiles={snapshot.voiceProfiles}
        onCancel={() => setLinkingSegment(null)}
        onConfirm={(choice) => {
          if (!linkingSegment) return;
          void handleConfirmLinkSpeaker(linkingSegment, choice);
        }}
      />
    </div>
  );
}
