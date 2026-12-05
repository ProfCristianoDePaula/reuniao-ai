import React, { useMemo, useState } from 'react';
import { Download, PlugZap, RefreshCw, RotateCcw, Save, Trash2 } from 'lucide-react';
import {
  AiProviderMode,
  DEFAULT_PROVIDER_SETTINGS,
  formatDateTimePtBr,
  MeetingModality,
  ProviderSettings,
  WorkspaceSnapshot,
} from '../../models/entities';
import {
  getProviderDescriptor,
  TRANSCRIPTION_MODE_LABELS,
  TRANSCRIPTION_STATUS_LABELS,
  TranscriptionProviderId,
  TranscriptionProviderRuntimeState,
  TranscriptionProviderStatus,
} from '../../models/transcription';
import { ServerAiStatus } from '../../services/aiService';
import { ConfirmDialog, NoticeBox, TranscriptionStatusText } from '../ui/Common';

interface SettingsViewProps {
  snapshot: WorkspaceSnapshot;
  aiStatus: ServerAiStatus | null;
  transcriptionProviders: TranscriptionProviderRuntimeState[];
  providersError: string | null;
  onRefreshProviders: () => Promise<void>;
  onTestProvider: (providerId: TranscriptionProviderId) => Promise<TranscriptionProviderRuntimeState | null>;
  onSaveSettings: (settings: ProviderSettings) => Promise<void>;
  onClearAllData: () => Promise<void>;
  onNotify: (tone: 'success' | 'error' | 'info', text: string) => void;
}

type SettingsTab = 'ai-transcription' | 'general-data';

export function SettingsView({
  snapshot,
  aiStatus,
  transcriptionProviders,
  providersError,
  onRefreshProviders,
  onTestProvider,
  onSaveSettings,
  onClearAllData,
  onNotify,
}: SettingsViewProps) {
  const current = snapshot.providerSettings;
  const [activeTab, setActiveTab] = useState<SettingsTab>('ai-transcription');

  // Non-sensitive AI & Transcription preferences
  const [aiProvider, setAiProvider] = useState<AiProviderMode>(current.aiProvider);
  const [preferredModel, setPreferredModel] = useState(current.preferredModel);
  const [minutesModel, setMinutesModel] = useState(current.minutesModel || current.preferredModel);
  const [transcriptionProvider, setTranscriptionProvider] = useState<TranscriptionProviderId>(
    current.transcriptionProvider,
  );
  const [autoDetectLanguage, setAutoDetectLanguage] = useState(current.autoDetectLanguage);

  // General preferences
  const [defaultModality, setDefaultModality] = useState<MeetingModality>(current.defaultModality);
  const [confirmBeforeDelete, setConfirmBeforeDelete] = useState(current.confirmBeforeDelete);

  // Real-time connection test tracking
  const [testingId, setTestingId] = useState<TranscriptionProviderId | null>(null);
  const [refreshing, setRefreshing] = useState(false);
  const [clearDialogOpen, setClearDialogOpen] = useState(false);

  const allowedTextModels = aiStatus?.allowedModels?.length
    ? aiStatus.allowedModels
    : ['gemini-4-hydrogen', 'gemini-3.1-flash-lite'];

  const minutesModels = aiStatus?.minutesModels?.length
    ? aiStatus.minutesModels
    : allowedTextModels;

  const selectedDescriptor = useMemo(
    () => getProviderDescriptor(transcriptionProvider),
    [transcriptionProvider],
  );

  const selectedRuntime = useMemo(
    () => transcriptionProviders.find((p) => p.id === transcriptionProvider) ?? null,
    [transcriptionProviders, transcriptionProvider],
  );

  const handleSelectProvider = (id: TranscriptionProviderId) => {
    setTranscriptionProvider(id);
    const desc = getProviderDescriptor(id);
    if (!desc.supportsAutoDetect) {
      setAutoDetectLanguage(false);
    }
  };

  const handleSave = async (e?: React.FormEvent) => {
    if (e) e.preventDefault();
    const desc = getProviderDescriptor(transcriptionProvider);
    await onSaveSettings({
      ...current,
      aiProvider,
      preferredModel,
      minutesModel,
      transcriptionProvider,
      transcriptionModel: desc.model,
      transcriptionLanguage: 'pt-BR',
      autoDetectLanguage: desc.supportsAutoDetect ? autoDetectLanguage : false,
      defaultModality,
      confirmBeforeDelete,
      updatedAt: new Date().toISOString(),
    });
  };

  const handleRestoreDefaults = async () => {
    setAiProvider(DEFAULT_PROVIDER_SETTINGS.aiProvider);
    setPreferredModel(DEFAULT_PROVIDER_SETTINGS.preferredModel);
    setMinutesModel(DEFAULT_PROVIDER_SETTINGS.minutesModel);
    setTranscriptionProvider(DEFAULT_PROVIDER_SETTINGS.transcriptionProvider);
    setAutoDetectLanguage(DEFAULT_PROVIDER_SETTINGS.autoDetectLanguage);
    setDefaultModality(DEFAULT_PROVIDER_SETTINGS.defaultModality);
    setConfirmBeforeDelete(DEFAULT_PROVIDER_SETTINGS.confirmBeforeDelete);

    await onSaveSettings({
      ...DEFAULT_PROVIDER_SETTINGS,
      updatedAt: new Date().toISOString(),
    });
    onNotify(
      'info',
      'Preferências restauradas para o padrão (Gemini gratuito · gemini-3.5-transcribe-live).',
    );
  };

  const handleTest = async (id: TranscriptionProviderId) => {
    setTestingId(id);
    try {
      const updated = await onTestProvider(id);
      if (updated) {
        if (updated.status === 'ready') {
          onNotify(
            'success',
            `${updated.name}: pronto (${updated.latencyMs !== null ? `${updated.latencyMs} ms` : 'sessão validada'}).`,
          );
        } else if (updated.status === 'quota_exceeded') {
          onNotify('error', `${updated.name}: cota esgotada. Nenhuma troca automática foi feita.`);
        } else {
          onNotify(
            'info',
            `${updated.name}: ${TRANSCRIPTION_STATUS_LABELS[updated.status]}. ${updated.statusDetail}`,
          );
        }
      }
    } finally {
      setTestingId(null);
    }
  };

  const handleRefreshList = async () => {
    setRefreshing(true);
    try {
      await onRefreshProviders();
    } finally {
      setRefreshing(false);
    }
  };

  const handleExportJson = () => {
    try {
      const payload = {
        exportedAt: new Date().toISOString(),
        schemaVersion: 1,
        securityNote: 'Exportação estruturada sem segredos, credenciais ou áudio bruto.',
        data: snapshot,
      };
      const blob = new Blob([JSON.stringify(payload, null, 2)], {
        type: 'application/json;charset=utf-8',
      });
      const url = URL.createObjectURL(blob);
      const a = document.createElement('a');
      a.href = url;
      a.download = `meeting-ai-backup-${new Date().toISOString().slice(0, 10)}.json`;
      document.body.appendChild(a);
      a.click();
      a.remove();
      URL.revokeObjectURL(url);
      onNotify('success', 'Backup JSON exportado com sucesso.');
    } catch {
      onNotify('error', 'Não foi possível exportar o arquivo JSON.');
    }
  };

  const resolveDisplayStatus = (
    p: TranscriptionProviderRuntimeState,
  ): TranscriptionProviderStatus => {
    if (testingId === p.id) return 'connecting';
    return p.status;
  };

  const capabilities: Array<{ label: string; state: string; ok: boolean; detail: string }> = [
    {
      label: 'Persistência local IndexedDB (8 entidades)',
      state: 'Implementado',
      ok: true,
      detail: 'CRUD completo e exclusão em cascata no navegador.',
    },
    {
      label: 'Transcrição em tempo real Gemini Live (gemini-3.5-transcribe-live)',
      state: aiStatus?.configured ? 'Implementado (v1beta)' : 'Aguardando GEMINI_API_KEY',
      ok: Boolean(aiStatus?.configured),
      detail: 'Ponte WebSocket /api/transcription/ws com áudio PCM 16 kHz apenas em memória.',
    },
    {
      label: 'Chat com IA e geração de ata com JSON Schema (Gemini)',
      state: aiStatus?.configured ? 'Ativo no servidor' : 'Aguardando GEMINI_API_KEY',
      ok: Boolean(aiStatus?.configured),
      detail: 'Rotas /api/ai/chat e /api/ai/minutes com modelos Gemini de texto.',
    },
    {
      label: 'Provedores alternativos (AssemblyAI, Groq, Nemotron, Faster-Whisper)',
      state: 'Indisponível (não testado)',
      ok: false,
      detail: 'Catalogados via padrão Strategy (ITranscriptionProvider) sem simulação nem fallback.',
    },
    {
      label: 'Upload de arquivos de gravação no servidor',
      state: 'Não implementado',
      ok: false,
      detail: 'Rota /api/recordings/upload reservada (HTTP 501). Apenas metadados são salvos.',
    },
    {
      label: 'Sincronização com Google Calendar / Outlook',
      state: 'Não implementado',
      ok: false,
      detail: 'Agenda opera localmente via entidade CalendarEvent.',
    },
  ];

  return (
    <div className="space-y-6 max-w-5xl">
      <div className="flex flex-col sm:flex-row sm:items-end justify-between gap-4">
        <div>
          <h1 className="text-2xl sm:text-3xl font-semibold tracking-tight text-ink">
            Configurações
          </h1>
          <p className="mt-1 text-sm text-ink-secondary">
            Preferências não sensíveis de IA, transcrição e armazenamento local (
            <code className="font-mono text-xs">ProviderSettings</code>).
          </p>
        </div>
        <span className="text-xs text-ink-muted font-mono tabular-nums">
          Atualizado: {formatDateTimePtBr(current.updatedAt)}
        </span>
      </div>

      {/* Sub-navigation tabs */}
      <div
        role="tablist"
        aria-label="Seções de configurações"
        className="flex items-center gap-1 border-b border-line pb-px"
      >
        <button
          type="button"
          role="tab"
          aria-selected={activeTab === 'ai-transcription'}
          onClick={() => setActiveTab('ai-transcription')}
          className={`px-4 py-2.5 text-sm font-medium border-b-2 -mb-px whitespace-nowrap cursor-pointer ${
            activeTab === 'ai-transcription'
              ? 'border-accent text-accent-text'
              : 'border-transparent text-ink-secondary hover:text-ink'
          }`}
        >
          IA e Transcrição
        </button>
        <button
          type="button"
          role="tab"
          aria-selected={activeTab === 'general-data'}
          onClick={() => setActiveTab('general-data')}
          className={`px-4 py-2.5 text-sm font-medium border-b-2 -mb-px whitespace-nowrap cursor-pointer ${
            activeTab === 'general-data'
              ? 'border-accent text-accent-text'
              : 'border-transparent text-ink-secondary hover:text-ink'
          }`}
        >
          Geral e Dados
        </button>
      </div>

      {activeTab === 'ai-transcription' && (
        <div className="space-y-8">
          <NoticeBox tone="info" title="Segredos protegidos no servidor · Sem cobrança automática">
            Chaves de API (<code className="font-mono text-xs">GEMINI_API_KEY</code>,{' '}
            <code className="font-mono text-xs">ASSEMBLYAI_API_KEY</code>,{' '}
            <code className="font-mono text-xs">GROQ_API_KEY</code>) e URLs/tokens de servidores
            próprios são lidos exclusivamente no runtime do servidor (
            <strong>Settings &gt; Secrets</strong> / <code className="font-mono text-xs">.env</code>
            ). Apenas preferências não sensíveis são salvas no navegador. O sistema{' '}
            <strong>nunca</strong> ativa cobrança, nunca inventa métricas de consumo e nunca troca
            de fornecedor automaticamente.
          </NoticeBox>

          {providersError && (
            <NoticeBox tone="error" title="Não foi possível consultar o catálogo no servidor">
              {providersError}
            </NoticeBox>
          )}

          {/* Transcription providers catalog */}
          <section className="space-y-4" aria-label="Provedores de transcrição">
            <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3">
              <div>
                <h2 className="text-base font-semibold text-ink">
                  Provedor de transcrição (Strategy · ITranscriptionProvider)
                </h2>
                <p className="text-xs text-ink-secondary mt-0.5">
                  Padrão inicial: Gemini gratuito (
                  <code className="font-mono text-xs">gemini-3.5-transcribe-live</code>). Alternativas
                  ainda não testadas permanecem explicitamente indisponíveis.
                </p>
              </div>
              <button
                type="button"
                onClick={() => void handleRefreshList()}
                disabled={refreshing}
                className="px-3 py-1.5 rounded-md border border-line-strong text-xs font-medium text-ink-secondary hover:text-ink hover:bg-surface-hover inline-flex items-center gap-1.5 whitespace-nowrap shrink-0 cursor-pointer disabled:opacity-50"
              >
                <RefreshCw
                  className={`w-3.5 h-3.5 ${refreshing ? 'animate-spin' : ''}`}
                  aria-hidden="true"
                />
                Atualizar status
              </button>
            </div>

            <div className="border border-line rounded-lg bg-surface divide-y divide-line overflow-hidden">
              {transcriptionProviders.map((prov) => {
                const isSelected = transcriptionProvider === prov.id;
                const displayStatus = resolveDisplayStatus(prov);
                const isTesting = testingId === prov.id;

                return (
                  <div
                    key={prov.id}
                    className={`p-5 transition-colors ${
                      isSelected ? 'bg-accent-soft/45' : 'hover:bg-surface-hover/50'
                    }`}
                  >
                    <div className="flex flex-col lg:flex-row lg:items-start justify-between gap-4">
                      <div className="flex items-start gap-3 min-w-0 flex-1">
                        <input
                          type="radio"
                          id={`prov-${prov.id}`}
                          name="transcription-provider"
                          checked={isSelected}
                          onChange={() => handleSelectProvider(prov.id)}
                          className="mt-1 h-4 w-4 accent-accent shrink-0 cursor-pointer"
                        />
                        <div className="min-w-0 space-y-1.5 flex-1">
                          <div className="flex flex-wrap items-baseline gap-x-2.5 gap-y-0.5">
                            <label
                              htmlFor={`prov-${prov.id}`}
                              className="text-sm font-semibold text-ink cursor-pointer"
                            >
                              {prov.name}
                            </label>
                            <span className="text-xs font-mono text-ink-muted">{prov.model}</span>
                            {prov.id === 'gemini_live' && (
                              <span className="text-xs text-accent-text font-medium">
                                · Padrão recomendado
                              </span>
                            )}
                          </div>

                          {/* Clean unboxed metadata row (zero-pill discipline) */}
                          <div className="flex flex-wrap items-center gap-x-2 gap-y-0.5 text-xs text-ink-secondary">
                            <span>{TRANSCRIPTION_MODE_LABELS[prov.mode]}</span>
                            <span aria-hidden="true">·</span>
                            <span>Idioma: {prov.defaultLanguage}</span>
                            <span aria-hidden="true">·</span>
                            <span>
                              Detecção automática:{' '}
                              {prov.supportsAutoDetect ? 'suportada' : 'não suportada'}
                            </span>
                            <span aria-hidden="true">·</span>
                            <span className="font-mono text-ink-muted">
                              {prov.envVars.join(' + ')}
                            </span>
                          </div>

                          <p className="text-xs text-ink-muted leading-relaxed">
                            <strong className="font-medium text-ink-secondary">Gratuidade:</strong>{' '}
                            {prov.freeTierCondition}
                          </p>

                          <p className="text-xs text-ink-secondary leading-relaxed">
                            {prov.statusDetail}
                            {prov.lastTestedAt && (
                              <span className="text-ink-muted font-mono tabular-nums">
                                {' '}
                                · Testado em {formatDateTimePtBr(prov.lastTestedAt)}
                                {prov.latencyMs !== null ? ` (${prov.latencyMs} ms)` : ''}
                              </span>
                            )}
                          </p>
                        </div>
                      </div>

                      <div className="flex sm:flex-row lg:flex-col items-center lg:items-end justify-between gap-2.5 pl-7 lg:pl-0 shrink-0">
                        <TranscriptionStatusText
                          status={displayStatus}
                          label={TRANSCRIPTION_STATUS_LABELS[displayStatus]}
                        />
                        <button
                          type="button"
                          onClick={() => void handleTest(prov.id)}
                          disabled={testingId !== null}
                          className="px-3 py-1.5 rounded-md border border-line-strong bg-surface-elevated hover:bg-surface-hover disabled:opacity-45 text-xs font-medium text-ink inline-flex items-center gap-1.5 whitespace-nowrap cursor-pointer disabled:cursor-not-allowed"
                        >
                          <PlugZap className="w-3.5 h-3.5" aria-hidden="true" />
                          {isTesting ? 'Testando...' : 'Testar conexão'}
                        </button>
                      </div>
                    </div>
                  </div>
                );
              })}
            </div>
          </section>

          {/* Language & auto-detect options for selected provider */}
          <form
            onSubmit={(e) => void handleSave(e)}
            className="border border-line rounded-lg bg-surface p-6 space-y-6"
          >
            <div className="grid grid-cols-1 md:grid-cols-2 gap-5">
              <div className="space-y-1.5">
                <label className="block text-sm font-medium text-ink-secondary">
                  Provedor selecionado
                </label>
                <input
                  type="text"
                  readOnly
                  value={`${selectedDescriptor.name} (${selectedDescriptor.model})`}
                  className="w-full rounded-md border border-line bg-canvas/70 px-3 py-2 text-sm text-ink"
                />
                {selectedRuntime && !selectedRuntime.implemented && (
                  <p className="text-xs text-warn">
                    Este provedor está explicitamente indisponível até que seu adaptador seja
                    implementado e testado.
                  </p>
                )}
              </div>

              <div className="space-y-1.5">
                <label htmlFor="st-tr-lang" className="block text-sm font-medium text-ink-secondary">
                  Idioma principal da transcrição
                </label>
                <input
                  id="st-tr-lang"
                  type="text"
                  readOnly
                  value="Português do Brasil (pt-BR)"
                  className="w-full rounded-md border border-line bg-canvas/70 px-3 py-2 text-sm text-ink-muted"
                />
              </div>
            </div>

            <label
              className={`flex items-start gap-2.5 text-sm select-none ${
                selectedDescriptor.supportsAutoDetect
                  ? 'text-ink-secondary cursor-pointer'
                  : 'text-ink-muted cursor-not-allowed opacity-60'
              }`}
            >
              <input
                type="checkbox"
                checked={selectedDescriptor.supportsAutoDetect ? autoDetectLanguage : false}
                disabled={!selectedDescriptor.supportsAutoDetect}
                onChange={(e) => setAutoDetectLanguage(e.target.checked)}
                className="mt-0.5 h-4 w-4 rounded-xs accent-accent"
              />
              <span>
                <span className="font-medium text-ink">Detecção automática de idioma</span>
                <span className="block text-xs text-ink-muted mt-0.5">
                  {selectedDescriptor.supportsAutoDetect
                    ? 'Quando ativada, envia lista vazia de languageCodes para o provedor detectar o idioma automaticamente.'
                    : 'Não suportada pelo modelo selecionado; será usado pt-BR fixo.'}
                </span>
              </span>
            </label>

            {/* Text AI & Minutes (JSON Schema) */}
            <div className="pt-5 border-t border-line space-y-4">
              <div>
                <h3 className="text-sm font-semibold text-ink">
                  Chat com IA e geração de ata (JSON Schema)
                </h3>
                <p className="text-xs text-ink-muted mt-0.5">
                  A geração estruturada de atas usa sempre um modelo Gemini de texto disponível no
                  servidor com suporte a <code className="font-mono text-xs">responseSchema</code>,
                  independentemente do provedor de transcrição selecionado.
                </p>
              </div>

              <div className="grid grid-cols-1 md:grid-cols-3 gap-4">
                <div className="space-y-1.5">
                  <label
                    htmlFor="st-provider"
                    className="block text-xs font-medium text-ink-secondary"
                  >
                    Assistente de texto / ata
                  </label>
                  <select
                    id="st-provider"
                    value={aiProvider}
                    onChange={(e) => setAiProvider(e.target.value as AiProviderMode)}
                    className="w-full rounded-md border border-line-strong bg-canvas px-3 py-2 text-sm text-ink"
                  >
                    <option value="gemini_server">Gemini (servidor)</option>
                    <option value="none">Desativado (manual)</option>
                  </select>
                </div>

                <div className="space-y-1.5">
                  <label htmlFor="st-model" className="block text-xs font-medium text-ink-secondary">
                    Modelo do Chat com IA
                  </label>
                  <select
                    id="st-model"
                    value={preferredModel}
                    onChange={(e) => setPreferredModel(e.target.value)}
                    disabled={aiProvider === 'none'}
                    className="w-full rounded-md border border-line-strong bg-canvas px-3 py-2 text-sm font-mono text-ink disabled:opacity-50"
                  >
                    {allowedTextModels.map((m) => (
                      <option key={m} value={m}>
                        {m}
                      </option>
                    ))}
                  </select>
                </div>

                <div className="space-y-1.5">
                  <label
                    htmlFor="st-minutes-model"
                    className="block text-xs font-medium text-ink-secondary"
                  >
                    Modelo da ata (JSON Schema)
                  </label>
                  <select
                    id="st-minutes-model"
                    value={minutesModel}
                    onChange={(e) => setMinutesModel(e.target.value)}
                    disabled={aiProvider === 'none'}
                    className="w-full rounded-md border border-line-strong bg-canvas px-3 py-2 text-sm font-mono text-ink disabled:opacity-50"
                  >
                    {minutesModels.map((m) => (
                      <option key={m} value={m}>
                        {m}
                      </option>
                    ))}
                  </select>
                </div>
              </div>
            </div>

            {/* Required action buttons: Testar conexão, Restaurar padrão, Salvar preferências */}
            <div className="pt-4 border-t border-line flex flex-wrap items-center justify-between gap-3">
              <div className="flex flex-wrap items-center gap-2.5">
                <button
                  type="button"
                  onClick={() => void handleTest(transcriptionProvider)}
                  disabled={testingId !== null}
                  className="px-3.5 py-2 rounded-md border border-line-strong bg-surface-elevated hover:bg-surface-hover disabled:opacity-45 text-sm font-medium text-ink inline-flex items-center gap-1.5 whitespace-nowrap cursor-pointer disabled:cursor-not-allowed"
                >
                  <PlugZap className="w-4 h-4" aria-hidden="true" />
                  {testingId === transcriptionProvider ? 'Testando conexão...' : 'Testar conexão'}
                </button>

                <button
                  type="button"
                  onClick={() => void handleRestoreDefaults()}
                  className="px-3.5 py-2 rounded-md border border-line-strong text-sm font-medium text-ink-secondary hover:text-ink hover:bg-surface-hover inline-flex items-center gap-1.5 whitespace-nowrap cursor-pointer"
                >
                  <RotateCcw className="w-4 h-4" aria-hidden="true" />
                  Restaurar padrão
                </button>
              </div>

              <button
                type="submit"
                className="px-4 py-2 rounded-md bg-accent hover:bg-accent-hover text-white text-sm font-medium inline-flex items-center gap-2 whitespace-nowrap cursor-pointer"
              >
                <Save className="w-4 h-4" aria-hidden="true" />
                Salvar preferências
              </button>
            </div>
          </form>
        </div>
      )}

      {activeTab === 'general-data' && (
        <div className="space-y-8">
          <form
            onSubmit={(e) => void handleSave(e)}
            className="border border-line rounded-lg bg-surface p-6 space-y-5"
          >
            <h2 className="text-base font-semibold text-ink">Preferências do workspace</h2>

            <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
              <div className="space-y-1.5">
                <label
                  htmlFor="st-modality"
                  className="block text-sm font-medium text-ink-secondary"
                >
                  Modalidade padrão em Nova reunião
                </label>
                <select
                  id="st-modality"
                  value={defaultModality}
                  onChange={(e) => setDefaultModality(e.target.value as MeetingModality)}
                  className="w-full rounded-md border border-line-strong bg-canvas px-3 py-2 text-sm text-ink"
                >
                  <option value="online">Online</option>
                  <option value="in_person">Presencial</option>
                  <option value="recording_import">Importação de gravação</option>
                </select>
              </div>

              <div className="space-y-1.5">
                <label htmlFor="st-lang" className="block text-sm font-medium text-ink-secondary">
                  Idioma da interface
                </label>
                <input
                  id="st-lang"
                  type="text"
                  value="Português do Brasil (pt-BR)"
                  readOnly
                  className="w-full rounded-md border border-line bg-canvas/60 px-3 py-2 text-sm text-ink-muted"
                />
              </div>
            </div>

            <label className="flex items-center gap-2.5 text-sm text-ink-secondary cursor-pointer select-none pt-1">
              <input
                type="checkbox"
                checked={confirmBeforeDelete}
                onChange={(e) => setConfirmBeforeDelete(e.target.checked)}
                className="h-4 w-4 rounded-xs accent-accent"
              />
              Exibir diálogo de confirmação antes de excluir registros
            </label>

            <div className="pt-2 flex items-center justify-between gap-3">
              <button
                type="button"
                onClick={() => void handleRestoreDefaults()}
                className="px-3.5 py-2 rounded-md border border-line-strong text-sm font-medium text-ink-secondary hover:text-ink hover:bg-surface-hover inline-flex items-center gap-1.5 cursor-pointer"
              >
                <RotateCcw className="w-4 h-4" aria-hidden="true" />
                Restaurar padrão
              </button>
              <button
                type="submit"
                className="px-4 py-2 rounded-md bg-accent hover:bg-accent-hover text-white text-sm font-medium inline-flex items-center gap-2 cursor-pointer"
              >
                <Save className="w-4 h-4" aria-hidden="true" />
                Salvar preferências
              </button>
            </div>
          </form>

          {/* Capability matrix */}
          <section className="border border-line rounded-lg bg-surface overflow-hidden">
            <div className="px-6 py-4 border-b border-line">
              <h2 className="text-base font-semibold text-ink">Estado das funcionalidades</h2>
            </div>
            <ul className="divide-y divide-line">
              {capabilities.map((cap) => (
                <li
                  key={cap.label}
                  className="px-6 py-4 flex flex-col sm:flex-row sm:items-center justify-between gap-2"
                >
                  <div>
                    <p className="text-sm font-medium text-ink">{cap.label}</p>
                    <p className="text-xs text-ink-muted mt-0.5">{cap.detail}</p>
                  </div>
                  <span
                    className={`text-xs font-medium whitespace-nowrap shrink-0 ${
                      cap.ok ? 'text-ok' : 'text-warn'
                    }`}
                  >
                    {cap.state}
                  </span>
                </li>
              ))}
            </ul>
          </section>

          {/* Local data management */}
          <section className="border border-line rounded-lg bg-surface p-6 space-y-4">
            <div>
              <h2 className="text-base font-semibold text-ink">Armazenamento local (IndexedDB)</h2>
              <p className="mt-1 text-xs text-ink-muted font-mono tabular-nums">
                {snapshot.meetings.length} reuniões · {snapshot.participants.length} participantes ·{' '}
                {snapshot.transcriptSegments.length} trechos · {snapshot.meetingMinutes.length}{' '}
                atas · {snapshot.actionItems.length} ações · {snapshot.calendarEvents.length}{' '}
                eventos · {snapshot.recordingFiles.length} arquivos (metadados)
              </p>
            </div>

            <div className="flex flex-wrap items-center gap-3 pt-1">
              <button
                type="button"
                onClick={handleExportJson}
                className="px-4 py-2 rounded-md border border-line-strong bg-surface-elevated hover:bg-surface-hover text-sm font-medium text-ink inline-flex items-center gap-2 cursor-pointer"
              >
                <Download className="w-4 h-4" aria-hidden="true" />
                Exportar backup JSON
              </button>
              <button
                type="button"
                onClick={() => setClearDialogOpen(true)}
                className="px-4 py-2 rounded-md border border-danger/45 text-danger hover:bg-danger/10 text-sm font-medium inline-flex items-center gap-2 cursor-pointer"
              >
                <Trash2 className="w-4 h-4" aria-hidden="true" />
                Limpar todos os dados locais
              </button>
            </div>
          </section>
        </div>
      )}

      <ConfirmDialog
        open={clearDialogOpen}
        title="Apagar todo o banco local IndexedDB?"
        description="Todas as reuniões, participantes, transcrições, atas, metadados de arquivos, ações, eventos da agenda e preferências serão removidos permanentemente deste navegador."
        confirmLabel="Apagar tudo"
        danger
        onCancel={() => setClearDialogOpen(false)}
        onConfirm={() => {
          setClearDialogOpen(false);
          void onClearAllData();
        }}
      />
    </div>
  );
}
