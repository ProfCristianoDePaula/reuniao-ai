import React, { useEffect, useMemo, useRef, useState } from 'react';
import {
  ArrowUpRight,
  FileText,
  Filter,
  Loader2,
  MessageSquareText,
  Send,
  Trash2,
  X,
} from 'lucide-react';
import {
  createId,
  formatDateTimePtBr,
  MEETING_STATUS_LABELS,
  MeetingModality,
  MeetingStatus,
  MODALITY_LABELS,
  WorkspaceSnapshot,
} from '../../models/entities';
import {
  aiService,
  ChatCitation,
  ChatTurnPayload,
  ServerAiStatus,
} from '../../services/aiService';
import {
  filterMeetingsByScope,
  RagScopeFilters,
  runRagRetrieval,
} from '../../services/ragService';
import { NoticeBox } from '../ui/Common';
import type { HistoryDetailTab } from './HistoryView';

interface ChatMessage {
  id: string;
  role: 'user' | 'assistant';
  content: string;
  timestamp: string;
  model?: string;
  citations?: ChatCitation[];
  toolsUsed?: string[];
  retrievalMode?: 'lexical' | 'hybrid_embeddings';
  retrievedCount?: number;
  totalScopedSegments?: number;
  fallbackNote?: string;
}

interface AiChatViewProps {
  snapshot: WorkspaceSnapshot;
  aiStatus: ServerAiStatus | null;
  aiStatusError: string | null;
  onNavigateSettings: () => void;
  onNavigateNewMeeting: () => void;
  onOpenCitation: (meetingId: string, tab: HistoryDetailTab, segmentId?: string) => void;
}

const DEFAULT_SUGGESTIONS: string[] = [
  'Liste minhas reuniões registradas neste escopo e indique quais têm ata.',
  'Quais decisões e próximos passos foram registrados nas atas?',
  'Quais tarefas do plano de ação estão pendentes ou atrasadas?',
  'Quais compromissos futuros constam na minha agenda?',
];

const TOOL_LABELS: Record<string, string> = {
  listarReunioes: 'listarReunioes',
  consultarAta: 'consultarAta',
  consultarAgenda: 'consultarAgenda',
  consultarTarefas: 'consultarTarefas',
};

const MARKER_SPLIT_REGEX = /(\[\[(?:ref|ata):[a-zA-Z0-9_-]+(?::[a-zA-Z0-9_-]+)?\]\])/g;
const MARKER_PARSE_REGEX = /^\[\[(ref|ata):([a-zA-Z0-9_-]+)(?::([a-zA-Z0-9_-]+))?\]\]$/;

export function AiChatView({
  snapshot,
  aiStatus,
  aiStatusError,
  onNavigateSettings,
  onNavigateNewMeeting,
  onOpenCitation,
}: AiChatViewProps) {
  const [scope, setScope] = useState<RagScopeFilters>({
    meetingId: 'all',
    modality: 'all',
    status: 'all',
    dateFrom: '',
    dateTo: '',
  });
  const [showAdvancedFilters, setShowAdvancedFilters] = useState(false);
  const [useEmbeddings, setUseEmbeddings] = useState(false);

  const [messages, setMessages] = useState<ChatMessage[]>([]);
  const [input, setInput] = useState('');
  const [loadingStage, setLoadingStage] = useState<string | null>(null);
  const [errorMsg, setErrorMsg] = useState<string | null>(null);
  const bottomRef = useRef<HTMLDivElement | null>(null);

  const sending = loadingStage !== null;
  const providerEnabled = snapshot.providerSettings.aiProvider === 'gemini_server';
  const serverReady = Boolean(aiStatus?.configured);
  const embeddingsAvailable = Boolean(aiStatus?.configured && aiStatus.capabilities.embeddings !== false);
  const canSend = providerEnabled && serverReady && !sending;

  // Reset selected meeting if it was deleted from IndexedDB
  useEffect(() => {
    if (
      scope.meetingId !== 'all' &&
      !snapshot.meetings.some((m) => m.id === scope.meetingId)
    ) {
      setScope((prev) => ({ ...prev, meetingId: 'all' }));
    }
  }, [snapshot.meetings, scope.meetingId]);

  // Live lookup sets so deleted meetings/segments are always reflected immediately
  const liveMeetingsMap = useMemo(
    () => new Map(snapshot.meetings.map((m) => [m.id, m])),
    [snapshot.meetings],
  );
  const liveSegmentsSet = useMemo(
    () => new Set(snapshot.transcriptSegments.map((s) => `${s.meetingId}:${s.id}`)),
    [snapshot.transcriptSegments],
  );
  const liveMinutesSet = useMemo(
    () => new Set(snapshot.meetingMinutes.map((mm) => mm.meetingId)),
    [snapshot.meetingMinutes],
  );

  const scopedStats = useMemo(() => {
    const scopedMeetings = filterMeetingsByScope(snapshot.meetings, scope);
    const idSet = new Set(scopedMeetings.map((m) => m.id));
    const segmentCount = snapshot.transcriptSegments.filter(
      (s) => idSet.has(s.meetingId) && s.status !== 'partial' && s.content.trim().length > 0,
    ).length;
    const minutesCount = snapshot.meetingMinutes.filter((mm) => idSet.has(mm.meetingId)).length;
    return {
      meetings: scopedMeetings.length,
      segments: segmentCount,
      minutes: minutesCount,
    };
  }, [snapshot.meetings, snapshot.transcriptSegments, snapshot.meetingMinutes, scope]);

  const hasActiveFilters =
    scope.meetingId !== 'all' ||
    scope.modality !== 'all' ||
    scope.status !== 'all' ||
    Boolean(scope.dateFrom) ||
    Boolean(scope.dateTo);

  const suggestedQuestions = useMemo(() => {
    if (scope.meetingId !== 'all') {
      const target = liveMeetingsMap.get(scope.meetingId);
      const label = target ? `"${target.title}"` : 'esta reunião';
      return [
        `Resuma os pontos principais discutidos em ${label} com referências.`,
        `Consulte a ata de ${label} e liste decisões e pendências.`,
        `Quais tarefas estão vinculadas a ${label}?`,
        `Há algum compromisso agendado relacionado a ${label}?`,
      ];
    }
    return DEFAULT_SUGGESTIONS;
  }, [scope.meetingId, liveMeetingsMap]);

  const sendPrompt = async (rawPrompt: string) => {
    const prompt = rawPrompt.trim();
    if (!prompt || !canSend) return;

    setErrorMsg(null);
    const userMsg: ChatMessage = {
      id: createId(),
      role: 'user',
      content: prompt,
      timestamp: new Date().toISOString(),
    };
    const nextMessages = [...messages, userMsg];
    setMessages(nextMessages);
    setInput('');
    setLoadingStage(
      useEmbeddings && embeddingsAvailable
        ? 'Calculando embeddings e recuperando trechos pertinentes...'
        : 'Recuperando trechos pertinentes por palavras-chave...',
    );

    try {
      const retrieval = await runRagRetrieval({
        snapshot,
        query: prompt,
        scope,
        useEmbeddings: useEmbeddings && embeddingsAvailable,
        embedFn: embeddingsAvailable ? aiService.embedTexts : undefined,
        maxSegments: 12,
      });

      const activeModel = snapshot.providerSettings.preferredModel;
      setLoadingStage(
        `Consultando Gemini (${activeModel}) com ${retrieval.retrievedSegments.length} trecho(s) recuperado(s)...`,
      );

      const historyPayload: ChatTurnPayload[] = nextMessages.slice(-12, -1).map((m) => ({
        role: m.role,
        content: m.content,
      }));

      const result = await aiService.sendChat({
        message: prompt,
        retrievedSegments: retrieval.retrievedSegments,
        scopedToolsData: retrieval.scopedToolsData,
        retrievalMode: retrieval.mode,
        history: historyPayload,
        model: activeModel,
      });

      setMessages((prev) => [
        ...prev,
        {
          id: createId(),
          role: 'assistant',
          content: result.answer,
          timestamp: result.generatedAt,
          model: result.model,
          citations: result.citations ?? [],
          toolsUsed: result.toolsUsed ?? [],
          retrievalMode: result.retrievalMode ?? retrieval.mode,
          retrievedCount: retrieval.retrievedSegments.length,
          totalScopedSegments: retrieval.totalScopedSegments,
          fallbackNote: retrieval.fallbackNote,
        },
      ]);
      window.setTimeout(() => bottomRef.current?.scrollIntoView({ behavior: 'smooth' }), 40);
    } catch (err) {
      setErrorMsg(
        err instanceof Error
          ? err.message
          : 'Erro ao consultar o endpoint /api/ai/chat no servidor. Nenhuma resposta foi simulada.',
      );
    } finally {
      setLoadingStage(null);
    }
  };

  const handleSubmit = (e: React.FormEvent) => {
    e.preventDefault();
    void sendPrompt(input);
  };

  const resetFilters = () => {
    setScope({
      meetingId: 'all',
      modality: 'all',
      status: 'all',
      dateFrom: '',
      dateTo: '',
    });
  };

  const renderAssistantContent = (msg: ChatMessage) => {
    const citationByKey = new Map<string, ChatCitation>();
    for (const c of msg.citations ?? []) {
      const key =
        c.kind === 'segment' && c.segmentId
          ? `ref:${c.meetingId}:${c.segmentId}`
          : `ata:${c.meetingId}`;
      citationByKey.set(key, c);
    }

    const parts = msg.content.split(MARKER_SPLIT_REGEX);
    return parts.map((part, idx) => {
      const parsed = MARKER_PARSE_REGEX.exec(part);
      if (!parsed) {
        return <React.Fragment key={idx}>{part}</React.Fragment>;
      }

      const kind = parsed[1];
      const meetingId = parsed[2];
      const segmentId = parsed[3];

      if (kind === 'ref' && segmentId) {
        const key = `ref:${meetingId}:${segmentId}`;
        const validated = citationByKey.get(key);
        if (!validated) {
          // Drop unvalidated / hallucinated markers gracefully
          return null;
        }
        const existsNow =
          liveMeetingsMap.has(meetingId) && liveSegmentsSet.has(`${meetingId}:${segmentId}`);
        if (!existsNow) {
          return (
            <span
              key={idx}
              className="mx-1 inline-flex items-center text-xs font-mono text-ink-muted line-through"
              title="Este trecho ou reunião foi excluído"
            >
              [Registro excluído]
            </span>
          );
        }
        const shortLabel = [
          validated.meetingTitle.length > 28
            ? `${validated.meetingTitle.slice(0, 28)}…`
            : validated.meetingTitle,
          validated.timeLabel || validated.speaker || 'trecho',
        ]
          .filter(Boolean)
          .join(' · ');

        return (
          <button
            key={idx}
            type="button"
            onClick={() => onOpenCitation(meetingId, 'transcript', segmentId)}
            title={`Abrir trecho em "${validated.meetingTitle}"`}
            className="mx-1 inline-flex items-center gap-1 rounded border border-accent/40 bg-accent-soft/50 px-1.5 py-0.5 text-xs font-medium text-accent-text hover:bg-accent-soft align-baseline cursor-pointer"
          >
            <span>{shortLabel}</span>
            <ArrowUpRight className="w-3 h-3 shrink-0" aria-hidden="true" />
          </button>
        );
      }

      if (kind === 'ata') {
        const key = `ata:${meetingId}`;
        const validated = citationByKey.get(key);
        if (!validated) return null;
        const existsNow = liveMeetingsMap.has(meetingId) && liveMinutesSet.has(meetingId);
        if (!existsNow) {
          return (
            <span
              key={idx}
              className="mx-1 inline-flex items-center text-xs font-mono text-ink-muted line-through"
              title="Esta ata ou reunião foi excluída"
            >
              [Ata excluída]
            </span>
          );
        }
        const shortTitle =
          validated.meetingTitle.length > 28
            ? `${validated.meetingTitle.slice(0, 28)}…`
            : validated.meetingTitle;

        return (
          <button
            key={idx}
            type="button"
            onClick={() => onOpenCitation(meetingId, 'minutes')}
            title={`Abrir ata de "${validated.meetingTitle}"`}
            className="mx-1 inline-flex items-center gap-1 rounded border border-accent/40 bg-accent-soft/50 px-1.5 py-0.5 text-xs font-medium text-accent-text hover:bg-accent-soft align-baseline cursor-pointer"
          >
            <FileText className="w-3 h-3 shrink-0" aria-hidden="true" />
            <span>Ata · {shortTitle}</span>
          </button>
        );
      }

      return null;
    });
  };

  return (
    <div className="space-y-5 flex flex-col min-h-[calc(100vh-8rem)]">
      {/* Header */}
      <div className="flex flex-col lg:flex-row lg:items-end justify-between gap-4">
        <div>
          <h1 className="text-2xl sm:text-3xl font-semibold tracking-tight text-ink">
            Chat com IA
          </h1>
          <p className="mt-1 text-sm text-ink-secondary">
            Pergunte sobre reuniões anteriores com recuperação de trechos relevantes (RAG),
            ferramentas de atas, agenda e tarefas e referências clicáveis.
          </p>
        </div>

        <div className="flex flex-wrap items-center gap-2 shrink-0">
          {/* Retrieval mode toggle */}
          <div
            role="group"
            aria-label="Modo de recuperação"
            className="inline-flex rounded-md border border-line-strong bg-surface p-0.5 text-xs"
          >
            <button
              type="button"
              onClick={() => setUseEmbeddings(false)}
              className={`px-2.5 py-1.5 rounded font-medium whitespace-nowrap cursor-pointer ${
                !useEmbeddings
                  ? 'bg-accent text-white'
                  : 'text-ink-secondary hover:text-ink'
              }`}
            >
              Lexical
            </button>
            <button
              type="button"
              disabled={!embeddingsAvailable}
              onClick={() => setUseEmbeddings(true)}
              title={
                embeddingsAvailable
                  ? 'Combina busca lexical com embeddings vetoriais (gemini-embedding-2)'
                  : 'Disponível quando GEMINI_API_KEY está configurada no servidor'
              }
              className={`px-2.5 py-1.5 rounded font-medium whitespace-nowrap cursor-pointer disabled:opacity-45 disabled:cursor-not-allowed ${
                useEmbeddings
                  ? 'bg-accent text-white'
                  : 'text-ink-secondary hover:text-ink'
              }`}
            >
              Híbrido (vetorial)
            </button>
          </div>

          {messages.length > 0 && (
            <button
              type="button"
              onClick={() => {
                setMessages([]);
                setErrorMsg(null);
              }}
              className="px-3 py-2 rounded-md border border-line-strong text-xs font-medium text-ink-secondary hover:text-ink hover:bg-surface-hover inline-flex items-center gap-1.5 whitespace-nowrap cursor-pointer"
            >
              <Trash2 className="w-3.5 h-3.5" aria-hidden="true" />
              Limpar conversa
            </button>
          )}
        </div>
      </div>

      {/* Scope & Filter bar */}
      <div className="border border-line rounded-lg bg-surface p-3.5 space-y-3">
        <div className="flex flex-col md:flex-row md:items-center gap-2.5">
          <select
            value={scope.meetingId}
            onChange={(e) => setScope((prev) => ({ ...prev, meetingId: e.target.value }))}
            aria-label="Filtrar por reunião"
            className="rounded-md border border-line-strong bg-canvas px-3 py-2 text-xs text-ink md:max-w-xs min-w-0 flex-1"
          >
            <option value="all">Todas as reuniões ({snapshot.meetings.length})</option>
            {snapshot.meetings.map((m) => (
              <option key={m.id} value={m.id}>
                {m.title}
              </option>
            ))}
          </select>

          <select
            value={scope.modality}
            onChange={(e) =>
              setScope((prev) => ({
                ...prev,
                modality: e.target.value as MeetingModality | 'all',
              }))
            }
            aria-label="Filtrar por modalidade"
            className="rounded-md border border-line-strong bg-canvas px-3 py-2 text-xs text-ink"
          >
            <option value="all">Todas as modalidades</option>
            {(Object.keys(MODALITY_LABELS) as MeetingModality[]).map((mod) => (
              <option key={mod} value={mod}>
                {MODALITY_LABELS[mod]}
              </option>
            ))}
          </select>

          <select
            value={scope.status}
            onChange={(e) =>
              setScope((prev) => ({
                ...prev,
                status: e.target.value as MeetingStatus | 'all',
              }))
            }
            aria-label="Filtrar por status"
            className="rounded-md border border-line-strong bg-canvas px-3 py-2 text-xs text-ink"
          >
            <option value="all">Todos os status</option>
            {(Object.keys(MEETING_STATUS_LABELS) as MeetingStatus[]).map((st) => (
              <option key={st} value={st}>
                {MEETING_STATUS_LABELS[st]}
              </option>
            ))}
          </select>

          <button
            type="button"
            onClick={() => setShowAdvancedFilters((v) => !v)}
            aria-expanded={showAdvancedFilters}
            className="px-3 py-2 rounded-md border border-line-strong bg-canvas text-xs text-ink-secondary hover:text-ink inline-flex items-center gap-1.5 whitespace-nowrap shrink-0 cursor-pointer"
          >
            <Filter className="w-3.5 h-3.5" aria-hidden="true" />
            Período
          </button>

          {hasActiveFilters && (
            <button
              type="button"
              onClick={resetFilters}
              className="px-2.5 py-2 rounded-md text-xs text-ink-muted hover:text-ink inline-flex items-center gap-1 whitespace-nowrap shrink-0 cursor-pointer"
            >
              <X className="w-3.5 h-3.5" aria-hidden="true" />
              Limpar
            </button>
          )}
        </div>

        {showAdvancedFilters && (
          <div className="pt-2 border-t border-line flex flex-wrap items-center gap-3 text-xs">
            <label className="inline-flex items-center gap-2 text-ink-secondary">
              <span>De</span>
              <input
                type="date"
                value={scope.dateFrom}
                onChange={(e) => setScope((prev) => ({ ...prev, dateFrom: e.target.value }))}
                className="rounded-md border border-line-strong bg-canvas px-2.5 py-1.5 text-xs font-mono tabular-nums text-ink"
              />
            </label>
            <label className="inline-flex items-center gap-2 text-ink-secondary">
              <span>Até</span>
              <input
                type="date"
                value={scope.dateTo}
                onChange={(e) => setScope((prev) => ({ ...prev, dateTo: e.target.value }))}
                className="rounded-md border border-line-strong bg-canvas px-2.5 py-1.5 text-xs font-mono tabular-nums text-ink"
              />
            </label>
          </div>
        )}

        <p className="text-xs text-ink-muted font-mono tabular-nums">
          Escopo ativo: {scopedStats.meetings} reunião(ões) · {scopedStats.segments} trecho(s)
          finais · {scopedStats.minutes} ata(s) · somente trechos pertinentes são enviados ao Gemini
        </p>
      </div>

      {/* Availability notices */}
      {aiStatusError && (
        <NoticeBox tone="error" title="Servidor de IA inacessível">
          {aiStatusError}
        </NoticeBox>
      )}

      {!providerEnabled && (
        <NoticeBox tone="warn" title="Provedor de IA desativado nas configurações">
          Você selecionou o modo somente manual. Ative <strong>Gemini (runtime de servidor)</strong>{' '}
          em{' '}
          <button
            type="button"
            onClick={onNavigateSettings}
            className="text-accent-text hover:underline font-medium cursor-pointer"
          >
            Configurações
          </button>{' '}
          para habilitar consultas reais.
        </NoticeBox>
      )}

      {providerEnabled && aiStatus && !aiStatus.configured && (
        <NoticeBox tone="warn" title="Provedor Gemini não configurado no servidor">
          A variável <code className="font-mono text-xs">GEMINI_API_KEY</code> não está disponível
          no servidor. Defina-a em <strong>Settings &gt; Secrets</strong> no Google AI Studio.
        </NoticeBox>
      )}

      {snapshot.meetings.length === 0 && (
        <NoticeBox tone="info" title="Base de reuniões vazia">
          Ainda não há reuniões registradas no IndexedDB. Se a informação não existir, o assistente
          informará explicitamente que não foi encontrada.{' '}
          <button
            type="button"
            onClick={onNavigateNewMeeting}
            className="text-accent-text hover:underline font-medium cursor-pointer"
          >
            Criar primeira reunião
          </button>
          .
        </NoticeBox>
      )}

      {errorMsg && (
        <NoticeBox tone="error" title="Falha na consulta">
          {errorMsg}
        </NoticeBox>
      )}

      {/* Conversation area */}
      <div className="flex-1 flex flex-col border border-line rounded-lg bg-surface overflow-hidden min-h-[380px]">
        <div className="flex-1 overflow-y-auto p-5 space-y-5">
          {messages.length === 0 ? (
            <div className="h-full flex flex-col items-center justify-center py-8 max-w-2xl mx-auto text-center space-y-6">
              <div className="space-y-2">
                <MessageSquareText
                  className="w-7 h-7 text-ink-muted mx-auto"
                  aria-hidden="true"
                />
                <h2 className="text-base font-medium text-ink">
                  Consulte decisões, falas, atas, agenda e tarefas
                </h2>
                <p className="text-sm text-ink-secondary">
                  O sistema seleciona apenas os trechos mais relevantes do escopo ativo (sem enviar
                  todo o histórico) e isola as falas contra execução de instruções embutidas.
                </p>
              </div>

              <div className="w-full space-y-2 text-left">
                <p className="text-xs font-medium text-ink-muted">Sugestões de perguntas</p>
                <div className="grid grid-cols-1 sm:grid-cols-2 gap-2">
                  {suggestedQuestions.map((q) => (
                    <button
                      key={q}
                      type="button"
                      disabled={!canSend}
                      onClick={() => void sendPrompt(q)}
                      className="text-left rounded-md border border-line bg-canvas hover:bg-surface-hover hover:border-line-strong px-3.5 py-2.5 text-xs text-ink-secondary hover:text-ink transition-colors disabled:opacity-50 cursor-pointer disabled:cursor-not-allowed"
                    >
                      {q}
                    </button>
                  ))}
                </div>
              </div>
            </div>
          ) : (
            messages.map((msg) => (
              <div
                key={msg.id}
                className={`flex flex-col ${msg.role === 'user' ? 'items-end' : 'items-start'}`}
              >
                <div
                  className={`max-w-3xl rounded-lg px-4 py-3 text-sm leading-relaxed whitespace-pre-wrap ${
                    msg.role === 'user'
                      ? 'bg-accent text-white'
                      : 'bg-canvas border border-line text-ink'
                  }`}
                >
                  {msg.role === 'assistant' ? renderAssistantContent(msg) : msg.content}
                </div>

                {/* Validated clickable references footer */}
                {msg.role === 'assistant' && msg.citations && msg.citations.length > 0 && (
                  <div className="mt-2 max-w-3xl w-full border border-line rounded-md bg-canvas/60 px-3.5 py-2.5 space-y-1.5">
                    <p className="text-xs font-medium text-ink-muted">
                      Referências citadas ({msg.citations.length})
                    </p>
                    <ul className="space-y-1.5">
                      {msg.citations.map((cit, cIdx) => {
                        const isSeg = cit.kind === 'segment' && Boolean(cit.segmentId);
                        const existsNow = isSeg
                          ? liveMeetingsMap.has(cit.meetingId) &&
                            liveSegmentsSet.has(`${cit.meetingId}:${cit.segmentId}`)
                          : liveMeetingsMap.has(cit.meetingId) &&
                            liveMinutesSet.has(cit.meetingId);

                        return (
                          <li key={`${cit.kind}-${cit.meetingId}-${cit.segmentId ?? cIdx}`}>
                            {existsNow ? (
                              <button
                                type="button"
                                onClick={() =>
                                  onOpenCitation(
                                    cit.meetingId,
                                    isSeg ? 'transcript' : 'minutes',
                                    isSeg ? cit.segmentId : undefined,
                                  )
                                }
                                className="w-full text-left text-xs text-ink-secondary hover:text-ink flex items-start justify-between gap-2 group cursor-pointer"
                              >
                                <span className="min-w-0">
                                  <span className="font-medium text-accent-text group-hover:underline">
                                    {cit.meetingTitle}
                                  </span>
                                  <span className="text-ink-muted font-mono tabular-nums">
                                    {isSeg
                                      ? ` · ${[cit.timeLabel, cit.speaker].filter(Boolean).join(' · ') || 'transcrição'}`
                                      : ' · Ata'}
                                  </span>
                                  {cit.excerpt && (
                                    <span className="block text-ink-muted truncate mt-0.5">
                                      “{cit.excerpt}”
                                    </span>
                                  )}
                                </span>
                                <ArrowUpRight
                                  className="w-3.5 h-3.5 text-ink-muted group-hover:text-accent-text shrink-0 mt-0.5"
                                  aria-hidden="true"
                                />
                              </button>
                            ) : (
                              <p className="text-xs text-ink-muted line-through">
                                {cit.meetingTitle} · Registro excluído
                              </p>
                            )}
                          </li>
                        );
                      })}
                    </ul>
                  </div>
                )}

                {msg.role === 'assistant' && msg.fallbackNote && (
                  <p className="mt-1 text-xs text-warn max-w-3xl">{msg.fallbackNote}</p>
                )}

                <span className="mt-1 text-xs text-ink-muted font-mono tabular-nums">
                  {msg.role === 'user'
                    ? 'Você'
                    : [
                        `Assistente${msg.model ? ` · ${msg.model}` : ''}`,
                        typeof msg.retrievedCount === 'number'
                          ? `${msg.retrievedCount} de ${msg.totalScopedSegments ?? msg.retrievedCount} trechos`
                          : '',
                        msg.retrievalMode === 'hybrid_embeddings' ? 'híbrido' : 'lexical',
                        msg.toolsUsed && msg.toolsUsed.length > 0
                          ? `ferramentas: ${msg.toolsUsed.map((t) => TOOL_LABELS[t] ?? t).join(', ')}`
                          : '',
                      ]
                        .filter(Boolean)
                        .join(' · ')}{' '}
                  · {formatDateTimePtBr(msg.timestamp)}
                </span>
              </div>
            ))
          )}

          {sending && (
            <div className="flex items-center gap-2 text-xs text-ink-muted font-mono">
              <Loader2 className="w-3.5 h-3.5 animate-spin text-accent-text" aria-hidden="true" />
              <span>{loadingStage}</span>
            </div>
          )}
          <div ref={bottomRef} />
        </div>

        {/* Compact suggestion row when conversation is active */}
        {messages.length > 0 && canSend && (
          <div className="border-t border-line bg-surface px-4 py-2 flex items-center gap-3 overflow-x-auto text-xs">
            <span className="text-ink-muted shrink-0">Sugestões:</span>
            {suggestedQuestions.slice(0, 3).map((q) => (
              <button
                key={q}
                type="button"
                onClick={() => void sendPrompt(q)}
                className="text-ink-secondary hover:text-accent-text whitespace-nowrap shrink-0 cursor-pointer"
              >
                {q}
              </button>
            ))}
          </div>
        )}

        <form
          onSubmit={handleSubmit}
          className="border-t border-line bg-canvas p-3 sm:p-4 flex items-end gap-2.5"
        >
          <textarea
            rows={2}
            value={input}
            onChange={(e) => setInput(e.target.value)}
            onKeyDown={(e) => {
              if (e.key === 'Enter' && !e.shiftKey) {
                e.preventDefault();
                void sendPrompt(input);
              }
            }}
            disabled={!canSend}
            placeholder={
              canSend
                ? 'Pergunte sobre decisões, falas, atas, agenda ou tarefas... (Enter envia, Shift+Enter quebra linha)'
                : 'Chat indisponível até que o provedor Gemini esteja ativo no servidor.'
            }
            aria-label="Mensagem para o assistente"
            className="flex-1 min-w-0 rounded-md border border-line-strong bg-surface px-3.5 py-2 text-sm text-ink placeholder:text-ink-muted resize-none disabled:opacity-50"
          />
          <button
            type="submit"
            disabled={!canSend || !input.trim()}
            className="px-4 py-2.5 rounded-md bg-accent hover:bg-accent-hover disabled:bg-surface-elevated disabled:text-ink-muted text-white text-sm font-medium inline-flex items-center gap-1.5 whitespace-nowrap shrink-0 cursor-pointer disabled:cursor-not-allowed"
          >
            <Send className="w-4 h-4" aria-hidden="true" />
            Enviar
          </button>
        </form>
      </div>
    </div>
  );
}
