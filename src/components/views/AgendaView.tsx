import React, { useMemo, useState } from 'react';
import { ExternalLink, Plus, Trash2, X } from 'lucide-react';
import {
  CALENDAR_STATUS_LABELS,
  CalendarEvent,
  CalendarEventStatus,
  createId,
  formatDateTimePtBr,
  MeetingModality,
  MODALITY_LABELS,
  sanitizeExternalUrl,
  toLocalDateTimeInputValue,
  WorkspaceSnapshot,
} from '../../models/entities';
import { CalendarStatusText, ConfirmDialog, EmptyState, NoticeBox } from '../ui/Common';

interface AgendaViewProps {
  snapshot: WorkspaceSnapshot;
  onSaveEvent: (event: CalendarEvent) => Promise<void>;
  onDeleteEvent: (id: string) => Promise<void>;
  onOpenMeeting: (meetingId: string) => void;
  onNotify: (tone: 'success' | 'error' | 'info', text: string) => void;
}

type RangeTab = 'upcoming' | 'past' | 'all';

export function AgendaView({
  snapshot,
  onSaveEvent,
  onDeleteEvent,
  onOpenMeeting,
  onNotify,
}: AgendaViewProps) {
  const [range, setRange] = useState<RangeTab>('upcoming');
  const [formOpen, setFormOpen] = useState(false);
  const [editing, setEditing] = useState<CalendarEvent | null>(null);
  const [deleteTarget, setDeleteTarget] = useState<CalendarEvent | null>(null);

  const [title, setTitle] = useState('');
  const [description, setDescription] = useState('');
  const [meetingId, setMeetingId] = useState('');
  const [modality, setModality] = useState<MeetingModality>(
    snapshot.providerSettings.defaultModality,
  );
  const [startAt, setStartAt] = useState(() => toLocalDateTimeInputValue());
  const [endAt, setEndAt] = useState(() =>
    toLocalDateTimeInputValue(new Date(Date.now() + 3600 * 1000)),
  );
  const [locationOrLink, setLocationOrLink] = useState('');
  const [status, setStatus] = useState<CalendarEventStatus>('scheduled');

  const nowIso = new Date().toISOString();
  const meetingTitleMap = useMemo(
    () => new Map(snapshot.meetings.map((m) => [m.id, m.title])),
    [snapshot.meetings],
  );

  const visibleEvents = useMemo(() => {
    return snapshot.calendarEvents.filter((ev) => {
      if (range === 'upcoming') return ev.endAt >= nowIso;
      if (range === 'past') return ev.endAt < nowIso;
      return true;
    });
  }, [snapshot.calendarEvents, range, nowIso]);

  const openCreate = () => {
    const start = new Date();
    start.setMinutes(0, 0, 0);
    start.setHours(start.getHours() + 1);
    const end = new Date(start.getTime() + 3600 * 1000);
    setEditing(null);
    setTitle('');
    setDescription('');
    setMeetingId('');
    setModality(snapshot.providerSettings.defaultModality);
    setStartAt(toLocalDateTimeInputValue(start));
    setEndAt(toLocalDateTimeInputValue(end));
    setLocationOrLink('');
    setStatus('scheduled');
    setFormOpen(true);
  };

  const openEdit = (ev: CalendarEvent) => {
    setEditing(ev);
    setTitle(ev.title);
    setDescription(ev.description);
    setMeetingId(ev.meetingId ?? '');
    setModality(ev.modality);
    setStartAt(toLocalDateTimeInputValue(new Date(ev.startAt)));
    setEndAt(toLocalDateTimeInputValue(new Date(ev.endAt)));
    setLocationOrLink(ev.locationOrLink);
    setStatus(ev.status);
    setFormOpen(true);
  };

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!title.trim()) {
      onNotify('error', 'Informe o título do compromisso.');
      return;
    }
    const parsedStart = new Date(startAt);
    const parsedEnd = new Date(endAt);
    if (Number.isNaN(parsedStart.getTime()) || Number.isNaN(parsedEnd.getTime())) {
      onNotify('error', 'Informe datas de início e término válidas.');
      return;
    }
    if (parsedEnd.getTime() <= parsedStart.getTime()) {
      onNotify('error', 'O horário de término deve ser posterior ao início.');
      return;
    }
    const now = new Date().toISOString();
    await onSaveEvent({
      id: editing?.id ?? createId(),
      meetingId: meetingId || null,
      title: title.trim(),
      description: description.trim(),
      modality,
      startAt: parsedStart.toISOString(),
      endAt: parsedEnd.toISOString(),
      locationOrLink: locationOrLink.trim(),
      status,
      createdAt: editing?.createdAt ?? now,
      updatedAt: now,
    });
    setFormOpen(false);
  };

  const requestDelete = (ev: CalendarEvent) => {
    if (!snapshot.providerSettings.confirmBeforeDelete) {
      void onDeleteEvent(ev.id);
      return;
    }
    setDeleteTarget(ev);
  };

  return (
    <div className="space-y-6">
      <div className="flex flex-col sm:flex-row sm:items-end justify-between gap-4">
        <div>
          <h1 className="text-2xl sm:text-3xl font-semibold tracking-tight text-ink">Agenda</h1>
          <p className="mt-1 text-sm text-ink-secondary">
            Gerencie compromissos locais e vincule-os às suas reuniões cadastradas.
          </p>
        </div>
        <button
          type="button"
          onClick={openCreate}
          className="px-4 py-2 rounded-md bg-accent hover:bg-accent-hover text-white text-sm font-medium inline-flex items-center gap-1.5 whitespace-nowrap shrink-0 cursor-pointer"
        >
          <Plus className="w-4 h-4" aria-hidden="true" />
          Novo compromisso
        </button>
      </div>

      <NoticeBox tone="info" title="Sincronização externa não implementada">
        A integração com Google Calendar e Microsoft Outlook ainda não está implementada. Os
        compromissos abaixo são armazenados localmente no IndexedDB (entidade{' '}
        <code className="font-mono text-xs">CalendarEvent</code>).
      </NoticeBox>

      {/* Segmented range filter */}
      <div className="inline-flex items-center gap-1 p-1 rounded-lg bg-surface border border-line">
        {(
          [
            { id: 'upcoming', label: 'Próximos' },
            { id: 'past', label: 'Anteriores' },
            { id: 'all', label: 'Todos' },
          ] as const
        ).map((tab) => (
          <button
            key={tab.id}
            type="button"
            onClick={() => setRange(tab.id)}
            className={`px-3.5 py-1.5 rounded-md text-xs font-medium whitespace-nowrap cursor-pointer ${
              range === tab.id
                ? 'bg-accent-soft text-accent-text'
                : 'text-ink-secondary hover:text-ink'
            }`}
          >
            {tab.label}
          </button>
        ))}
      </div>

      {formOpen && (
        <form
          onSubmit={(e) => void handleSubmit(e)}
          className="border border-line-strong rounded-lg bg-surface-elevated p-6 space-y-4 max-w-3xl"
        >
          <div className="flex items-center justify-between">
            <h2 className="text-base font-semibold text-ink">
              {editing ? 'Editar compromisso' : 'Novo compromisso'}
            </h2>
            <button
              type="button"
              onClick={() => setFormOpen(false)}
              aria-label="Fechar formulário"
              className="p-1 text-ink-muted hover:text-ink cursor-pointer"
            >
              <X className="w-4 h-4" />
            </button>
          </div>

          <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
            <div className="space-y-1.5 sm:col-span-2">
              <label htmlFor="ev-title" className="block text-xs font-medium text-ink-secondary">
                Título <span className="text-danger">*</span>
              </label>
              <input
                id="ev-title"
                type="text"
                value={title}
                onChange={(e) => setTitle(e.target.value)}
                required
                className="w-full rounded-md border border-line-strong bg-canvas px-3.5 py-2 text-sm text-ink"
              />
            </div>

            <div className="space-y-1.5">
              <label htmlFor="ev-start" className="block text-xs font-medium text-ink-secondary">
                Início <span className="text-danger">*</span>
              </label>
              <input
                id="ev-start"
                type="datetime-local"
                value={startAt}
                onChange={(e) => setStartAt(e.target.value)}
                required
                className="w-full rounded-md border border-line-strong bg-canvas px-3 py-2 text-sm font-mono tabular-nums text-ink"
              />
            </div>

            <div className="space-y-1.5">
              <label htmlFor="ev-end" className="block text-xs font-medium text-ink-secondary">
                Término <span className="text-danger">*</span>
              </label>
              <input
                id="ev-end"
                type="datetime-local"
                value={endAt}
                onChange={(e) => setEndAt(e.target.value)}
                required
                className="w-full rounded-md border border-line-strong bg-canvas px-3 py-2 text-sm font-mono tabular-nums text-ink"
              />
            </div>

            <div className="space-y-1.5">
              <label htmlFor="ev-mod" className="block text-xs font-medium text-ink-secondary">
                Modalidade
              </label>
              <select
                id="ev-mod"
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
              <label htmlFor="ev-status" className="block text-xs font-medium text-ink-secondary">
                Status
              </label>
              <select
                id="ev-status"
                value={status}
                onChange={(e) => setStatus(e.target.value as CalendarEventStatus)}
                className="w-full rounded-md border border-line-strong bg-canvas px-3 py-2 text-sm text-ink"
              >
                {(Object.keys(CALENDAR_STATUS_LABELS) as CalendarEventStatus[]).map((st) => (
                  <option key={st} value={st}>
                    {CALENDAR_STATUS_LABELS[st]}
                  </option>
                ))}
              </select>
            </div>

            <div className="space-y-1.5">
              <label htmlFor="ev-meeting" className="block text-xs font-medium text-ink-secondary">
                Vincular a reunião (opcional)
              </label>
              <select
                id="ev-meeting"
                value={meetingId}
                onChange={(e) => setMeetingId(e.target.value)}
                className="w-full rounded-md border border-line-strong bg-canvas px-3 py-2 text-sm text-ink"
              >
                <option value="">Sem vínculo</option>
                {snapshot.meetings.map((m) => (
                  <option key={m.id} value={m.id}>
                    {m.title}
                  </option>
                ))}
              </select>
            </div>

            <div className="space-y-1.5">
              <label htmlFor="ev-loc" className="block text-xs font-medium text-ink-secondary">
                Local ou link
              </label>
              <input
                id="ev-loc"
                type="text"
                value={locationOrLink}
                onChange={(e) => setLocationOrLink(e.target.value)}
                placeholder="Sala física ou https://..."
                className="w-full rounded-md border border-line-strong bg-canvas px-3 py-2 text-sm text-ink"
              />
            </div>

            <div className="space-y-1.5 sm:col-span-2">
              <label htmlFor="ev-desc" className="block text-xs font-medium text-ink-secondary">
                Descrição
              </label>
              <textarea
                id="ev-desc"
                rows={2}
                value={description}
                onChange={(e) => setDescription(e.target.value)}
                className="w-full rounded-md border border-line-strong bg-canvas px-3.5 py-2 text-sm text-ink"
              />
            </div>
          </div>

          <div className="flex justify-end gap-2.5 pt-2">
            <button
              type="button"
              onClick={() => setFormOpen(false)}
              className="px-4 py-2 rounded-md border border-line-strong text-sm font-medium text-ink-secondary hover:text-ink cursor-pointer"
            >
              Cancelar
            </button>
            <button
              type="submit"
              className="px-4 py-2 rounded-md bg-accent hover:bg-accent-hover text-white text-sm font-medium cursor-pointer"
            >
              {editing ? 'Salvar alterações' : 'Salvar compromisso'}
            </button>
          </div>
        </form>
      )}

      {visibleEvents.length === 0 ? (
        <EmptyState
          title={
            range === 'upcoming'
              ? 'Nenhum compromisso futuro'
              : range === 'past'
                ? 'Nenhum compromisso anterior'
                : 'Agenda vazia'
          }
          description="Cadastre um compromisso manualmente ou crie uma nova reunião com a opção de adicionar à agenda marcada."
          actionLabel="Agendar compromisso"
          onAction={openCreate}
        />
      ) : (
        <ul className="border border-line rounded-lg bg-surface divide-y divide-line">
          {visibleEvents.map((ev) => {
            const safeUrl = sanitizeExternalUrl(ev.locationOrLink);
            const linkedTitle = ev.meetingId ? meetingTitleMap.get(ev.meetingId) : null;
            return (
              <li
                key={ev.id}
                className="p-5 flex flex-col sm:flex-row sm:items-center justify-between gap-4 hover:bg-surface-hover"
              >
                <div className="space-y-1 min-w-0">
                  <button
                    type="button"
                    onClick={() => openEdit(ev)}
                    className="text-left text-base font-medium text-ink hover:underline cursor-pointer"
                  >
                    {ev.title}
                  </button>
                  <div className="flex flex-wrap items-center gap-x-2 gap-y-0.5 text-xs text-ink-muted">
                    <CalendarStatusText status={ev.status} />
                    <span aria-hidden="true">·</span>
                    <span className="font-mono tabular-nums">
                      {formatDateTimePtBr(ev.startAt)} — {formatDateTimePtBr(ev.endAt)}
                    </span>
                    <span aria-hidden="true">·</span>
                    <span>{MODALITY_LABELS[ev.modality]}</span>
                  </div>
                  {ev.description && (
                    <p className="text-xs text-ink-secondary pt-0.5">{ev.description}</p>
                  )}
                  <div className="flex flex-wrap items-center gap-x-3 gap-y-1 pt-1 text-xs">
                    {linkedTitle && ev.meetingId && (
                      <button
                        type="button"
                        onClick={() => onOpenMeeting(ev.meetingId!)}
                        className="text-accent-text hover:underline cursor-pointer"
                      >
                        Abrir reunião: {linkedTitle}
                      </button>
                    )}
                    {safeUrl ? (
                      <a
                        href={safeUrl}
                        target="_blank"
                        rel="noopener noreferrer"
                        className="text-accent-text hover:underline inline-flex items-center gap-1"
                      >
                        Entrar no link
                        <ExternalLink className="w-3 h-3" aria-hidden="true" />
                      </a>
                    ) : ev.locationOrLink ? (
                      <span className="text-ink-muted">Local: {ev.locationOrLink}</span>
                    ) : null}
                  </div>
                </div>
                <div className="flex items-center gap-2 shrink-0">
                  <button
                    type="button"
                    onClick={() => openEdit(ev)}
                    className="px-3 py-1.5 rounded-md border border-line-strong text-xs font-medium text-ink-secondary hover:text-ink hover:bg-surface-elevated cursor-pointer"
                  >
                    Editar
                  </button>
                  <button
                    type="button"
                    onClick={() => requestDelete(ev)}
                    aria-label={`Excluir ${ev.title}`}
                    className="p-1.5 rounded-md text-ink-muted hover:text-danger hover:bg-surface-elevated cursor-pointer"
                  >
                    <Trash2 className="w-4 h-4" />
                  </button>
                </div>
              </li>
            );
          })}
        </ul>
      )}

      <ConfirmDialog
        open={Boolean(deleteTarget)}
        title="Excluir compromisso da agenda?"
        description={
          deleteTarget ? `O compromisso "${deleteTarget.title}" será removido do IndexedDB.` : ''
        }
        confirmLabel="Excluir"
        danger
        onCancel={() => setDeleteTarget(null)}
        onConfirm={() => {
          if (!deleteTarget) return;
          const id = deleteTarget.id;
          setDeleteTarget(null);
          void onDeleteEvent(id);
        }}
      />
    </div>
  );
}
