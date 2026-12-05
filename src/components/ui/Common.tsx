import React, { useEffect } from 'react';
import { AlertCircle, CheckCircle2, Info, X } from 'lucide-react';
import {
  ACTION_PRIORITY_LABELS,
  ACTION_STATUS_LABELS,
  ActionItemPriority,
  ActionItemStatus,
  CALENDAR_STATUS_LABELS,
  CalendarEventStatus,
  MEETING_STATUS_LABELS,
  MeetingStatus,
} from '../../models/entities';

interface EmptyStateProps {
  title: string;
  description: string;
  actionLabel?: string;
  onAction?: () => void;
  secondaryLabel?: string;
  onSecondary?: () => void;
}

export function EmptyState({
  title,
  description,
  actionLabel,
  onAction,
  secondaryLabel,
  onSecondary,
}: EmptyStateProps) {
  return (
    <div className="border border-dashed border-line-strong rounded-lg px-6 py-12 text-center bg-surface/40">
      <h3 className="text-base font-semibold text-ink">{title}</h3>
      <p className="mt-2 text-sm text-ink-secondary max-w-md mx-auto leading-relaxed">
        {description}
      </p>
      {(actionLabel || secondaryLabel) && (
        <div className="mt-6 flex flex-wrap items-center justify-center gap-3">
          {actionLabel && onAction && (
            <button
              type="button"
              onClick={onAction}
              className="px-4 py-2 text-sm font-medium rounded-md bg-accent text-white hover:bg-accent-hover whitespace-nowrap shrink-0 cursor-pointer"
            >
              {actionLabel}
            </button>
          )}
          {secondaryLabel && onSecondary && (
            <button
              type="button"
              onClick={onSecondary}
              className="px-4 py-2 text-sm font-medium rounded-md border border-line-strong text-ink-secondary hover:text-ink hover:bg-surface-hover whitespace-nowrap shrink-0 cursor-pointer"
            >
              {secondaryLabel}
            </button>
          )}
        </div>
      )}
    </div>
  );
}

interface NoticeBoxProps {
  tone?: 'info' | 'warn' | 'error';
  title: string;
  children: React.ReactNode;
}

export function NoticeBox({ tone = 'info', title, children }: NoticeBoxProps) {
  const styles = {
    info: 'border-line-strong bg-surface text-ink-secondary',
    warn: 'border-warn/35 bg-warn/8 text-ink-secondary',
    error: 'border-danger/40 bg-danger/10 text-ink-secondary',
  }[tone];

  const titleColor = {
    info: 'text-ink',
    warn: 'text-warn',
    error: 'text-danger',
  }[tone];

  const Icon = tone === 'error' || tone === 'warn' ? AlertCircle : Info;

  return (
    <div role={tone === 'error' ? 'alert' : 'note'} className={`border rounded-lg p-4 ${styles}`}>
      <div className="flex items-start gap-3">
        <Icon className={`w-4 h-4 mt-0.5 shrink-0 ${titleColor}`} aria-hidden="true" />
        <div className="text-sm leading-relaxed min-w-0">
          <p className={`font-medium ${titleColor}`}>{title}</p>
          <div className="mt-1 text-ink-secondary">{children}</div>
        </div>
      </div>
    </div>
  );
}

export interface ToastMessage {
  id: string;
  tone: 'success' | 'error' | 'info';
  text: string;
}

export function ToastBanner({
  toast,
  onDismiss,
}: {
  toast: ToastMessage | null;
  onDismiss: () => void;
}) {
  useEffect(() => {
    if (!toast) return;
    const timer = window.setTimeout(onDismiss, 5000);
    return () => window.clearTimeout(timer);
  }, [toast, onDismiss]);

  if (!toast) return null;

  const icon =
    toast.tone === 'success' ? (
      <CheckCircle2 className="w-4 h-4 text-ok shrink-0" aria-hidden="true" />
    ) : toast.tone === 'error' ? (
      <AlertCircle className="w-4 h-4 text-danger shrink-0" aria-hidden="true" />
    ) : (
      <Info className="w-4 h-4 text-accent-text shrink-0" aria-hidden="true" />
    );

  const border =
    toast.tone === 'error'
      ? 'border-danger/50'
      : toast.tone === 'success'
        ? 'border-ok/40'
        : 'border-line-strong';

  return (
    <div
      role="status"
      aria-live="polite"
      className={`fixed bottom-5 right-5 z-50 max-w-md border ${border} bg-surface-elevated text-ink rounded-lg px-4 py-3 flex items-start gap-3 shadow-lg shadow-black/40`}
    >
      <div className="mt-0.5">{icon}</div>
      <p className="text-sm leading-snug flex-1">{toast.text}</p>
      <button
        type="button"
        onClick={onDismiss}
        aria-label="Fechar aviso"
        className="text-ink-muted hover:text-ink p-0.5 cursor-pointer"
      >
        <X className="w-4 h-4" />
      </button>
    </div>
  );
}

interface ConfirmDialogProps {
  open: boolean;
  title: string;
  description: string;
  confirmLabel?: string;
  cancelLabel?: string;
  danger?: boolean;
  onConfirm: () => void;
  onCancel: () => void;
}

export function ConfirmDialog({
  open,
  title,
  description,
  confirmLabel = 'Confirmar',
  cancelLabel = 'Cancelar',
  danger = false,
  onConfirm,
  onCancel,
}: ConfirmDialogProps) {
  useEffect(() => {
    if (!open) return;
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Escape') onCancel();
    };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, [open, onCancel]);

  if (!open) return null;

  return (
    <div
      className="fixed inset-0 z-50 flex items-center justify-center bg-black/70 p-4"
      role="dialog"
      aria-modal="true"
      aria-labelledby="confirm-dialog-title"
    >
      <div className="w-full max-w-md rounded-lg border border-line-strong bg-surface-elevated p-6">
        <h2 id="confirm-dialog-title" className="text-base font-semibold text-ink">
          {title}
        </h2>
        <p className="mt-2 text-sm text-ink-secondary leading-relaxed">{description}</p>
        <div className="mt-6 flex items-center justify-end gap-3">
          <button
            type="button"
            onClick={onCancel}
            className="px-4 py-2 text-sm font-medium rounded-md border border-line-strong text-ink-secondary hover:text-ink hover:bg-surface-hover whitespace-nowrap shrink-0 cursor-pointer"
          >
            {cancelLabel}
          </button>
          <button
            type="button"
            onClick={onConfirm}
            className={`px-4 py-2 text-sm font-medium rounded-md text-white whitespace-nowrap shrink-0 cursor-pointer ${
              danger ? 'bg-red-600 hover:bg-red-700' : 'bg-accent hover:bg-accent-hover'
            }`}
          >
            {confirmLabel}
          </button>
        </div>
      </div>
    </div>
  );
}

/* Zero-pill semantic text helpers (color always paired with explicit text label) */

export function MeetingStatusText({ status }: { status: MeetingStatus }) {
  const color = {
    draft: 'text-ink-muted',
    scheduled: 'text-accent-text',
    in_progress: 'text-ok',
    paused: 'text-warn',
    completed: 'text-ink-secondary',
    cancelled: 'text-danger',
  }[status];
  return <span className={`text-xs font-medium ${color}`}>{MEETING_STATUS_LABELS[status]}</span>;
}

export function ActionStatusText({ status }: { status: ActionItemStatus }) {
  const color = {
    pending: 'text-ink-secondary',
    in_progress: 'text-accent-text',
    completed: 'text-ok',
    blocked: 'text-danger',
  }[status];
  return <span className={`text-xs font-medium ${color}`}>{ACTION_STATUS_LABELS[status]}</span>;
}

export function ActionPriorityText({ priority }: { priority: ActionItemPriority }) {
  const color = {
    low: 'text-ink-muted',
    medium: 'text-warn',
    high: 'text-danger',
  }[priority];
  return <span className={`text-xs font-medium ${color}`}>{ACTION_PRIORITY_LABELS[priority]}</span>;
}

export function CalendarStatusText({ status }: { status: CalendarEventStatus }) {
  const color = {
    scheduled: 'text-accent-text',
    completed: 'text-ok',
    cancelled: 'text-danger',
  }[status];
  return <span className={`text-xs font-medium ${color}`}>{CALENDAR_STATUS_LABELS[status]}</span>;
}

export function TranscriptionStatusText({
  status,
  label,
}: {
  status: 'not_configured' | 'ready' | 'connecting' | 'unavailable' | 'quota_exceeded';
  label: string;
}) {
  const color = {
    not_configured: 'text-ink-muted',
    ready: 'text-ok',
    connecting: 'text-accent-text',
    unavailable: 'text-warn',
    quota_exceeded: 'text-danger',
  }[status];
  return <span className={`text-xs font-medium whitespace-nowrap ${color}`}>{label}</span>;
}
