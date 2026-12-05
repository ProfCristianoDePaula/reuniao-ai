import {
  ActionItem,
  CalendarEvent,
  Meeting,
  MeetingMinutes,
  MeetingModality,
  MeetingStatus,
  TranscriptSegment,
  WorkspaceSnapshot,
} from '../models/entities';
import { formatReliableDiarizationLabel } from './transcription/types';

export interface RagScopeFilters {
  meetingId: string | 'all';
  modality: MeetingModality | 'all';
  status: MeetingStatus | 'all';
  dateFrom: string; // YYYY-MM-DD or ''
  dateTo: string; // YYYY-MM-DD or ''
}

export interface RetrievedSegmentChunk {
  segmentId: string;
  meetingId: string;
  meetingTitle: string;
  meetingScheduledAt: string;
  speaker: string;
  timeLabel: string;
  text: string;
  score: number;
  lexicalScore: number;
  vectorScore?: number;
  matchedTerms: string[];
}

export interface ScopedMeetingSummary {
  id: string;
  title: string;
  objective: string;
  agenda: string;
  modality: MeetingModality;
  status: MeetingStatus;
  scheduledAt: string;
  durationSeconds: number;
  participantNames: string[];
  segmentCount: number;
  hasMinutes: boolean;
  openActionCount: number;
}

export interface ScopedMinutesRecord {
  meetingId: string;
  meetingTitle: string;
  summary: string;
  decisions: string[];
  nextSteps: string[];
  openQuestions: string[];
  updatedAt: string;
}

export interface ScopedActionRecord {
  id: string;
  meetingId: string;
  meetingTitle: string;
  title: string;
  description: string;
  assigneeName: string;
  dueDate: string | null;
  priority: ActionItem['priority'];
  status: ActionItem['status'];
}

export interface ScopedCalendarRecord {
  id: string;
  meetingId: string | null;
  meetingTitle: string | null;
  title: string;
  description: string;
  modality: CalendarEvent['modality'];
  startAt: string;
  endAt: string;
  locationOrLink: string;
  status: CalendarEvent['status'];
}

export interface ScopedToolsPayload {
  meetings: ScopedMeetingSummary[];
  minutes: ScopedMinutesRecord[];
  actions: ScopedActionRecord[];
  calendarEvents: ScopedCalendarRecord[];
}

export interface RagRetrievalResult {
  mode: 'lexical' | 'hybrid_embeddings';
  queryTokens: string[];
  totalScopedMeetings: number;
  totalScopedSegments: number;
  retrievedSegments: RetrievedSegmentChunk[];
  scopedToolsData: ScopedToolsPayload;
  fallbackNote?: string;
}

// Common Brazilian Portuguese stopwords ignored in lexical ranking
const PT_STOPWORDS = new Set([
  'a', 'ao', 'aos', 'aquela', 'aquelas', 'aquele', 'aqueles', 'aquilo', 'as', 'ate',
  'com', 'como', 'da', 'das', 'de', 'dela', 'delas', 'dele', 'deles', 'depois', 'do', 'dos',
  'e', 'ela', 'elas', 'ele', 'eles', 'em', 'entre', 'era', 'essa', 'essas', 'esse', 'esses',
  'esta', 'estao', 'estas', 'este', 'estes', 'eu', 'foi', 'foram', 'ha', 'isso', 'isto', 'ja',
  'la', 'lhe', 'lhes', 'lo', 'mas', 'me', 'mesmo', 'meu', 'meus', 'minha', 'minhas', 'muito',
  'na', 'nao', 'nas', 'nem', 'no', 'nos', 'nossa', 'nossas', 'nosso', 'nossos', 'num', 'numa',
  'o', 'os', 'ou', 'para', 'pela', 'pelas', 'pelo', 'pelos', 'por', 'qual', 'quais', 'quando',
  'que', 'quem', 'sao', 'se', 'sem', 'ser', 'seu', 'seus', 'sobre', 'sua', 'suas', 'tambem',
  'te', 'tem', 'ter', 'um', 'uma', 'umas', 'uns', 'voce', 'voces',
]);

export function normalizeText(raw: string): string {
  return raw
    .toLowerCase()
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '')
    .replace(/[^a-z0-9\s]/g, ' ')
    .replace(/\s+/g, ' ')
    .trim();
}

export function tokenizeQuery(raw: string): string[] {
  const norm = normalizeText(raw);
  if (!norm) return [];
  const rawTokens = norm.split(' ').filter((t) => t.length >= 2);
  const filtered = rawTokens.filter((t) => !PT_STOPWORDS.has(t));
  const unique = Array.from(new Set(filtered.length > 0 ? filtered : rawTokens));
  return unique.slice(0, 18);
}

/**
 * Filtra reuniões respeitando exclusivamente os registros existentes (não excluídos)
 * e os filtros de escopo escolhidos pelo usuário.
 */
export function filterMeetingsByScope(
  meetings: Meeting[],
  scope: RagScopeFilters,
): Meeting[] {
  return meetings.filter((m) => {
    if (scope.meetingId !== 'all' && m.id !== scope.meetingId) return false;
    if (scope.modality !== 'all' && m.modality !== scope.modality) return false;
    if (scope.status !== 'all' && m.status !== scope.status) return false;
    if (scope.dateFrom) {
      const mDate = m.scheduledAt.slice(0, 10);
      if (mDate < scope.dateFrom) return false;
    }
    if (scope.dateTo) {
      const mDate = m.scheduledAt.slice(0, 10);
      if (mDate > scope.dateTo) return false;
    }
    return true;
  });
}

function formatSegmentTime(seg: TranscriptSegment): string {
  if (seg.timestampLabel) return seg.timestampLabel;
  if (seg.capturedAt) {
    const d = new Date(seg.capturedAt);
    if (!Number.isNaN(d.getTime())) {
      return new Intl.DateTimeFormat('pt-BR', {
        hour: '2-digit',
        minute: '2-digit',
        second: '2-digit',
      }).format(d);
    }
  }
  return '';
}

function buildSpeakerLabel(
  seg: TranscriptSegment,
  meetingSpeakerMaps: Map<string, Map<string, number>>,
): string {
  if (seg.speakerName && seg.speakerName.trim()) return seg.speakerName.trim();
  if (!seg.speakerId) return '';
  let orderMap = meetingSpeakerMaps.get(seg.meetingId);
  if (!orderMap) {
    orderMap = new Map<string, number>();
    meetingSpeakerMaps.set(seg.meetingId, orderMap);
  }
  return formatReliableDiarizationLabel(seg.speakerId, orderMap);
}

/**
 * Recuperação lexical estilo BM25 simplificado (IDF real sobre o corpus do escopo +
 * normalização por comprimento + bônus por frase exata e correspondência no título/pauta).
 */
export function retrieveLexicalSegments(
  snapshot: WorkspaceSnapshot,
  query: string,
  scope: RagScopeFilters,
  maxSegments = 12,
): {
  queryTokens: string[];
  scopedMeetings: Meeting[];
  totalScopedSegments: number;
  candidates: RetrievedSegmentChunk[];
} {
  const scopedMeetings = filterMeetingsByScope(snapshot.meetings, scope);
  const meetingMap = new Map(scopedMeetings.map((m) => [m.id, m]));

  // Somente segmentos finais de reuniões presentes no escopo (respeita exclusões)
  const scopedSegments = snapshot.transcriptSegments.filter(
    (s) => meetingMap.has(s.meetingId) && s.status !== 'partial' && s.content.trim().length > 0,
  );

  const queryTokens = tokenizeQuery(query);
  const normalizedQuery = normalizeText(query);

  if (scopedSegments.length === 0) {
    return {
      queryTokens,
      scopedMeetings,
      totalScopedSegments: 0,
      candidates: [],
    };
  }

  const meetingSpeakerMaps = new Map<string, Map<string, number>>();
  const prepared = scopedSegments.map((seg) => {
    const meeting = meetingMap.get(seg.meetingId)!;
    const speaker = buildSpeakerLabel(seg, meetingSpeakerMaps);
    const normContent = normalizeText(seg.content);
    const normMeta = normalizeText(`${meeting.title} ${meeting.objective} ${speaker}`);
    const contentTokens = normContent ? normContent.split(' ') : [];
    const tokenFreq = new Map<string, number>();
    for (const tok of contentTokens) {
      tokenFreq.set(tok, (tokenFreq.get(tok) ?? 0) + 1);
    }
    return {
      seg,
      meeting,
      speaker,
      normContent,
      normMeta,
      contentLen: Math.max(1, contentTokens.length),
      tokenFreq,
    };
  });

  if (queryTokens.length === 0) {
    return {
      queryTokens,
      scopedMeetings,
      totalScopedSegments: scopedSegments.length,
      candidates: [],
    };
  }

  // Document frequency & average length for BM25
  const N = prepared.length;
  const avgLen = prepared.reduce((acc, d) => acc + d.contentLen, 0) / N;
  const df = new Map<string, number>();
  for (const qt of queryTokens) {
    let count = 0;
    for (const doc of prepared) {
      if (doc.normContent.includes(qt) || doc.normMeta.includes(qt)) {
        count += 1;
      }
    }
    df.set(qt, count);
  }

  const k1 = 1.4;
  const b = 0.75;
  const scored: RetrievedSegmentChunk[] = [];

  for (const doc of prepared) {
    let bm25 = 0;
    const matchedTerms: string[] = [];

    for (const qt of queryTokens) {
      const docFreq = df.get(qt) ?? 0;
      const idf = Math.log(1 + (N - docFreq + 0.5) / (docFreq + 0.5));

      let tf = doc.tokenFreq.get(qt) ?? 0;
      // Prefix / substring partial match for Portuguese inflections (plural/verb forms)
      if (tf === 0 && qt.length >= 4 && doc.normContent.includes(qt)) {
        tf = 0.7;
      }

      if (tf > 0) {
        const denom = tf + k1 * (1 - b + b * (doc.contentLen / avgLen));
        bm25 += idf * ((tf * (k1 + 1)) / denom);
        matchedTerms.push(qt);
      } else if (doc.normMeta.includes(qt)) {
        bm25 += idf * 0.35;
        matchedTerms.push(qt);
      }
    }

    // Exact phrase boost
    if (normalizedQuery.length >= 6 && doc.normContent.includes(normalizedQuery)) {
      bm25 += 2.5;
    }

    if (bm25 > 0) {
      scored.push({
        segmentId: doc.seg.id,
        meetingId: doc.meeting.id,
        meetingTitle: doc.meeting.title,
        meetingScheduledAt: doc.meeting.scheduledAt,
        speaker: doc.speaker,
        timeLabel: formatSegmentTime(doc.seg),
        text: doc.seg.content.trim().slice(0, 1200),
        score: Number(bm25.toFixed(4)),
        lexicalScore: Number(bm25.toFixed(4)),
        matchedTerms,
      });
    }
  }

  scored.sort((a, bItem) => bItem.score - a.score);

  return {
    queryTokens,
    scopedMeetings,
    totalScopedSegments: scopedSegments.length,
    candidates: scored.slice(0, maxSegments),
  };
}

/**
 * Monta payload estruturado e compacto (sem despejar transcrições inteiras)
 * para execução segura das ferramentas listarReunioes, consultarAta,
 * consultarAgenda e consultarTarefas dentro do escopo selecionado.
 */
export function buildScopedToolsPayload(
  snapshot: WorkspaceSnapshot,
  scope: RagScopeFilters,
): ScopedToolsPayload {
  const scopedMeetings = filterMeetingsByScope(snapshot.meetings, scope).slice(0, 60);
  const meetingMap = new Map(scopedMeetings.map((m) => [m.id, m]));

  const participantsByMeeting = new Map<string, string[]>();
  for (const p of snapshot.participants) {
    if (!meetingMap.has(p.meetingId)) continue;
    const list = participantsByMeeting.get(p.meetingId) ?? [];
    list.push(p.name);
    participantsByMeeting.set(p.meetingId, list);
  }

  const segmentCountByMeeting = new Map<string, number>();
  for (const s of snapshot.transcriptSegments) {
    if (!meetingMap.has(s.meetingId) || s.status === 'partial') continue;
    segmentCountByMeeting.set(s.meetingId, (segmentCountByMeeting.get(s.meetingId) ?? 0) + 1);
  }

  const minutesByMeeting = new Map<string, MeetingMinutes>();
  for (const mm of snapshot.meetingMinutes) {
    if (!meetingMap.has(mm.meetingId)) continue;
    minutesByMeeting.set(mm.meetingId, mm);
  }

  const openActionCountByMeeting = new Map<string, number>();
  for (const a of snapshot.actionItems) {
    if (!meetingMap.has(a.meetingId) || a.status === 'completed') continue;
    openActionCountByMeeting.set(a.meetingId, (openActionCountByMeeting.get(a.meetingId) ?? 0) + 1);
  }

  const meetings: ScopedMeetingSummary[] = scopedMeetings.map((m) => ({
    id: m.id,
    title: m.title,
    objective: m.objective.slice(0, 300),
    agenda: m.agenda.slice(0, 400),
    modality: m.modality,
    status: m.status,
    scheduledAt: m.scheduledAt,
    durationSeconds: m.durationSeconds,
    participantNames: (participantsByMeeting.get(m.id) ?? []).slice(0, 20),
    segmentCount: segmentCountByMeeting.get(m.id) ?? 0,
    hasMinutes: minutesByMeeting.has(m.id),
    openActionCount: openActionCountByMeeting.get(m.id) ?? 0,
  }));

  const minutes: ScopedMinutesRecord[] = scopedMeetings
    .filter((m) => minutesByMeeting.has(m.id))
    .slice(0, 25)
    .map((m) => {
      const mm = minutesByMeeting.get(m.id)!;
      return {
        meetingId: m.id,
        meetingTitle: m.title,
        summary: mm.summary.slice(0, 1200),
        decisions: mm.decisions.slice(0, 15),
        nextSteps: mm.nextSteps.slice(0, 15),
        openQuestions: mm.openQuestions.slice(0, 15),
        updatedAt: mm.updatedAt,
      };
    });

  const actions: ScopedActionRecord[] = snapshot.actionItems
    .filter((a) => meetingMap.has(a.meetingId))
    .slice(0, 80)
    .map((a) => ({
      id: a.id,
      meetingId: a.meetingId,
      meetingTitle: meetingMap.get(a.meetingId)?.title ?? 'Reunião',
      title: a.title,
      description: a.description.slice(0, 300),
      assigneeName: a.assigneeName,
      dueDate: a.dueDate,
      priority: a.priority,
      status: a.status,
    }));

  // Agenda: inclui eventos vinculados às reuniões do escopo e, quando escopo = "all", eventos avulsos também
  const calendarEvents: ScopedCalendarRecord[] = snapshot.calendarEvents
    .filter((ev) => {
      if (scope.meetingId !== 'all') {
        return ev.meetingId === scope.meetingId;
      }
      if (scope.modality !== 'all' && ev.modality !== scope.modality) return false;
      if (scope.dateFrom && ev.startAt.slice(0, 10) < scope.dateFrom) return false;
      if (scope.dateTo && ev.startAt.slice(0, 10) > scope.dateTo) return false;
      return true;
    })
    .slice(0, 80)
    .map((ev) => ({
      id: ev.id,
      meetingId: ev.meetingId,
      meetingTitle: ev.meetingId ? (meetingMap.get(ev.meetingId)?.title ?? null) : null,
      title: ev.title,
      description: ev.description.slice(0, 300),
      modality: ev.modality,
      startAt: ev.startAt,
      endAt: ev.endAt,
      locationOrLink: ev.locationOrLink.slice(0, 200),
      status: ev.status,
    }));

  return { meetings, minutes, actions, calendarEvents };
}

// In-memory embedding cache keyed by `${segmentId}:${updatedAt}` (purged on delete automatically)
const embeddingCache = new Map<string, number[]>();

export function cosineSimilarity(a: number[], b: number[]): number {
  const len = Math.min(a.length, b.length);
  if (len === 0) return 0;
  let dot = 0;
  let normA = 0;
  let normB = 0;
  for (let i = 0; i < len; i += 1) {
    dot += a[i] * b[i];
    normA += a[i] * a[i];
    normB += b[i] * b[i];
  }
  const denom = Math.sqrt(normA) * Math.sqrt(normB);
  return denom > 0 ? dot / denom : 0;
}

export function purgeDeletedEmbeddings(snapshot: WorkspaceSnapshot): void {
  const validKeys = new Set(
    snapshot.transcriptSegments.map((s) => `${s.id}:${s.updatedAt}`),
  );
  for (const key of embeddingCache.keys()) {
    if (!validKeys.has(key)) {
      embeddingCache.delete(key);
    }
  }
}

/**
 * Executa recuperação lexical (padrão) ou híbrida com embeddings (gemini-embedding-2)
 * quando explicitamente ativada pelo usuário e disponível no servidor.
 */
export async function runRagRetrieval(params: {
  snapshot: WorkspaceSnapshot;
  query: string;
  scope: RagScopeFilters;
  useEmbeddings: boolean;
  embedFn?: (texts: string[]) => Promise<number[][]>;
  maxSegments?: number;
}): Promise<RagRetrievalResult> {
  const { snapshot, query, scope, useEmbeddings, embedFn, maxSegments = 12 } = params;

  purgeDeletedEmbeddings(snapshot);

  const lexical = retrieveLexicalSegments(snapshot, query, scope, maxSegments);
  const scopedToolsData = buildScopedToolsPayload(snapshot, scope);

  if (!useEmbeddings || !embedFn || lexical.totalScopedSegments === 0) {
    return {
      mode: 'lexical',
      queryTokens: lexical.queryTokens,
      totalScopedMeetings: lexical.scopedMeetings.length,
      totalScopedSegments: lexical.totalScopedSegments,
      retrievedSegments: lexical.candidates,
      scopedToolsData,
    };
  }

  try {
    const meetingMap = new Map(lexical.scopedMeetings.map((m) => [m.id, m]));
    const scopedSegments = snapshot.transcriptSegments
      .filter(
        (s) => meetingMap.has(s.meetingId) && s.status !== 'partial' && s.content.trim().length > 0,
      )
      // Cap vector embedding pool to most recent 48 segments inside scope
      .slice(-48);

    const missingIndices: number[] = [];
    const textsToEmbed: string[] = [query.slice(0, 1200)];

    scopedSegments.forEach((seg, idx) => {
      const cacheKey = `${seg.id}:${seg.updatedAt}`;
      if (!embeddingCache.has(cacheKey)) {
        missingIndices.push(idx);
        const mTitle = meetingMap.get(seg.meetingId)?.title ?? '';
        textsToEmbed.push(`${mTitle}: ${seg.content}`.slice(0, 1200));
      }
    });

    const vectors = await embedFn(textsToEmbed);
    const queryVec = vectors[0];
    if (!queryVec || queryVec.length === 0) {
      throw new Error('Vetor de consulta vazio.');
    }

    missingIndices.forEach((segIdx, offset) => {
      const seg = scopedSegments[segIdx];
      const vec = vectors[offset + 1];
      if (vec && vec.length > 0) {
        embeddingCache.set(`${seg.id}:${seg.updatedAt}`, vec);
      }
    });

    const lexicalById = new Map(lexical.candidates.map((c) => [c.segmentId, c]));
    const maxLex = lexical.candidates.reduce((m, c) => Math.max(m, c.lexicalScore), 0) || 1;
    const meetingSpeakerMaps = new Map<string, Map<string, number>>();

    const hybrid: RetrievedSegmentChunk[] = [];
    for (const seg of scopedSegments) {
      const cacheKey = `${seg.id}:${seg.updatedAt}`;
      const vec = embeddingCache.get(cacheKey);
      const vecSim = vec ? Math.max(0, cosineSimilarity(queryVec, vec)) : 0;
      const lexEntry = lexicalById.get(seg.id);
      const normLex = lexEntry ? lexEntry.lexicalScore / maxLex : 0;
      const combined = 0.55 * vecSim + 0.45 * normLex;

      // Filter out clearly irrelevant segments
      if (combined < 0.22 && !lexEntry) continue;

      const meeting = meetingMap.get(seg.meetingId)!;
      hybrid.push({
        segmentId: seg.id,
        meetingId: meeting.id,
        meetingTitle: meeting.title,
        meetingScheduledAt: meeting.scheduledAt,
        speaker: lexEntry?.speaker ?? buildSpeakerLabel(seg, meetingSpeakerMaps),
        timeLabel: lexEntry?.timeLabel ?? formatSegmentTime(seg),
        text: seg.content.trim().slice(0, 1200),
        score: Number(combined.toFixed(4)),
        lexicalScore: lexEntry?.lexicalScore ?? 0,
        vectorScore: Number(vecSim.toFixed(4)),
        matchedTerms: lexEntry?.matchedTerms ?? [],
      });
    }

    hybrid.sort((a, b) => b.score - a.score);

    return {
      mode: 'hybrid_embeddings',
      queryTokens: lexical.queryTokens,
      totalScopedMeetings: lexical.scopedMeetings.length,
      totalScopedSegments: lexical.totalScopedSegments,
      retrievedSegments: hybrid.slice(0, maxSegments),
      scopedToolsData,
    };
  } catch (err) {
    return {
      mode: 'lexical',
      queryTokens: lexical.queryTokens,
      totalScopedMeetings: lexical.scopedMeetings.length,
      totalScopedSegments: lexical.totalScopedSegments,
      retrievedSegments: lexical.candidates,
      scopedToolsData,
      fallbackNote: `Embeddings indisponíveis (${
        err instanceof Error ? err.message : 'erro no servidor'
      }). Utilizada recuperação lexical por palavras-chave.`,
    };
  }
}

/**
 * Pesquisa por assunto no Histórico abrangendo título, objetivo, pauta, notas,
 * participantes, atas, ações e trechos reais da transcrição.
 */
export interface HistorySearchMatch {
  meeting: Meeting;
  matchedFields: string[];
  matchedSegmentCount: number;
  firstMatchedSegmentId: string | null;
  firstMatchedSnippet: string | null;
}

export function searchMeetingsBySubject(
  snapshot: WorkspaceSnapshot,
  query: string,
  modalityFilter: MeetingModality | 'all',
  statusFilter: MeetingStatus | 'all',
): HistorySearchMatch[] {
  const normQ = normalizeText(query);
  const tokens = tokenizeQuery(query);

  const results: HistorySearchMatch[] = [];

  for (const m of snapshot.meetings) {
    if (modalityFilter !== 'all' && m.modality !== modalityFilter) continue;
    if (statusFilter !== 'all' && m.status !== statusFilter) continue;

    if (!normQ) {
      results.push({
        meeting: m,
        matchedFields: [],
        matchedSegmentCount: 0,
        firstMatchedSegmentId: null,
        firstMatchedSnippet: null,
      });
      continue;
    }

    const matchesAllOrPhrase = (text: string): boolean => {
      const n = normalizeText(text);
      if (!n) return false;
      if (n.includes(normQ)) return true;
      return tokens.length > 0 && tokens.every((t) => n.includes(t));
    };

    const matchesAnyToken = (text: string): boolean => {
      const n = normalizeText(text);
      if (!n) return false;
      if (n.includes(normQ)) return true;
      return tokens.some((t) => n.includes(t));
    };

    const matchedFields: string[] = [];
    if (matchesAnyToken(m.title)) matchedFields.push('título');
    if (matchesAnyToken(m.objective)) matchedFields.push('objetivo');
    if (matchesAnyToken(m.agenda)) matchedFields.push('pauta');
    if (matchesAnyToken(m.notes)) matchedFields.push('observações');

    const participants = snapshot.participants.filter((p) => p.meetingId === m.id);
    if (participants.some((p) => matchesAnyToken(`${p.name} ${p.role} ${p.department}`))) {
      matchedFields.push('participantes');
    }

    const minutes = snapshot.meetingMinutes.find((mm) => mm.meetingId === m.id);
    if (
      minutes &&
      matchesAnyToken(
        `${minutes.summary} ${minutes.decisions.join(' ')} ${minutes.nextSteps.join(' ')} ${minutes.openQuestions.join(' ')}`,
      )
    ) {
      matchedFields.push('ata');
    }

    const actions = snapshot.actionItems.filter((a) => a.meetingId === m.id);
    if (actions.some((a) => matchesAnyToken(`${a.title} ${a.description} ${a.assigneeName}`))) {
      matchedFields.push('plano de ação');
    }

    const segments = snapshot.transcriptSegments.filter(
      (s) => s.meetingId === m.id && s.status !== 'partial',
    );
    const matchingSegments = segments.filter((s) =>
      matchesAllOrPhrase(s.content) || matchesAnyToken(s.content),
    );
    if (matchingSegments.length > 0) {
      matchedFields.push('transcrição');
    }

    if (matchedFields.length > 0) {
      results.push({
        meeting: m,
        matchedFields,
        matchedSegmentCount: matchingSegments.length,
        firstMatchedSegmentId: matchingSegments[0]?.id ?? null,
        firstMatchedSnippet: matchingSegments[0]?.content.slice(0, 140) ?? null,
      });
    }
  }

  return results;
}
