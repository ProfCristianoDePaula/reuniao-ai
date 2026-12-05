import React, { useEffect, useState } from 'react';
import { ShieldAlert, X } from 'lucide-react';
import { TranscriptionProviderDescriptor } from '../../models/transcription';
import { AudioSourceMode } from '../../services/transcription/audioCapture';

export type ConsentSourceMode = AudioSourceMode | 'file_upload';

interface ConsentModalProps {
  open: boolean;
  provider: TranscriptionProviderDescriptor;
  sourceMode: ConsentSourceMode;
  autoDetectLanguage: boolean;
  fileSummary?: string;
  onCancel: () => void;
  onConfirm: () => void;
}

const SOURCE_LABELS: Record<ConsentSourceMode, string> = {
  mic: 'Microfone (getUserMedia)',
  tab: 'Aba compartilhada — somente áudio, sem envio de imagens da tela (getDisplayMedia)',
  both: 'Microfone + Aba compartilhada (mixagem Web Audio com redução de eco; sem imagens da tela)',
  file_upload: 'Arquivo de gravação importado (envio único em memória via servidor seguro)',
};

export function ConsentModal({
  open,
  provider,
  sourceMode,
  autoDetectLanguage,
  fileSummary,
  onCancel,
  onConfirm,
}: ConsentModalProps) {
  const isFileUpload = sourceMode === 'file_upload';
  const [authorized, setAuthorized] = useState(false);

  useEffect(() => {
    if (!open) {
      setAuthorized(false);
      return;
    }
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Escape') onCancel();
    };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, [open, onCancel]);

  if (!open) return null;

  return (
    <div
      className="fixed inset-0 z-50 flex items-center justify-center bg-black/75 p-4"
      role="dialog"
      aria-modal="true"
      aria-labelledby="consent-modal-title"
    >
      <div className="w-full max-w-lg rounded-lg border border-line-strong bg-surface-elevated p-6 space-y-5">
        <div className="flex items-start justify-between gap-3">
          <div className="flex items-start gap-3">
            <ShieldAlert className="w-5 h-5 text-accent-text mt-0.5 shrink-0" aria-hidden="true" />
            <div>
              <h2 id="consent-modal-title" className="text-base font-semibold text-ink">
                Autorização e envio de áudio para transcrição
              </h2>
              <p className="mt-1 text-xs text-ink-secondary">
                A captura nunca é iniciada automaticamente. Revise o destinatário do áudio antes de
                prosseguir.
              </p>
            </div>
          </div>
          <button
            type="button"
            onClick={onCancel}
            aria-label="Fechar diálogo de autorização"
            className="p-1 text-ink-muted hover:text-ink cursor-pointer"
          >
            <X className="w-4 h-4" />
          </button>
        </div>

        <dl className="border border-line rounded-md bg-canvas divide-y divide-line text-xs">
          <div className="px-4 py-2.5 flex flex-col sm:flex-row sm:justify-between gap-1">
            <dt className="text-ink-muted">Fornecedor que receberá o áudio</dt>
            <dd className="font-medium text-ink">
              {provider.vendor} — {provider.name}
            </dd>
          </div>
          <div className="px-4 py-2.5 flex flex-col sm:flex-row sm:justify-between gap-1">
            <dt className="text-ink-muted">Modelo</dt>
            <dd className="font-mono text-accent-text">
              {isFileUpload && provider.id === 'gemini_live'
                ? 'gemini-3.5-transcribe'
                : provider.model}
            </dd>
          </div>
          <div className="px-4 py-2.5 flex flex-col sm:flex-row sm:justify-between gap-1">
            <dt className="text-ink-muted">Idioma</dt>
            <dd className="text-ink">
              {provider.supportsAutoDetect && autoDetectLanguage
                ? 'Detecção automática (base pt-BR)'
                : 'pt-BR'}
            </dd>
          </div>
          <div className="px-4 py-2.5 space-y-0.5">
            <dt className="text-ink-muted">Fonte de áudio selecionada</dt>
            <dd className="text-ink">
              {SOURCE_LABELS[sourceMode]}
              {fileSummary ? ` — ${fileSummary}` : ''}
            </dd>
          </div>
          <div className="px-4 py-2.5 space-y-0.5">
            <dt className="text-ink-muted">Política de retenção</dt>
            <dd className="text-ink-secondary">
              {isFileUpload
                ? 'O arquivo é enviado ao servidor e mantido apenas em memória durante a transcrição. Nenhum áudio bruto é salvo no navegador ou em disco.'
                : 'O áudio PCM 16 kHz é transmitido apenas em memória via servidor seguro. Nenhum áudio bruto é gravado por padrão no navegador ou no servidor.'}
            </dd>
          </div>
        </dl>

        <label className="flex items-start gap-3 text-sm text-ink-secondary cursor-pointer select-none">
          <input
            type="checkbox"
            checked={authorized}
            onChange={(e) => setAuthorized(e.target.checked)}
            className="mt-1 h-4 w-4 rounded-xs accent-accent shrink-0"
          />
          <span className="leading-relaxed">
            Confirmo que <strong className="text-ink">todos os participantes</strong> foram
            informados de que o áudio será enviado ao fornecedor{' '}
            <strong className="text-ink">{provider.vendor}</strong> para transcrição e{' '}
            <strong className="text-ink">autorizaram</strong>{' '}
            {isFileUpload ? 'este envio.' : 'esta captura.'}
          </span>
        </label>

        <div className="flex items-center justify-end gap-3 pt-1">
          <button
            type="button"
            onClick={onCancel}
            className="px-4 py-2 rounded-md border border-line-strong text-sm font-medium text-ink-secondary hover:text-ink hover:bg-surface-hover cursor-pointer"
          >
            Cancelar
          </button>
          <button
            type="button"
            disabled={!authorized}
            onClick={() => {
              if (!authorized) return;
              onConfirm();
            }}
            className="px-4 py-2 rounded-md bg-accent hover:bg-accent-hover disabled:bg-surface disabled:text-ink-muted text-white text-sm font-medium cursor-pointer disabled:cursor-not-allowed"
          >
            {isFileUpload ? 'Confirmar e transcrever' : 'Confirmar e iniciar captura'}
          </button>
        </div>
      </div>
    </div>
  );
}
