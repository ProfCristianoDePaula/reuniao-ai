import React, { useEffect, useState } from 'react';
import { AlertTriangle, Trash2, X } from 'lucide-react';

export type DerivedDeletePreset = 'transcripts' | 'minutes' | 'all_derived';

interface DeleteDerivedDataModalProps {
  open: boolean;
  preset: DerivedDeletePreset;
  meetingTitle: string;
  transcriptCount: number;
  hasMinutes: boolean;
  minutesApproved: boolean;
  actionCount: number;
  onCancel: () => void;
  onConfirm: (options: {
    deleteTranscripts: boolean;
    deleteMinutes: boolean;
    actionItemsPolicy: 'keep' | 'delete';
  }) => Promise<void>;
}

/**
 * Diálogo de exclusão confirmada para transcrições, ata e dados derivados
 * de uma única reunião, com regra explícita para tarefas já cadastradas.
 */
export function DeleteDerivedDataModal({
  open,
  preset,
  meetingTitle,
  transcriptCount,
  hasMinutes,
  minutesApproved,
  actionCount,
  onCancel,
  onConfirm,
}: DeleteDerivedDataModalProps) {
  const [deleteTranscripts, setDeleteTranscripts] = useState(false);
  const [deleteMinutes, setDeleteMinutes] = useState(false);
  const [actionItemsPolicy, setActionItemsPolicy] = useState<'keep' | 'delete'>('keep');
  const [submitting, setSubmitting] = useState(false);

  useEffect(() => {
    if (!open) return;
    setDeleteTranscripts(preset === 'transcripts' || preset === 'all_derived');
    setDeleteMinutes(preset === 'minutes' || preset === 'all_derived');
    // Padrão seguro: preservar tarefas já cadastradas no Plano de Ação
    setActionItemsPolicy('keep');
    setSubmitting(false);
  }, [open, preset]);

  useEffect(() => {
    if (!open) return;
    const onKey = (ev: KeyboardEvent) => {
      if (ev.key === 'Escape' && !submitting) onCancel();
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [open, submitting, onCancel]);

  if (!open) return null;

  const canConfirm =
    !submitting &&
    ((deleteTranscripts && transcriptCount > 0) ||
      (deleteMinutes && hasMinutes) ||
      (actionItemsPolicy === 'delete' && actionCount > 0));

  const titleByPreset: Record<DerivedDeletePreset, string> = {
    transcripts: 'Excluir transcrições desta reunião?',
    minutes: 'Excluir ata desta reunião?',
    all_derived: 'Excluir dados derivados desta reunião?',
  };

  const handleConfirm = async () => {
    if (!canConfirm) return;
    setSubmitting(true);
    try {
      await onConfirm({
        deleteTranscripts: deleteTranscripts && transcriptCount > 0,
        deleteMinutes: deleteMinutes && hasMinutes,
        actionItemsPolicy: actionCount > 0 ? actionItemsPolicy : 'keep',
      });
    } finally {
      setSubmitting(false);
    }
  };

  return (
    <div
      className="fixed inset-0 z-50 bg-black/70 flex items-center justify-center p-4"
      role="dialog"
      aria-modal="true"
      aria-labelledby="delete-derived-title"
    >
      <div className="bg-surface border border-line-strong rounded-lg w-full max-w-lg shadow-2xl overflow-hidden">
        <div className="px-5 py-4 border-b border-line flex items-start justify-between gap-3">
          <div className="flex items-start gap-2.5 min-w-0">
            <AlertTriangle className="w-5 h-5 text-danger shrink-0 mt-0.5" aria-hidden="true" />
            <div>
              <h2 id="delete-derived-title" className="text-base font-semibold text-ink">
                {titleByPreset[preset]}
              </h2>
              <p className="text-xs text-ink-muted mt-0.5 truncate">
                Reunião: <span className="text-ink-secondary">{meetingTitle}</span>
              </p>
            </div>
          </div>
          <button
            type="button"
            disabled={submitting}
            onClick={onCancel}
            aria-label="Cancelar"
            className="p-1 text-ink-muted hover:text-ink cursor-pointer"
          >
            <X className="w-4 h-4" />
          </button>
        </div>

        <div className="p-5 space-y-4 text-sm">
          <p className="text-xs text-ink-secondary leading-relaxed">
            A exclusão é permanente e afeta <strong>somente esta reunião</strong>. Os metadados da
            reunião, participantes e eventos na Agenda permanecem preservados. Registros excluídos
            também deixam imediatamente de aparecer nas buscas e no Chat com IA.
          </p>

          {/* Items to remove */}
          <div className="space-y-2 border border-line rounded-md bg-canvas p-3.5">
            <p className="text-xs font-medium text-ink">Itens a excluir</p>

            <label
              className={`flex items-start gap-2.5 text-xs ${
                transcriptCount === 0 ? 'opacity-45 cursor-not-allowed' : 'cursor-pointer'
              }`}
            >
              <input
                type="checkbox"
                checked={deleteTranscripts && transcriptCount > 0}
                disabled={transcriptCount === 0 || submitting}
                onChange={(e) => setDeleteTranscripts(e.target.checked)}
                className="mt-0.5 accent-danger"
              />
              <span>
                <span className="font-medium text-ink">
                  Transcrições ({transcriptCount} trecho{transcriptCount === 1 ? '' : 's'})
                </span>
                <span className="block text-ink-muted mt-0.5">
                  Remove todos os segmentos salvos e registros de lacunas de captura desta reunião.
                </span>
              </span>
            </label>

            <label
              className={`flex items-start gap-2.5 text-xs pt-2 border-t border-line ${
                !hasMinutes ? 'opacity-45 cursor-not-allowed' : 'cursor-pointer'
              }`}
            >
              <input
                type="checkbox"
                checked={deleteMinutes && hasMinutes}
                disabled={!hasMinutes || submitting}
                onChange={(e) => setDeleteMinutes(e.target.checked)}
                className="mt-0.5 accent-danger"
              />
              <span>
                <span className="font-medium text-ink">
                  Ata da reunião (
                  {hasMinutes
                    ? minutesApproved
                      ? 'aprovada'
                      : 'MINUTA — não aprovada'
                    : 'nenhuma salva'}
                  )
                </span>
                <span className="block text-ink-muted mt-0.5">
                  Remove resumo executivo, decisões, próximos passos, pendências e registro de
                  aprovação.
                </span>
              </span>
            </label>
          </div>

          {/* Explicit rule for existing ActionItems */}
          <div className="space-y-2 border border-line rounded-md bg-canvas p-3.5">
            <p className="text-xs font-medium text-ink">
              Regra para tarefas já cadastradas ({actionCount})
            </p>

            {actionCount === 0 ? (
              <p className="text-xs text-ink-muted">
                Não há tarefas vinculadas a esta reunião no Plano de Ação.
              </p>
            ) : (
              <div className="space-y-2">
                <label className="flex items-start gap-2.5 text-xs cursor-pointer">
                  <input
                    type="radio"
                    name="actionItemsPolicy"
                    value="keep"
                    checked={actionItemsPolicy === 'keep'}
                    disabled={submitting}
                    onChange={() => setActionItemsPolicy('keep')}
                    className="mt-0.5 accent-accent"
                  />
                  <span>
                    <span className="font-medium text-ink">
                      Manter tarefas cadastradas (padrão recomendado)
                    </span>
                    <span className="block text-ink-muted mt-0.5">
                      As {actionCount} tarefa{actionCount === 1 ? '' : 's'} já registradas no Plano
                      de Ação permanecem ativas e vinculadas a esta reunião.
                    </span>
                  </span>
                </label>

                <label className="flex items-start gap-2.5 text-xs cursor-pointer pt-2 border-t border-line">
                  <input
                    type="radio"
                    name="actionItemsPolicy"
                    value="delete"
                    checked={actionItemsPolicy === 'delete'}
                    disabled={submitting}
                    onChange={() => setActionItemsPolicy('delete')}
                    className="mt-0.5 accent-danger"
                  />
                  <span>
                    <span className="font-medium text-danger">
                      Excluir também as {actionCount} tarefa{actionCount === 1 ? '' : 's'} vinculada
                      {actionCount === 1 ? '' : 's'}
                    </span>
                    <span className="block text-ink-muted mt-0.5">
                      Remove permanentemente todos os itens do Plano de Ação desta reunião.
                    </span>
                  </span>
                </label>
              </div>
            )}
          </div>
        </div>

        <div className="px-5 py-3.5 border-t border-line bg-canvas flex items-center justify-end gap-2.5">
          <button
            type="button"
            disabled={submitting}
            onClick={onCancel}
            className="px-3.5 py-2 rounded-md border border-line-strong text-xs font-medium text-ink-secondary hover:text-ink cursor-pointer"
          >
            Cancelar
          </button>
          <button
            type="button"
            disabled={!canConfirm}
            onClick={() => void handleConfirm()}
            className="px-4 py-2 rounded-md bg-danger hover:bg-danger/90 disabled:opacity-45 text-white text-xs font-medium inline-flex items-center gap-1.5 cursor-pointer disabled:cursor-not-allowed"
          >
            <Trash2 className="w-3.5 h-3.5" aria-hidden="true" />
            {submitting ? 'Excluindo...' : 'Confirmar exclusão'}
          </button>
        </div>
      </div>
    </div>
  );
}
