import React from 'react';
import { ArrowRight } from 'lucide-react';
import {
  formatDatePtBr,
  formatDateTimePtBr,
  formatDuration,
  MODALITY_LABELS,
  NavSection,
  WorkspaceSnapshot,
} from '../../models/entities';
import { computeDashboardMetrics, isActionOverdue } from '../../services/metricsService';
import {
  ActionPriorityText,
  ActionStatusText,
  EmptyState,
  MeetingStatusText,
} from '../ui/Common';

interface DashboardViewProps {
  snapshot: WorkspaceSnapshot;
  onNavigate: (section: NavSection) => void;
  onOpenMeeting: (meetingId: string) => void;
}

export function DashboardView({
  snapshot,
  onNavigate,
  onOpenMeeting,
}: DashboardViewProps) {
  const metrics = computeDashboardMetrics(snapshot);
  const now = new Date();
  const todayIso = `${now.getFullYear()}-${String(now.getMonth() + 1).padStart(2, '0')}-${String(
    now.getDate(),
  ).padStart(2, '0')}`;

  const meetingTitleById = new Map(snapshot.meetings.map((m) => [m.id, m.title]));
  const participantCountByMeeting = new Map<string, number>();
  for (const p of snapshot.participants) {
    participantCountByMeeting.set(p.meetingId, (participantCountByMeeting.get(p.meetingId) ?? 0) + 1);
  }

  return (
    <div className="space-y-8">
      {/* Page heading */}
      <div className="flex flex-col sm:flex-row sm:items-end justify-between gap-4">
        <div>
          <h1 className="text-2xl sm:text-3xl font-semibold tracking-tight text-ink">
            Visão geral
          </h1>
          <p className="mt-1 text-sm text-ink-secondary">
            Indicadores calculados exclusivamente a partir dos seus registros reais armazenados no
            IndexedDB.
          </p>
        </div>
      </div>

      {/* Primary KPI strip (single hairline surface, divided cleanly, tabular numerals) */}
      <section aria-label="Indicadores principais">
        <div className="grid grid-cols-1 sm:grid-cols-2 xl:grid-cols-4 border border-line rounded-lg bg-surface divide-y sm:divide-y-0 sm:divide-x divide-line overflow-hidden">
          <div className="p-5">
            <p className="text-xs font-medium text-ink-secondary">Reuniões registradas</p>
            <p className="mt-2 text-3xl font-semibold font-mono tabular-nums text-ink">
              {metrics.totalMeetings}
            </p>
            <p className="mt-2 text-xs text-ink-muted tabular-nums">
              {metrics.completedMeetings} encerrada{metrics.completedMeetings === 1 ? '' : 's'}
              {' · '}
              {metrics.activeOrScheduledMeetings} ativa
              {metrics.activeOrScheduledMeetings === 1 ? '' : 's'}/agendada
              {metrics.activeOrScheduledMeetings === 1 ? '' : 's'}
            </p>
          </div>

          <div className="p-5">
            <p className="text-xs font-medium text-ink-secondary">Ações em aberto</p>
            <p className="mt-2 text-3xl font-semibold font-mono tabular-nums text-ink">
              {metrics.openActionItems}
            </p>
            <p className="mt-2 text-xs text-ink-muted tabular-nums">
              {metrics.overdueActionItems > 0 ? (
                <span className="text-danger">{metrics.overdueActionItems} atrasada(s)</span>
              ) : (
                <span>0 atrasadas</span>
              )}
              {' · '}
              {metrics.completionRatePercent !== null
                ? `${metrics.completionRatePercent}% concluído`
                : 'Sem tarefas'}
            </p>
          </div>

          <div className="p-5">
            <p className="text-xs font-medium text-ink-secondary">Tempo total registrado</p>
            <p className="mt-2 text-3xl font-semibold font-mono tabular-nums text-ink">
              {formatDuration(metrics.totalDurationSeconds)}
            </p>
            <p className="mt-2 text-xs text-ink-muted tabular-nums">
              {metrics.totalTranscriptSegments} trecho
              {metrics.totalTranscriptSegments === 1 ? '' : 's'} de transcrição
              {' · '}
              {metrics.totalMinutes} ata{metrics.totalMinutes === 1 ? '' : 's'}
            </p>
          </div>

          <div className="p-5">
            <p className="text-xs font-medium text-ink-secondary">Compromissos futuros</p>
            <p className="mt-2 text-3xl font-semibold font-mono tabular-nums text-ink">
              {metrics.upcomingEventsCount}
            </p>
            <p className="mt-2 text-xs text-ink-muted tabular-nums">
              {metrics.totalParticipants} participante
              {metrics.totalParticipants === 1 ? '' : 's'}
              {' · '}
              {metrics.totalRecordingMetadata} arquivo
              {metrics.totalRecordingMetadata === 1 ? '' : 's'}
            </p>
          </div>
        </div>
      </section>

      {/* Modality distribution bar (only shows real proportions) */}
      <section aria-label="Distribuição por modalidade" className="border border-line rounded-lg bg-surface p-5">
        <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-2">
          <h2 className="text-sm font-semibold text-ink">Modalidades registradas</h2>
          <p className="text-xs text-ink-muted font-mono tabular-nums">
            Total: {metrics.totalMeetings}
          </p>
        </div>
        <div className="mt-4 grid grid-cols-1 sm:grid-cols-3 gap-4">
          {(['in_person', 'online', 'recording_import'] as const).map((mod) => {
            const count = metrics.modalityCounts[mod];
            const pct = metrics.totalMeetings > 0 ? Math.round((count / metrics.totalMeetings) * 100) : 0;
            return (
              <div key={mod} className="space-y-2">
                <div className="flex items-center justify-between text-xs">
                  <span className="text-ink-secondary">{MODALITY_LABELS[mod]}</span>
                  <span className="font-mono tabular-nums text-ink">
                    {count} ({pct}%)
                  </span>
                </div>
                <div className="h-1.5 w-full rounded-xs bg-surface-elevated overflow-hidden">
                  <div
                    className="h-full bg-accent transition-all duration-200"
                    style={{ width: `${pct}%` }}
                  />
                </div>
              </div>
            );
          })}
        </div>
      </section>

      {/* Main content grid: Recent Meetings (wide) + Action Plan & Agenda summary */}
      <div className="grid grid-cols-1 xl:grid-cols-3 gap-6 items-start">
        {/* Recent meetings */}
        <section className="xl:col-span-2 space-y-3" aria-label="Reuniões recentes">
          <div className="flex items-center justify-between gap-4">
            <h2 className="text-base font-semibold text-ink">Reuniões recentes</h2>
            {metrics.totalMeetings > 0 && (
              <button
                type="button"
                onClick={() => onNavigate('history')}
                className="text-xs font-medium text-accent-text hover:underline inline-flex items-center gap-1 whitespace-nowrap shrink-0 cursor-pointer"
              >
                Ver histórico completo
                <ArrowRight className="w-3.5 h-3.5" aria-hidden="true" />
              </button>
            )}
          </div>

          {metrics.recentMeetings.length === 0 ? (
            <EmptyState
              title="Nenhuma reunião registrada"
              description="Cadastre sua primeira reunião para começar a acompanhar participantes, pautas, transcrições manuais, atas e indicadores reais."
              actionLabel="Criar primeira reunião"
              onAction={() => onNavigate('new-meeting')}
              secondaryLabel="Agendar na agenda"
              onSecondary={() => onNavigate('agenda')}
            />
          ) : (
            <div className="border border-line rounded-lg bg-surface overflow-x-auto">
              <table className="w-full text-left border-collapse min-w-[560px]">
                <thead>
                  <tr className="border-b border-line text-xs font-medium text-ink-muted">
                    <th className="py-3 px-4">Título</th>
                    <th className="py-3 px-4">Modalidade</th>
                    <th className="py-3 px-4">Data</th>
                    <th className="py-3 px-4 text-right">Participantes</th>
                    <th className="py-3 px-4 text-right">Status</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-line text-sm">
                  {metrics.recentMeetings.map((meeting) => (
                    <tr
                      key={meeting.id}
                      onClick={() => onOpenMeeting(meeting.id)}
                      className="hover:bg-surface-hover cursor-pointer"
                    >
                      <td className="py-3 px-4">
                        <p className="font-medium text-ink truncate max-w-[260px]">
                          {meeting.title}
                        </p>
                        {meeting.objective && (
                          <p className="text-xs text-ink-muted truncate max-w-[260px] mt-0.5">
                            {meeting.objective}
                          </p>
                        )}
                      </td>
                      <td className="py-3 px-4 text-xs text-ink-secondary whitespace-nowrap">
                        {MODALITY_LABELS[meeting.modality]}
                      </td>
                      <td className="py-3 px-4 text-xs font-mono tabular-nums text-ink-secondary whitespace-nowrap">
                        {formatDateTimePtBr(meeting.scheduledAt)}
                      </td>
                      <td className="py-3 px-4 text-xs font-mono tabular-nums text-ink-secondary text-right">
                        {participantCountByMeeting.get(meeting.id) ?? 0}
                      </td>
                      <td className="py-3 px-4 text-right whitespace-nowrap">
                        <MeetingStatusText status={meeting.status} />
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          )}
        </section>

        {/* Right rail: Urgent Actions + Upcoming Events */}
        <div className="space-y-6">
          <section className="space-y-3" aria-label="Próximas ações">
            <div className="flex items-center justify-between gap-2">
              <h2 className="text-base font-semibold text-ink">Plano de ação prioritário</h2>
              <button
                type="button"
                onClick={() => onNavigate('action-plan')}
                className="text-xs font-medium text-accent-text hover:underline whitespace-nowrap shrink-0 cursor-pointer"
              >
                Abrir
              </button>
            </div>
            {metrics.urgentActions.length === 0 ? (
              <div className="border border-line rounded-lg bg-surface p-5 text-sm text-ink-muted">
                Nenhuma ação em aberto no momento.
              </div>
            ) : (
              <ul className="border border-line rounded-lg bg-surface divide-y divide-line">
                {metrics.urgentActions.map((item) => {
                  const overdue = isActionOverdue(item, todayIso);
                  return (
                    <li key={item.id} className="p-4 space-y-1.5">
                      <p className="text-sm font-medium text-ink leading-snug">{item.title}</p>
                      <div className="flex flex-wrap items-center gap-x-2 gap-y-0.5 text-xs text-ink-muted">
                        <ActionStatusText status={item.status} />
                        <span aria-hidden="true">·</span>
                        <ActionPriorityText priority={item.priority} />
                        {item.assigneeName && (
                          <>
                            <span aria-hidden="true">·</span>
                            <span>{item.assigneeName}</span>
                          </>
                        )}
                      </div>
                      <div className="flex items-center justify-between text-xs text-ink-muted pt-0.5">
                        <span className="truncate max-w-[180px]">
                          {meetingTitleById.get(item.meetingId) ?? 'Reunião'}
                        </span>
                        <span
                          className={`font-mono tabular-nums whitespace-nowrap ${
                            overdue ? 'text-danger font-medium' : ''
                          }`}
                        >
                          {item.dueDate ? formatDatePtBr(item.dueDate) : 'Sem prazo'}
                        </span>
                      </div>
                    </li>
                  );
                })}
              </ul>
            )}
          </section>

          <section className="space-y-3" aria-label="Próximos compromissos">
            <div className="flex items-center justify-between gap-2">
              <h2 className="text-base font-semibold text-ink">Próximos na agenda</h2>
              <button
                type="button"
                onClick={() => onNavigate('agenda')}
                className="text-xs font-medium text-accent-text hover:underline whitespace-nowrap shrink-0 cursor-pointer"
              >
                Abrir
              </button>
            </div>
            {metrics.upcomingEvents.length === 0 ? (
              <div className="border border-line rounded-lg bg-surface p-5 text-sm text-ink-muted">
                Nenhum compromisso futuro agendado.
              </div>
            ) : (
              <ul className="border border-line rounded-lg bg-surface divide-y divide-line">
                {metrics.upcomingEvents.map((ev) => (
                  <li key={ev.id} className="p-4 space-y-1">
                    <p className="text-sm font-medium text-ink">{ev.title}</p>
                    <p className="text-xs text-ink-muted font-mono tabular-nums">
                      {formatDateTimePtBr(ev.startAt)} · {MODALITY_LABELS[ev.modality]}
                    </p>
                  </li>
                ))}
              </ul>
            )}
          </section>
        </div>
      </div>
    </div>
  );
}
