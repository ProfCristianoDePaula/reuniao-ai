import {
  ActionItem,
  CalendarEvent,
  DEFAULT_PROVIDER_SETTINGS,
  Meeting,
  MeetingMinutes,
  Participant,
  ProviderSettings,
  RecordingFile,
  SpeakerVoiceProfile,
  TranscriptSegment,
  WorkspaceSnapshot,
} from '../models/entities';

const DB_NAME = 'meeting_ai_workspace_db';
const DB_VERSION = 2;

export const STORES = {
  meetings: 'meetings',
  participants: 'participants',
  recordingFiles: 'recording_files',
  transcriptSegments: 'transcript_segments',
  meetingMinutes: 'meeting_minutes',
  actionItems: 'action_items',
  calendarEvents: 'calendar_events',
  speakerVoiceProfiles: 'speaker_voice_profiles',
  providerSettings: 'provider_settings',
} as const;

export type StoreName = (typeof STORES)[keyof typeof STORES];

export class StorageError extends Error {
  constructor(message: string, public readonly cause?: unknown) {
    super(message);
    this.name = 'StorageError';
  }
}

const FORBIDDEN_SECRET_KEYS = new Set([
  'apiKey',
  'api_key',
  'secret',
  'token',
  'password',
  'accessToken',
  'refreshToken',
  'privateKey',
  'audioBlob',
  'rawAudio',
  'audioBase64',
]);

function assertSafeRecord(record: unknown): void {
  if (!record || typeof record !== 'object') return;
  const obj = record as Record<string, unknown>;
  for (const [key, value] of Object.entries(obj)) {
    if (FORBIDDEN_SECRET_KEYS.has(key)) {
      throw new StorageError(
        `Operação bloqueada por política de segurança: o campo "${key}" não pode ser persistido no navegador.`,
      );
    }
    if (typeof Blob !== 'undefined' && value instanceof Blob) {
      throw new StorageError(
        'Operação bloqueada por política de segurança: áudio bruto ou arquivos binários não são gravados no navegador.',
      );
    }
    if (value instanceof ArrayBuffer || ArrayBuffer.isView(value)) {
      throw new StorageError(
        'Operação bloqueada por política de segurança: buffers binários não são gravados no navegador.',
      );
    }
  }
}

let dbPromise: Promise<IDBDatabase> | null = null;

function openDatabase(): Promise<IDBDatabase> {
  if (typeof indexedDB === 'undefined') {
    return Promise.reject(
      new StorageError(
        'IndexedDB não está disponível neste navegador ou modo de navegação. Verifique as permissões de armazenamento local.',
      ),
    );
  }

  if (dbPromise) return dbPromise;

  dbPromise = new Promise<IDBDatabase>((resolve, reject) => {
    const request = indexedDB.open(DB_NAME, DB_VERSION);

    request.onupgradeneeded = () => {
      const db = request.result;

      if (!db.objectStoreNames.contains(STORES.meetings)) {
        const store = db.createObjectStore(STORES.meetings, { keyPath: 'id' });
        store.createIndex('scheduledAt', 'scheduledAt', { unique: false });
        store.createIndex('status', 'status', { unique: false });
        store.createIndex('modality', 'modality', { unique: false });
      }

      if (!db.objectStoreNames.contains(STORES.participants)) {
        const store = db.createObjectStore(STORES.participants, { keyPath: 'id' });
        store.createIndex('meetingId', 'meetingId', { unique: false });
      }

      if (!db.objectStoreNames.contains(STORES.recordingFiles)) {
        const store = db.createObjectStore(STORES.recordingFiles, { keyPath: 'id' });
        store.createIndex('meetingId', 'meetingId', { unique: false });
      }

      if (!db.objectStoreNames.contains(STORES.transcriptSegments)) {
        const store = db.createObjectStore(STORES.transcriptSegments, { keyPath: 'id' });
        store.createIndex('meetingId', 'meetingId', { unique: false });
        store.createIndex('participantId', 'participantId', { unique: false });
      }

      if (!db.objectStoreNames.contains(STORES.meetingMinutes)) {
        const store = db.createObjectStore(STORES.meetingMinutes, { keyPath: 'id' });
        store.createIndex('meetingId', 'meetingId', { unique: true });
      }

      if (!db.objectStoreNames.contains(STORES.actionItems)) {
        const store = db.createObjectStore(STORES.actionItems, { keyPath: 'id' });
        store.createIndex('meetingId', 'meetingId', { unique: false });
        store.createIndex('participantId', 'participantId', { unique: false });
        store.createIndex('status', 'status', { unique: false });
        store.createIndex('dueDate', 'dueDate', { unique: false });
      }

      if (!db.objectStoreNames.contains(STORES.calendarEvents)) {
        const store = db.createObjectStore(STORES.calendarEvents, { keyPath: 'id' });
        store.createIndex('meetingId', 'meetingId', { unique: false });
        store.createIndex('startAt', 'startAt', { unique: false });
      }

      if (!db.objectStoreNames.contains(STORES.speakerVoiceProfiles)) {
        const store = db.createObjectStore(STORES.speakerVoiceProfiles, { keyPath: 'id' });
        store.createIndex('personName', 'personName', { unique: false });
      }

      if (!db.objectStoreNames.contains(STORES.providerSettings)) {
        db.createObjectStore(STORES.providerSettings, { keyPath: 'id' });
      }
    };

    request.onsuccess = () => {
      const db = request.result;
      db.onversionchange = () => {
        db.close();
        dbPromise = null;
      };
      resolve(db);
    };

    request.onerror = () => {
      dbPromise = null;
      reject(
        new StorageError(
          'Não foi possível abrir o banco de dados local IndexedDB.',
          request.error,
        ),
      );
    };

    request.onblocked = () => {
      reject(
        new StorageError(
          'A atualização do banco local está bloqueada por outra aba aberta do Meeting AI.',
        ),
      );
    };
  });

  return dbPromise;
}

function wrapRequest<T>(req: IDBRequest<T>, errorMessage: string): Promise<T> {
  return new Promise<T>((resolve, reject) => {
    req.onsuccess = () => resolve(req.result);
    req.onerror = () => reject(new StorageError(errorMessage, req.error));
  });
}

function waitTransaction(tx: IDBTransaction, errorMessage: string): Promise<void> {
  return new Promise<void>((resolve, reject) => {
    tx.oncomplete = () => resolve();
    tx.onerror = () => reject(new StorageError(errorMessage, tx.error));
    tx.onabort = () => reject(new StorageError(errorMessage, tx.error));
  });
}

async function getAllFromStore<T>(storeName: StoreName): Promise<T[]> {
  const db = await openDatabase();
  const tx = db.transaction(storeName, 'readonly');
  const store = tx.objectStore(storeName);
  return wrapRequest<T[]>(
    store.getAll() as IDBRequest<T[]>,
    `Erro ao ler registros de ${storeName}.`,
  );
}

async function putRecord<T extends { id: string }>(storeName: StoreName, record: T): Promise<T> {
  assertSafeRecord(record);
  const db = await openDatabase();
  const tx = db.transaction(storeName, 'readwrite');
  const store = tx.objectStore(storeName);
  store.put(record);
  await waitTransaction(tx, `Erro ao salvar registro em ${storeName}.`);
  return record;
}

async function deleteRecord(storeName: StoreName, id: string): Promise<void> {
  const db = await openDatabase();
  const tx = db.transaction(storeName, 'readwrite');
  tx.objectStore(storeName).delete(id);
  await waitTransaction(tx, `Erro ao excluir registro em ${storeName}.`);
}

async function getByIndex<T>(
  storeName: StoreName,
  indexName: string,
  value: IDBValidKey,
): Promise<T[]> {
  const db = await openDatabase();
  const tx = db.transaction(storeName, 'readonly');
  const index = tx.objectStore(storeName).index(indexName);
  return wrapRequest<T[]>(
    index.getAll(value) as IDBRequest<T[]>,
    `Erro ao consultar índice ${indexName} em ${storeName}.`,
  );
}

export const dbService = {
  async loadWorkspace(): Promise<WorkspaceSnapshot> {
    const [
      meetings,
      participants,
      recordingFiles,
      transcriptSegments,
      meetingMinutes,
      actionItems,
      calendarEvents,
      voiceProfiles,
      settingsList,
    ] = await Promise.all([
      getAllFromStore<Meeting>(STORES.meetings),
      getAllFromStore<Participant>(STORES.participants),
      getAllFromStore<RecordingFile>(STORES.recordingFiles),
      getAllFromStore<TranscriptSegment>(STORES.transcriptSegments),
      getAllFromStore<MeetingMinutes>(STORES.meetingMinutes),
      getAllFromStore<ActionItem>(STORES.actionItems),
      getAllFromStore<CalendarEvent>(STORES.calendarEvents),
      getAllFromStore<SpeakerVoiceProfile>(STORES.speakerVoiceProfiles),
      getAllFromStore<ProviderSettings>(STORES.providerSettings),
    ]);

    const storedSettings = settingsList.find((item) => item.id === 'default');
    const providerSettings: ProviderSettings = storedSettings
      ? {
          ...DEFAULT_PROVIDER_SETTINGS,
          ...storedSettings,
          id: 'default',
          audioStoragePolicy: 'metadata_only_no_browser_audio',
        }
      : {
          ...DEFAULT_PROVIDER_SETTINGS,
          updatedAt: new Date().toISOString(),
        };

    return {
      meetings: meetings.sort((a, b) => b.scheduledAt.localeCompare(a.scheduledAt)),
      participants,
      recordingFiles,
      transcriptSegments: transcriptSegments.sort((a, b) => a.orderIndex - b.orderIndex),
      meetingMinutes,
      actionItems: actionItems.sort((a, b) => b.createdAt.localeCompare(a.createdAt)),
      calendarEvents: calendarEvents.sort((a, b) => a.startAt.localeCompare(b.startAt)),
      voiceProfiles: voiceProfiles.sort((a, b) => a.personName.localeCompare(b.personName, 'pt-BR')),
      providerSettings,
    };
  },

  // Meeting CRUD (plus cascade delete)
  saveMeeting: (meeting: Meeting) => putRecord(STORES.meetings, meeting),

  async deleteMeetingCascade(meetingId: string): Promise<void> {
    const db = await openDatabase();
    const tx = db.transaction(
      [
        STORES.meetings,
        STORES.participants,
        STORES.recordingFiles,
        STORES.transcriptSegments,
        STORES.meetingMinutes,
        STORES.actionItems,
        STORES.calendarEvents,
      ],
      'readwrite',
    );

    tx.objectStore(STORES.meetings).delete(meetingId);

    const deleteByMeetingIndex = (storeName: StoreName) => {
      const store = tx.objectStore(storeName);
      const index = store.index('meetingId');
      const cursorReq = index.openCursor(meetingId);
      cursorReq.onsuccess = () => {
        const cursor = cursorReq.result;
        if (cursor) {
          cursor.delete();
          cursor.continue();
        }
      };
    };

    deleteByMeetingIndex(STORES.participants);
    deleteByMeetingIndex(STORES.recordingFiles);
    deleteByMeetingIndex(STORES.transcriptSegments);
    deleteByMeetingIndex(STORES.meetingMinutes);
    deleteByMeetingIndex(STORES.actionItems);

    // Unlink calendar events instead of destroying standalone agenda items
    const calStore = tx.objectStore(STORES.calendarEvents);
    const calIndex = calStore.index('meetingId');
    const calCursorReq = calIndex.openCursor(meetingId);
    calCursorReq.onsuccess = () => {
      const cursor = calCursorReq.result;
      if (cursor) {
        const ev = cursor.value as CalendarEvent;
        cursor.update({
          ...ev,
          meetingId: null,
          updatedAt: new Date().toISOString(),
        });
        cursor.continue();
      }
    };

    await waitTransaction(tx, 'Erro ao excluir a reunião e seus registros relacionados.');
  },

  // Bulk creation helper for a new meeting session
  async saveMeetingBundle(params: {
    meeting: Meeting;
    participants: Participant[];
    recordingFiles: RecordingFile[];
    transcriptSegments: TranscriptSegment[];
    calendarEvent?: CalendarEvent | null;
  }): Promise<void> {
    assertSafeRecord(params.meeting);
    params.participants.forEach(assertSafeRecord);
    params.recordingFiles.forEach(assertSafeRecord);
    params.transcriptSegments.forEach(assertSafeRecord);
    if (params.calendarEvent) assertSafeRecord(params.calendarEvent);

    const db = await openDatabase();
    const tx = db.transaction(
      [
        STORES.meetings,
        STORES.participants,
        STORES.recordingFiles,
        STORES.transcriptSegments,
        STORES.calendarEvents,
      ],
      'readwrite',
    );

    tx.objectStore(STORES.meetings).put(params.meeting);
    for (const p of params.participants) tx.objectStore(STORES.participants).put(p);
    for (const f of params.recordingFiles) tx.objectStore(STORES.recordingFiles).put(f);
    for (const s of params.transcriptSegments) tx.objectStore(STORES.transcriptSegments).put(s);
    if (params.calendarEvent) tx.objectStore(STORES.calendarEvents).put(params.calendarEvent);

    await waitTransaction(tx, 'Erro ao persistir a reunião no banco de dados local.');
  },

  // Participant CRUD
  saveParticipant: (participant: Participant) => putRecord(STORES.participants, participant),
  deleteParticipant: (id: string) => deleteRecord(STORES.participants, id),
  listParticipantsByMeeting: (meetingId: string) =>
    getByIndex<Participant>(STORES.participants, 'meetingId', meetingId),

  // RecordingFile metadata CRUD (no raw audio blobs allowed)
  saveRecordingFile: (file: RecordingFile) => putRecord(STORES.recordingFiles, file),
  deleteRecordingFile: (id: string) => deleteRecord(STORES.recordingFiles, id),

  // TranscriptSegment CRUD
  saveTranscriptSegment: (segment: TranscriptSegment) =>
    putRecord(STORES.transcriptSegments, segment),
  deleteTranscriptSegment: (id: string) => deleteRecord(STORES.transcriptSegments, id),

  // MeetingMinutes CRUD
  saveMeetingMinutes: (minutes: MeetingMinutes) => putRecord(STORES.meetingMinutes, minutes),
  deleteMeetingMinutes: (id: string) => deleteRecord(STORES.meetingMinutes, id),

  /**
   * Exclui de forma transacional transcrições, ata e/ou dados derivados de uma única reunião.
   * Regra explícita para tarefas já cadastradas (ActionItem):
   * - 'keep' (padrão seguro): mantém todas as tarefas vinculadas à reunião no Plano de Ação.
   * - 'delete': remove também as tarefas vinculadas a esta reunião (somente quando confirmado).
   */
  async deleteDerivedDataByMeeting(
    meetingId: string,
    options: {
      deleteTranscripts: boolean;
      deleteMinutes: boolean;
      actionItemsPolicy: 'keep' | 'delete';
    },
  ): Promise<void> {
    const stores: StoreName[] = [];
    if (options.deleteTranscripts) {
      stores.push(STORES.transcriptSegments, STORES.meetings);
    }
    if (options.deleteMinutes) {
      stores.push(STORES.meetingMinutes);
    }
    if (options.actionItemsPolicy === 'delete') {
      stores.push(STORES.actionItems);
    }
    if (stores.length === 0) return;

    const db = await openDatabase();
    const tx = db.transaction(Array.from(new Set(stores)), 'readwrite');

    const deleteByMeetingIndex = (storeName: StoreName) => {
      const store = tx.objectStore(storeName);
      const index = store.index('meetingId');
      const cursorReq = index.openCursor(meetingId);
      cursorReq.onsuccess = () => {
        const cursor = cursorReq.result;
        if (cursor) {
          cursor.delete();
          cursor.continue();
        }
      };
    };

    if (options.deleteTranscripts) {
      deleteByMeetingIndex(STORES.transcriptSegments);
      // Limpa lacunas de captura associadas à transcrição excluída
      const meetingStore = tx.objectStore(STORES.meetings);
      const getReq = meetingStore.get(meetingId);
      getReq.onsuccess = () => {
        const meeting = getReq.result as Meeting | undefined;
        if (meeting && meeting.transcriptGaps && meeting.transcriptGaps.length > 0) {
          const updated: Meeting = {
            ...meeting,
            transcriptGaps: [],
            updatedAt: new Date().toISOString(),
          };
          meetingStore.put(updated);
        }
      };
    }

    if (options.deleteMinutes) {
      deleteByMeetingIndex(STORES.meetingMinutes);
    }

    if (options.actionItemsPolicy === 'delete') {
      deleteByMeetingIndex(STORES.actionItems);
    }

    await waitTransaction(tx, 'Erro ao excluir os dados selecionados da reunião.');
  },

  // ActionItem CRUD
  saveActionItem: (item: ActionItem) => putRecord(STORES.actionItems, item),
  deleteActionItem: (id: string) => deleteRecord(STORES.actionItems, id),

  // CalendarEvent CRUD
  saveCalendarEvent: (event: CalendarEvent) => putRecord(STORES.calendarEvents, event),
  deleteCalendarEvent: (id: string) => deleteRecord(STORES.calendarEvents, id),

  // SpeakerVoiceProfile CRUD (apenas vetores numéricos normalizados — sem áudio bruto)
  saveVoiceProfile: (profile: SpeakerVoiceProfile) =>
    putRecord(STORES.speakerVoiceProfiles, profile),
  deleteVoiceProfile: (id: string) => deleteRecord(STORES.speakerVoiceProfiles, id),

  // ProviderSettings (non-secret preferences only)
  saveProviderSettings: (settings: ProviderSettings) =>
    putRecord(STORES.providerSettings, {
      ...DEFAULT_PROVIDER_SETTINGS,
      ...settings,
      id: 'default',
      audioStoragePolicy: 'metadata_only_no_browser_audio',
      updatedAt: new Date().toISOString(),
    }),

  async clearAllData(): Promise<void> {
    const db = await openDatabase();
    const storeNames = Object.values(STORES);
    const tx = db.transaction(storeNames, 'readwrite');
    for (const name of storeNames) {
      tx.objectStore(name).clear();
    }
    await waitTransaction(tx, 'Erro ao limpar o banco de dados local.');
  },
};
