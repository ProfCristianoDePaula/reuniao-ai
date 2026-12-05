import React, { useCallback, useEffect, useState } from 'react';
import {
  ActionItem,
  CalendarEvent,
  createId,
  DEFAULT_PROVIDER_SETTINGS,
  Meeting,
  MeetingMinutes,
  NavSection,
  Participant,
  ProviderSettings,
  RecordingFile,
  SpeakerVoiceProfile,
  TranscriptSegment,
  WorkspaceSnapshot,
} from './models/entities';
import {
  TRANSCRIPTION_PROVIDER_CATALOG,
  TranscriptionProviderId,
  TranscriptionProviderRuntimeState,
} from './models/transcription';
import { dbService } from './services/db';
import { aiService, ServerAiStatus } from './services/aiService';
import { NAV_ITEMS, Sidebar, TopBar } from './components/layout/Sidebar';
import { NoticeBox, ToastBanner, ToastMessage } from './components/ui/Common';
import { DashboardView } from './components/views/DashboardView';
import { NewMeetingView } from './components/views/NewMeetingView';
import { HistoryDetailTab, HistoryView } from './components/views/HistoryView';
import { ActionPlanView } from './components/views/ActionPlanView';
import { AgendaView } from './components/views/AgendaView';
import { AiChatView } from './components/views/AiChatView';
import { SettingsView } from './components/views/SettingsView';

const EMPTY_SNAPSHOT: WorkspaceSnapshot = {
  meetings: [],
  participants: [],
  recordingFiles: [],
  transcriptSegments: [],
  meetingMinutes: [],
  actionItems: [],
  calendarEvents: [],
  voiceProfiles: [],
  providerSettings: DEFAULT_PROVIDER_SETTINGS,
};

export default function App() {
  const [section, setSection] = useState<NavSection>('dashboard');
  const [mobileMenuOpen, setMobileMenuOpen] = useState(false);
  const [selectedMeetingId, setSelectedMeetingId] = useState<string | null>(null);
  const [historyInitialTab, setHistoryInitialTab] = useState<HistoryDetailTab>('overview');
  const [highlightedSegmentId, setHighlightedSegmentId] = useState<string | null>(null);

  const [snapshot, setSnapshot] = useState<WorkspaceSnapshot>(EMPTY_SNAPSHOT);
  const [loading, setLoading] = useState(true);
  const [loadError, setLoadError] = useState<string | null>(null);

  const [aiStatus, setAiStatus] = useState<ServerAiStatus | null>(null);
  const [aiStatusError, setAiStatusError] = useState<string | null>(null);

  const [transcriptionProviders, setTranscriptionProviders] = useState<
    TranscriptionProviderRuntimeState[]
  >(() =>
    TRANSCRIPTION_PROVIDER_CATALOG.map((d) => ({
      ...d,
      configured: false,
      status: d.implemented ? 'not_configured' : 'unavailable',
      statusDetail: 'Consultando status real no servidor...',
      lastTestedAt: null,
      latencyMs: null,
    })),
  );
  const [providersError, setProvidersError] = useState<string | null>(null);

  const [toast, setToast] = useState<ToastMessage | null>(null);

  const notify = useCallback((tone: ToastMessage['tone'], text: string) => {
    setToast({ id: createId(), tone, text });
  }, []);

  const refreshWorkspace = useCallback(async () => {
    try {
      const data = await dbService.loadWorkspace();
      setSnapshot(data);
      setLoadError(null);
    } catch (err) {
      const msg =
        err instanceof Error
          ? err.message
          : 'Erro inesperado ao carregar os dados locais no IndexedDB.';
      setLoadError(msg);
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => {
    void refreshWorkspace();
  }, [refreshWorkspace]);

  useEffect(() => {
    let active = true;
    aiService
      .getStatus()
      .then((st) => {
        if (!active) return;
        setAiStatus(st);
        setAiStatusError(null);
      })
      .catch((err) => {
        if (!active) return;
        setAiStatus(null);
        setAiStatusError(
          err instanceof Error
            ? err.message
            : 'Não foi possível verificar o status do runtime de IA no servidor.',
        );
      });
    return () => {
      active = false;
    };
  }, []);

  const refreshTranscriptionProviders = useCallback(async () => {
    try {
      const res = await aiService.getTranscriptionProviders();
      setTranscriptionProviders(res.providers);
      setProvidersError(null);
    } catch (err) {
      setProvidersError(
        err instanceof Error
          ? err.message
          : 'Não foi possível consultar os provedores de transcrição no servidor.',
      );
    }
  }, []);

  const testTranscriptionProvider = useCallback(
    async (
      providerId: TranscriptionProviderId,
    ): Promise<TranscriptionProviderRuntimeState | null> => {
      try {
        const res = await aiService.testTranscriptionProvider(providerId);
        setTranscriptionProviders((prev) =>
          prev.map((item) => (item.id === providerId ? res.provider : item)),
        );
        setProvidersError(null);
        return res.provider;
      } catch (err) {
        notify(
          'error',
          err instanceof Error ? err.message : 'Erro ao testar conexão com o provedor.',
        );
        return null;
      }
    },
    [notify],
  );

  useEffect(() => {
    void refreshTranscriptionProviders();
  }, [refreshTranscriptionProviders]);

  const runMutation = useCallback(
    async (action: () => Promise<void>, successMessage?: string) => {
      try {
        await action();
        const updated = await dbService.loadWorkspace();
        setSnapshot(updated);
        if (successMessage) notify('success', successMessage);
      } catch (err) {
        notify(
          'error',
          err instanceof Error ? err.message : 'Erro ao atualizar o armazenamento local.',
        );
        throw err;
      }
    },
    [notify],
  );

  const handleOpenMeeting = useCallback((meetingId: string) => {
    setSelectedMeetingId(meetingId);
    setHistoryInitialTab('overview');
    setHighlightedSegmentId(null);
    setSection('history');
  }, []);

  const handleOpenCitation = useCallback(
    (meetingId: string, tab: HistoryDetailTab, segmentId?: string) => {
      setSelectedMeetingId(meetingId);
      setHistoryInitialTab(tab);
      setHighlightedSegmentId(segmentId ?? null);
      setSection('history');
    },
    [],
  );

  const handleSelectHistoryMeeting = useCallback(
    (id: string | null, tab?: HistoryDetailTab, segmentId?: string | null) => {
      setSelectedMeetingId(id);
      setHistoryInitialTab(tab ?? 'overview');
      setHighlightedSegmentId(segmentId ?? null);
    },
    [],
  );

  const handleNavigate = useCallback((next: NavSection) => {
    if (next !== 'history') {
      setSelectedMeetingId(null);
      setHistoryInitialTab('overview');
      setHighlightedSegmentId(null);
    }
    setSection(next);
  }, []);

  const currentNav = NAV_ITEMS.find((item) => item.id === section) ?? NAV_ITEMS[0];
  const nowIso = new Date().toISOString();
  const sidebarCounts = {
    meetings: snapshot.meetings.length,
    openActions: snapshot.actionItems.filter((a) => a.status !== 'completed').length,
    upcomingEvents: snapshot.calendarEvents.filter(
      (e) => e.status === 'scheduled' && e.endAt >= nowIso,
    ).length,
  };

  return (
    <div className="min-h-screen bg-canvas text-ink flex">
      <Sidebar
        active={section}
        onSelect={handleNavigate}
        mobileOpen={mobileMenuOpen}
        onCloseMobile={() => setMobileMenuOpen(false)}
        counts={sidebarCounts}
      />

      <div className="flex-1 min-w-0 flex flex-col">
        <TopBar
          sectionLabel={currentNav.label}
          onOpenMobile={() => setMobileMenuOpen(true)}
          onNewMeeting={() => handleNavigate('new-meeting')}
          showPrimaryAction={section !== 'new-meeting'}
        />

        <main className="flex-1 px-4 sm:px-6 lg:px-8 py-6 lg:py-8 max-w-7xl w-full mx-auto">
          {loading ? (
            <div className="space-y-6" aria-busy="true" aria-label="Carregando dados locais">
              <div className="h-8 w-56 rounded-md bg-surface" />
              <div className="grid grid-cols-1 sm:grid-cols-2 xl:grid-cols-4 gap-4">
                {[0, 1, 2, 3].map((i) => (
                  <div key={i} className="h-28 rounded-lg border border-line bg-surface" />
                ))}
              </div>
              <div className="h-64 rounded-lg border border-line bg-surface" />
            </div>
          ) : loadError ? (
            <div className="max-w-xl space-y-4">
              <NoticeBox tone="error" title="Falha ao inicializar armazenamento local">
                {loadError}
              </NoticeBox>
              <button
                type="button"
                onClick={() => {
                  setLoading(true);
                  void refreshWorkspace();
                }}
                className="px-4 py-2 rounded-md bg-accent hover:bg-accent-hover text-white text-sm font-medium cursor-pointer"
              >
                Tentar novamente
              </button>
            </div>
          ) : (
            <>
              {section === 'dashboard' && (
                <DashboardView
                  snapshot={snapshot}
                  onNavigate={handleNavigate}
                  onOpenMeeting={handleOpenMeeting}
                />
              )}

              {section === 'new-meeting' && (
                <NewMeetingView
                  providerSettings={snapshot.providerSettings}
                  voiceProfiles={snapshot.voiceProfiles}
                  activeProviderRuntime={
                    transcriptionProviders.find(
                      (p) => p.id === snapshot.providerSettings.transcriptionProvider,
                    ) ?? null
                  }
                  onOpenTranscriptionSettings={() => handleNavigate('settings')}
                  onSaveVoiceProfile={(profile: SpeakerVoiceProfile) =>
                    runMutation(async () => {
                      await dbService.saveVoiceProfile(profile);
                    }, `Padrão vocal de ${profile.personName} salvo.`)
                  }
                  onSaveBundle={(bundle) =>
                    runMutation(
                      () => dbService.saveMeetingBundle(bundle),
                      'Reunião salva no IndexedDB.',
                    )
                  }
                  onCreatedNavigate={(meetingId) => handleOpenMeeting(meetingId)}
                />
              )}

              {section === 'history' && (
                <HistoryView
                  snapshot={snapshot}
                  selectedMeetingId={selectedMeetingId}
                  initialTab={historyInitialTab}
                  highlightedSegmentId={highlightedSegmentId}
                  onClearHighlight={() => setHighlightedSegmentId(null)}
                  onSelectMeeting={handleSelectHistoryMeeting}
                  onCreateNewMeeting={() => handleNavigate('new-meeting')}
                  onSaveMeeting={(m: Meeting) =>
                    runMutation(async () => {
                      await dbService.saveMeeting(m);
                    }, 'Reunião atualizada.')
                  }
                  onDeleteMeeting={(id: string) =>
                    runMutation(
                      () => dbService.deleteMeetingCascade(id),
                      'Reunião e registros vinculados excluídos.',
                    )
                  }
                  onSaveParticipant={(p: Participant) =>
                    runMutation(async () => {
                      await dbService.saveParticipant(p);
                    }, 'Participante adicionado.')
                  }
                  onDeleteParticipant={(id: string) =>
                    runMutation(
                      () => dbService.deleteParticipant(id),
                      'Participante removido.',
                    )
                  }
                  onSaveRecording={(r: RecordingFile) =>
                    runMutation(async () => {
                      await dbService.saveRecordingFile(r);
                    }, 'Metadados do arquivo registrados.')
                  }
                  onDeleteRecording={(id: string) =>
                    runMutation(
                      () => dbService.deleteRecordingFile(id),
                      'Referência de arquivo removida.',
                    )
                  }
                  onSaveSegment={(s: TranscriptSegment) =>
                    runMutation(async () => {
                      await dbService.saveTranscriptSegment(s);
                    }, 'Trecho de transcrição salvo.')
                  }
                  onDeleteSegment={(id: string) =>
                    runMutation(
                      () => dbService.deleteTranscriptSegment(id),
                      'Trecho removido.',
                    )
                  }
                  onSaveMinutes={(mm: MeetingMinutes) =>
                    runMutation(async () => {
                      await dbService.saveMeetingMinutes(mm);
                    }, 'Ata salva com sucesso.')
                  }
                  onDeleteMinutes={(id: string) =>
                    runMutation(() => dbService.deleteMeetingMinutes(id), 'Ata removida.')
                  }
                  onDeleteDerivedData={(meetingId, options) => {
                    const removed: string[] = [];
                    if (options.deleteTranscripts) removed.push('transcrições');
                    if (options.deleteMinutes) removed.push('ata');
                    if (options.actionItemsPolicy === 'delete') removed.push('tarefas vinculadas');
                    const suffix =
                      options.actionItemsPolicy === 'keep'
                        ? ' Tarefas já cadastradas foram mantidas.'
                        : '';
                    return runMutation(
                      () => dbService.deleteDerivedDataByMeeting(meetingId, options),
                      `Excluído(s): ${removed.join(', ')}.${suffix}`,
                    );
                  }}
                  onSaveActionItem={(a: ActionItem) =>
                    runMutation(async () => {
                      await dbService.saveActionItem(a);
                    }, 'Ação salva.')
                  }
                  onDeleteActionItem={(id: string) =>
                    runMutation(() => dbService.deleteActionItem(id), 'Ação removida.')
                  }
                  onSaveVoiceProfile={(profile: SpeakerVoiceProfile) =>
                    runMutation(async () => {
                      await dbService.saveVoiceProfile(profile);
                    }, `Padrão vocal de ${profile.personName} salvo.`)
                  }
                  aiStatus={aiStatus}
                  onNotify={notify}
                />
              )}

              {section === 'action-plan' && (
                <ActionPlanView
                  snapshot={snapshot}
                  onSaveAction={(item) =>
                    runMutation(async () => {
                      await dbService.saveActionItem(item);
                    }, 'Item do plano de ação salvo.')
                  }
                  onDeleteAction={(id) =>
                    runMutation(() => dbService.deleteActionItem(id), 'Ação excluída.')
                  }
                  onOpenMeeting={handleOpenMeeting}
                  onCreateMeeting={() => handleNavigate('new-meeting')}
                  onNotify={notify}
                />
              )}

              {section === 'agenda' && (
                <AgendaView
                  snapshot={snapshot}
                  onSaveEvent={(ev: CalendarEvent) =>
                    runMutation(async () => {
                      await dbService.saveCalendarEvent(ev);
                    }, 'Compromisso salvo na agenda.')
                  }
                  onDeleteEvent={(id) =>
                    runMutation(
                      () => dbService.deleteCalendarEvent(id),
                      'Compromisso removido.',
                    )
                  }
                  onOpenMeeting={handleOpenMeeting}
                  onNotify={notify}
                />
              )}

              {section === 'ai-chat' && (
                <AiChatView
                  snapshot={snapshot}
                  aiStatus={aiStatus}
                  aiStatusError={aiStatusError}
                  onNavigateSettings={() => handleNavigate('settings')}
                  onNavigateNewMeeting={() => handleNavigate('new-meeting')}
                  onOpenCitation={handleOpenCitation}
                />
              )}

              {section === 'settings' && (
                <SettingsView
                  snapshot={snapshot}
                  aiStatus={aiStatus}
                  transcriptionProviders={transcriptionProviders}
                  providersError={providersError}
                  onRefreshProviders={refreshTranscriptionProviders}
                  onTestProvider={testTranscriptionProvider}
                  onSaveSettings={(settings: ProviderSettings) =>
                    runMutation(async () => {
                      await dbService.saveProviderSettings(settings);
                    }, 'Preferências salvas.')
                  }
                  onDeleteVoiceProfile={(id: string) =>
                    runMutation(
                      () => dbService.deleteVoiceProfile(id),
                      'Padrão vocal excluído.',
                    )
                  }
                  onClearAllData={() =>
                    runMutation(async () => {
                      await dbService.clearAllData();
                      setSelectedMeetingId(null);
                    }, 'Todos os dados locais foram removidos.')
                  }
                  onNotify={notify}
                />
              )}
            </>
          )}
        </main>
      </div>

      <ToastBanner toast={toast} onDismiss={() => setToast(null)} />
    </div>
  );
}
