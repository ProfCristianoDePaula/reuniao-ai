import React, { useMemo, useState } from 'react';
import { Plus, Search, Trash2, X } from 'lucide-react';
import {
  ACTION_PRIORITY_LABELS,
  ACTION_STATUS_LABELS,
  ActionItem,
  ActionItemPriority,
  ActionItemStatus,
  createId,
  formatDatePtBr,
  WorkspaceSnapshot,
} from '../../models/entities';
import { isActionOverdue } from '../../services/metricsService';
import {
  ActionPriorityText,
  ActionStatusText,
  ConfirmDialog,
  EmptyState,
} from '../ui/Common';

interface ActionPlanViewProps {
  snapshot: WorkspaceSnapshot;
  onSaveAction: (item: ActionItem) => Promise<void>;
  onDeleteAction: (id: string) => Promise<void>;
  onOpenMeeting: (meetingId: string) => void;
  onCreateMeeting: () => void;
  onNotify: (tone: 'success' | 'error' | 'info', text: string) => void;
}

export function ActionPlanView({
  snapshot,
  onSaveAction,
  onDeleteAction,
  onOpenMeeting,
  onCreateMeeting,
  onNotify,
}: ActionPlanViewProps) {
  const [search, setSearch] = useState('');
  const [statusFilter, setStatusFilter] = useState<ActionItemStatus | 'all'>('all');
  const [priorityFilter, setPriorityFilter] = useState<ActionItemPriority | 'all'>('all');
  const [meetingFilter, setMeetingFilter] = useState<string>('all');

  // Create / edit form
  const [formOpen, setFormOpen] = useState(false);
  const [editing, setEditing] = useState<ActionItem | null>(null);
  const [title, setTitle] = useState('');
  const [description, setDescription] = useState('');
  const [meetingId, setMeetingId] = useState('');
  const [participantId, setParticipantId] = useState('');
  const [assigneeName, setAssigneeName] = useState('');
  const [dueDate, setDueDate] = useState('');
  const [priority, setPriority] = useState<ActionItemPriority>('medium');
  const [status, setStatus] = useState<ActionItemStatus>('pending');

  const [deleteTarget, setDeleteTarget] = useState<ActionItem | null>(null);

  const now = new Date();
  const todayIso = `${now.getFullYear()}-${String(now.getMonth() + 1).padStart(2, '0')}-${String(
    now.getDate(),
  ).padStart(2, '0')}`;

  const meetingTitleMap = useMemo(
    () => new Map(snapshot.meetings.map((m) => [m.id, m.title])),
    [snapshot.meetings],
  );

  const meetingParticipants = useMemo(
    () => snapshot.participants.filter((p) => p.meetingId === meetingId),
    [snapshot.participants, meetingId],
  );

  const filtered = useMemo(() => {
    const q = search.trim().toLowerCase();
    return snapshot.actionItems.filter((item) => {
      if (statusFilter !== 'all' && item.status !== statusFilter) return false;
      if (priorityFilter !== 'all' && item.priority !== priorityFilter) return false;
      if (meetingFilter !== 'all' && item.meetingId !== meetingFilter) return false;
      if (!q) return true;
      return (
        item.title.toLowerCase().includes(q) ||
        item.description.toLowerCase().includes(q) ||
        item.assigneeName.toLowerCase().includes(q)
      );
    });
  }, [snapshot.actionItems, search, statusFilter, priorityFilter, meetingFilter]);

  const counts = useMemo(() => {
    let pending = 0;
    let inProgress = 0;
    let completed = 0;
    let overdue = 0;
    for (const a of snapshot.actionItems) {
      if (a.status === 'pending') pending += 1;
      if (a.status === 'in_progress') inProgress += 1;
      if (a.status === 'completed') completed += 1;
      if (isActionOverdue(a, todayIso)) overdue += 1;
    }
    return { pending, inProgress, completed, overdue };
  }, [snapshot.actionItems, todayIso]);

  const openCreateForm = () => {
    setEditing(null);
    setTitle('');
    setDescription('');
    setMeetingId(snapshot.meetings[0]?.id ?? '');
    setParticipantId('');
    setAssigneeName('');
    setDueDate('');
    setPriority('medium');
    setStatus('pending');
    setFormOpen(true);
  };

  const openEditForm = (item: ActionItem) => {
    setEditing(item);
    setTitle(item.title);
    setDescription(item.description);
    setMeetingId(item.meetingId);
    setParticipantId(item.participantId ?? '');
    setAssigneeName(item.assigneeName);
    setDueDate(item.dueDate ?? '');
    setPriority(item.priority);
    setStatus(item.status);
    setFormOpen(true);
  };

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!title.trim()) {
      onNotify('error', 'Informe o título da ação.');
      return;
    }
    if (!meetingId) {
      onNotify('error', 'Vincule a ação a uma reunião existente.');
      return;
    }
    const matchedParticipant = snapshot.participants.find((p) => p.id === participantId);
    const nowIso = new Date().toISOString();
    await onSaveAction({
      id: editing?.id ?? createId(),
      meetingId,
      participantId: matchedParticipant ? matchedParticipant.id : null,
      assigneeName: matchedParticipant?.name || assigneeName.trim(),
      title: title.trim(),
      description: description.trim(),
      dueDate: dueDate || null,
      priority,
      status,
      createdAt: editing?.createdAt ?? nowIso,
      updatedAt: nowIso,
    });
    setFormOpen(false);
  };

  const handleRequestDelete = (item: ActionItem) => {
    if (!snapshot.providerSettings.confirmBeforeDelete) {
      void onDeleteAction(item.id);
      return;
    }
    setDeleteTarget(item);
  };

  return (
    <div className="space-y-6">
      <div className="flex flex-col sm:flex-row sm:items-end justify-between gap-4">
        <div>
          <h1 className="text-2xl sm:text-3xl font-semibold tracking-tight text-ink">
            Plano de ação
          </h1>
          <p className="mt-1 text-sm text-ink-secondary">
            Acompanhe encaminhamentos, responsáveis, prioridades e prazos vinculados às suas
            reuniões.
          </p>
        </div>
        {snapshot.meetings.length > 0 && (
          <button
            type="button"
            onClick={openCreateForm}
            className="px-4 py-2 rounded-md bg-accent hover:bg-accent-hover text-white text-sm font-medium inline-flex items-center gap-1.5 whitespace-nowrap shrink-0 cursor-pointer"
          >
            <Plus className="w-4 h-4" aria-hidden="true" />
            Nova ação
          </button>
        )}
      </div>

      {/* Inline summary counters */}
      <div className="grid grid-cols-2 lg:grid-cols-4 border border-line rounded-lg bg-surface divide-y lg:divide-y-0 divide-x divide-line overflow-hidden">
        <div className="p-4">
          <p className="text-xs text-ink-secondary">Pendentes</p>
          <p className="mt-1 text-2xl font-mono font-semibold tabular-nums text-ink">
            {counts.pending}
          </p>
        </div>
        <div className="p-4">
          <p className="text-xs text-ink-secondary">Em execução</p>
          <p className="mt-1 text-2xl font-mono font-semibold tabular-nums text-accent-text">
            {counts.inProgress}
          </p>
        </div>
        <div className="p-4">
          <p className="text-xs text-ink-secondary">Concluídas</p>
          <p className="mt-1 text-2xl font-mono font-semibold tabular-nums text-ok">
            {counts.completed}
          </p>
        </div>
        <div className="p-4">
          <p className="text-xs text-ink-secondary">Atrasadas</p>
          <p
            className={`mt-1 text-2xl font-mono font-semibold tabular-nums ${
              counts.overdue > 0 ? 'text-danger' : 'text-ink'
            }`}
          >
            {counts.overdue}
          </p>
        </div>
      </div>

      {/* Create / Edit drawer inline panel */}
      {formOpen && (
        <form
          onSubmit={(e) => void handleSubmit(e)}
          className="border border-line-strong rounded-lg bg-surface-elevated p-6 space-y-4"
        >
          <div className="flex items-center justify-between">
            <h2 className="text-base font-semibold text-ink">
              {editing ? 'Editar ação' : 'Cadastrar nova ação'}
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
              <label htmlFor="ap-title" className="block text-xs font-medium text-ink-secondary">
                Título da ação <span className="text-danger">*</span>
              </label>
              <input
                id="ap-title"
                type="text"
                value={title}
                onChange={(e) => setTitle(e.target.value)}
                required
                className="w-full rounded-md border border-line-strong bg-canvas px-3.5 py-2 text-sm text-ink"
              />
            </div>

            <div className="space-y-1.5">
              <label htmlFor="ap-meeting" className="block text-xs font-medium text-ink-secondary">
                Reunião vinculada <span className="text-danger">*</span>
              </label>
              <select
                id="ap-meeting"
                value={meetingId}
                onChange={(e) => {
                  setMeetingId(e.target.value);
                  setParticipantId('');
                }}
                required
                className="w-full rounded-md border border-line-strong bg-canvas px-3 py-2 text-sm text-ink"
              >
                {snapshot.meetings.map((m) => (
                  <option key={m.id} value={m.id}>
                    {m.title}
                  </option>
                ))}
              </select>
            </div>

            <div className="space-y-1.5">
              <label htmlFor="ap-assignee" className="block text-xs font-medium text-ink-secondary">
                Responsável
              </label>
              {meetingParticipants.length > 0 ? (
                <div className="flex gap-2">
                  <select
                    value={participantId}
                    onChange={(e) => setParticipantId(e.target.value)}
                    className="flex-1 rounded-md border border-line-strong bg-canvas px-3 py-2 text-sm text-ink"
                  >
                    <option value="">Outro (informar nome)</option>
                    {meetingParticipants.map((p) => (
                      <option key={p.id} value={p.id}>
                        {p.name}
                      </option>
                    ))}
                  </select>
                  {!participantId && (
                    <input
                      id="ap-assignee"
                      type="text"
                      value={assigneeName}
                      onChange={(e) => setAssigneeName(e.target.value)}
                      placeholder="Nome"
                      className="flex-1 rounded-md border border-line-strong bg-canvas px-3 py-2 text-sm text-ink"
                    />
                  )}
                </div>
              ) : (
                <input
                  id="ap-assignee"
                  type="text"
                  value={assigneeName}
                  onChange={(e) => setAssigneeName(e.target.value)}
                  placeholder="Nome do responsável"
                  className="w-full rounded-md border border-line-strong bg-canvas px-3 py-2 text-sm text-ink"
                />
              )}
            </div>

            <div className="space-y-1.5">
              <label htmlFor="ap-due" className="block text-xs font-medium text-ink-secondary">
                Prazo
              </label>
              <input
                id="ap-due"
                type="date"
                value={dueDate}
                onChange={(e) => setDueDate(e.target.value)}
                className="w-full rounded-md border border-line-strong bg-canvas px-3 py-2 text-sm font-mono tabular-nums text-ink"
              />
            </div>

            <div className="grid grid-cols-2 gap-3">
              <div className="space-y-1.5">
                <label htmlFor="ap-prio" className="block text-xs font-medium text-ink-secondary">
                  Prioridade
                </label>
                <select
                  id="ap-prio"
                  value={priority}
                  onChange={(e) => setPriority(e.target.value as ActionItemPriority)}
                  className="w-full rounded-md border border-line-strong bg-canvas px-3 py-2 text-sm text-ink"
                >
                  {(Object.keys(ACTION_PRIORITY_LABELS) as ActionItemPriority[]).map((p) => (
                    <option key={p} value={p}>
                      {ACTION_PRIORITY_LABELS[p]}
                    </option>
                  ))}
                </select>
              </div>
              <div className="space-y-1.5">
                <label htmlFor="ap-stat" className="block text-xs font-medium text-ink-secondary">
                  Status
                </label>
                <select
                  id="ap-stat"
                  value={status}
                  onChange={(e) => setStatus(e.target.value as ActionItemStatus)}
                  className="w-full rounded-md border border-line-strong bg-canvas px-3 py-2 text-sm text-ink"
                >
                  {(Object.keys(ACTION_STATUS_LABELS) as ActionItemStatus[]).map((s) => (
                    <option key={s} value={s}>
                      {ACTION_STATUS_LABELS[s]}
                    </option>
                  ))}
                </select>
              </div>
            </div>

            <div className="space-y-1.5 sm:col-span-2">
              <label htmlFor="ap-desc" className="block text-xs font-medium text-ink-secondary">
                Detalhes
              </label>
              <textarea
                id="ap-desc"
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
              {editing ? 'Salvar alterações' : 'Criar ação'}
            </button>
          </div>
        </form>
      )}

      {/* Filter toolbar */}
      {snapshot.actionItems.length > 0 && (
        <div className="flex flex-col lg:flex-row gap-3">
          <div className="relative flex-1 min-w-0">
            <Search
              className="w-4 h-4 text-ink-muted absolute left-3 top-1/2 -translate-y-1/2 pointer-events-none"
              aria-hidden="true"
            />
            <input
              type="search"
              value={search}
              onChange={(e) => setSearch(e.target.value)}
              placeholder="Buscar por ação ou responsável..."
              className="w-full rounded-md border border-line-strong bg-surface pl-9 pr-3.5 py-2 text-sm text-ink placeholder:text-ink-muted"
            />
          </div>
          <select
            value={statusFilter}
            onChange={(e) => setStatusFilter(e.target.value as ActionItemStatus | 'all')}
            aria-label="Filtrar por status"
            className="rounded-md border border-line-strong bg-surface px-3 py-2 text-sm text-ink"
          >
            <option value="all">Todos os status</option>
            {(Object.keys(ACTION_STATUS_LABELS) as ActionItemStatus[]).map((s) => (
              <option key={s} value={s}>
                {ACTION_STATUS_LABELS[s]}
              </option>
            ))}
          </select>
          <select
            value={priorityFilter}
            onChange={(e) => setPriorityFilter(e.target.value as ActionItemPriority | 'all')}
            aria-label="Filtrar por prioridade"
            className="rounded-md border border-line-strong bg-surface px-3 py-2 text-sm text-ink"
          >
            <option value="all">Todas as prioridades</option>
            {(Object.keys(ACTION_PRIORITY_LABELS) as ActionItemPriority[]).map((p) => (
              <option key={p} value={p}>
                {ACTION_PRIORITY_LABELS[p]}
              </option>
            ))}
          </select>
          <select
            value={meetingFilter}
            onChange={(e) => setMeetingFilter(e.target.value)}
            aria-label="Filtrar por reunião"
            className="rounded-md border border-line-strong bg-surface px-3 py-2 text-sm text-ink max-w-xs"
          >
            <option value="all">Todas as reuniões</option>
            {snapshot.meetings.map((m) => (
              <option key={m.id} value={m.id}>
                {m.title}
              </option>
            ))}
          </select>
        </div>
      )}

      {/* List */}
      {snapshot.meetings.length === 0 ? (
        <EmptyState
          title="Crie uma reunião primeiro"
          description="Cada item do plano de ação é relacionado a uma reunião por ID. Cadastre sua primeira reunião para começar."
          actionLabel="Nova reunião"
          onAction={onCreateMeeting}
        />
      ) : snapshot.actionItems.length === 0 ? (
        <EmptyState
          title="Nenhuma ação cadastrada"
          description="Registre tarefas, responsáveis e prazos definidos em suas reuniões."
          actionLabel="Cadastrar primeira ação"
          onAction={openCreateForm}
        />
      ) : filtered.length === 0 ? (
        <EmptyState
          title="Nenhuma ação encontrada"
          description="Nenhum item corresponde aos filtros atuais."
          actionLabel="Limpar filtros"
          onAction={() => {
            setSearch('');
            setStatusFilter('all');
            setPriorityFilter('all');
            setMeetingFilter('all');
          }}
        />
      ) : (
        <div className="border border-line rounded-lg bg-surface overflow-x-auto">
          <table className="w-full text-left border-collapse min-w-[760px]">
            <thead>
              <tr className="border-b border-line text-xs font-medium text-ink-muted">
                <th className="py-3 px-4">Ação</th>
                <th className="py-3 px-4">Reunião</th>
                <th className="py-3 px-4">Responsável</th>
                <th className="py-3 px-4">Prioridade</th>
                <th className="py-3 px-4">Prazo</th>
                <th className="py-3 px-4">Status</th>
                <th className="py-3 px-4 text-right">Gerenciar</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-line text-sm">
              {filtered.map((item) => {
                const overdue = isActionOverdue(item, todayIso);
                return (
                  <tr key={item.id} className="hover:bg-surface-hover">
                    <td className="py-3 px-4">
                      <button
                        type="button"
                        onClick={() => openEditForm(item)}
                        className={`text-left font-medium hover:underline cursor-pointer ${
                          item.status === 'completed' ? 'line-through text-ink-muted' : 'text-ink'
                        }`}
                      >
                        {item.title}
                      </button>
                      {item.description && (
                        <p className="text-xs text-ink-muted truncate max-w-[260px] mt-0.5">
                          {item.description}
                        </p>
                      )}
                    </td>
                    <td className="py-3 px-4 text-xs">
                      <button
                        type="button"
                        onClick={() => onOpenMeeting(item.meetingId)}
                        className="text-accent-text hover:underline truncate max-w-[180px] block cursor-pointer"
                      >
                        {meetingTitleMap.get(item.meetingId) ?? 'Reunião'}
                      </button>
                    </td>
                    <td className="py-3 px-4 text-xs text-ink-secondary whitespace-nowrap">
                      {item.assigneeName || '—'}
                    </td>
                    <td className="py-3 px-4 whitespace-nowrap">
                      <ActionPriorityText priority={item.priority} />
                    </td>
                    <td className="py-3 px-4 text-xs font-mono tabular-nums whitespace-nowrap">
                      {item.dueDate ? (
                        <span className={overdue ? 'text-danger font-medium' : 'text-ink-secondary'}>
                          {formatDatePtBr(item.dueDate)}
                          {overdue ? ' (Atrasada)' : ''}
                        </span>
                      ) : (
                        <span className="text-ink-muted">—</span>
                      )}
                    </td>
                    <td className="py-3 px-4 whitespace-nowrap">
                      <select
                        value={item.status}
                        onChange={(e) =>
                          void onSaveAction({
                            ...item,
                            status: e.target.value as ActionItemStatus,
                            updatedAt: new Date().toISOString(),
                          })
                        }
                        aria-label={`Status de ${item.title}`}
                        className="rounded-md border border-line-strong bg-canvas px-2 py-1 text-xs text-ink"
                      >
                        {(Object.keys(ACTION_STATUS_LABELS) as ActionItemStatus[]).map((s) => (
                          <option key={s} value={s}>
                            {ACTION_STATUS_LABELS[s]}
                          </option>
                        ))}
                      </select>
                      <span className="sr-only">
                        <ActionStatusText status={item.status} />
                      </span>
                    </td>
                    <td className="py-3 px-4 text-right whitespace-nowrap">
                      <button
                        type="button"
                        onClick={() => handleRequestDelete(item)}
                        aria-label={`Excluir ${item.title}`}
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
        title="Excluir item do plano de ação?"
        description={
          deleteTarget ? `A ação "${deleteTarget.title}" será removida permanentemente.` : ''
        }
        confirmLabel="Excluir ação"
        danger
        onCancel={() => setDeleteTarget(null)}
        onConfirm={() => {
          if (!deleteTarget) return;
          const id = deleteTarget.id;
          setDeleteTarget(null);
          void onDeleteAction(id);
        }}
      />
    </div>
  );
}
