import {
  ActionItem,
  CalendarEvent,
  Meeting,
  MeetingModality,
  WorkspaceSnapshot,
} from '../models/entities';

export interface DashboardMetrics {
  totalMeetings: number;
  completedMeetings: number;
  activeOrScheduledMeetings: number;
  totalDurationSeconds: number;
  totalParticipants: number;
  totalTranscriptSegments: number;
  totalMinutes: number;
  totalRecordingMetadata: number;
  totalActionItems: number;
  openActionItems: number;
  completedActionItems: number;
  overdueActionItems: number;
  upcomingEventsCount: number;
  completionRatePercent: number | null;
  modalityCounts: Record<MeetingModality, number>;
  recentMeetings: Meeting[];
  urgentActions: ActionItem[];
  upcomingEvents: CalendarEvent[];
}

export function isActionOverdue(item: ActionItem, todayIsoDate: string): boolean {
  if (item.status === 'completed' || !item.dueDate) return false;
  return item.dueDate < todayIsoDate;
}

export function computeDashboardMetrics(snapshot: WorkspaceSnapshot): DashboardMetrics {
  const now = new Date();
  const nowIso = now.toISOString();
  const todayIsoDate = `${now.getFullYear()}-${String(now.getMonth() + 1).padStart(
    2,
    '0',
  )}-${String(now.getDate()).padStart(2, '0')}`;

  const modalityCounts: Record<MeetingModality, number> = {
    in_person: 0,
    online: 0,
    recording_import: 0,
  };

  let completedMeetings = 0;
  let activeOrScheduledMeetings = 0;
  let totalDurationSeconds = 0;

  for (const m of snapshot.meetings) {
    modalityCounts[m.modality] = (modalityCounts[m.modality] ?? 0) + 1;
    totalDurationSeconds += Math.max(0, m.durationSeconds || 0);
    if (m.status === 'completed') completedMeetings += 1;
    if (m.status === 'scheduled' || m.status === 'in_progress' || m.status === 'paused') {
      activeOrScheduledMeetings += 1;
    }
  }

  let completedActionItems = 0;
  let openActionItems = 0;
  let overdueActionItems = 0;

  for (const item of snapshot.actionItems) {
    if (item.status === 'completed') {
      completedActionItems += 1;
    } else {
      openActionItems += 1;
      if (isActionOverdue(item, todayIsoDate)) {
        overdueActionItems += 1;
      }
    }
  }

  const totalActionItems = snapshot.actionItems.length;
  const completionRatePercent =
    totalActionItems > 0 ? Math.round((completedActionItems / totalActionItems) * 100) : null;

  const recentMeetings = [...snapshot.meetings]
    .sort((a, b) => b.scheduledAt.localeCompare(a.scheduledAt))
    .slice(0, 6);

  const urgentActions = snapshot.actionItems
    .filter((item) => item.status !== 'completed')
    .sort((a, b) => {
      if (a.dueDate && b.dueDate) return a.dueDate.localeCompare(b.dueDate);
      if (a.dueDate) return -1;
      if (b.dueDate) return 1;
      const weight = { high: 0, medium: 1, low: 2 };
      return weight[a.priority] - weight[b.priority];
    })
    .slice(0, 5);

  const upcomingEvents = snapshot.calendarEvents
    .filter((ev) => ev.status === 'scheduled' && ev.endAt >= nowIso)
    .sort((a, b) => a.startAt.localeCompare(b.startAt))
    .slice(0, 5);

  return {
    totalMeetings: snapshot.meetings.length,
    completedMeetings,
    activeOrScheduledMeetings,
    totalDurationSeconds,
    totalParticipants: snapshot.participants.length,
    totalTranscriptSegments: snapshot.transcriptSegments.length,
    totalMinutes: snapshot.meetingMinutes.length,
    totalRecordingMetadata: snapshot.recordingFiles.length,
    totalActionItems,
    openActionItems,
    completedActionItems,
    overdueActionItems,
    upcomingEventsCount: upcomingEvents.length,
    completionRatePercent,
    modalityCounts,
    recentMeetings,
    urgentActions,
    upcomingEvents,
  };
}
