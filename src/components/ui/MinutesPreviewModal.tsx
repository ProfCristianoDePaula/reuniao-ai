import React, { useEffect, useMemo, useState } from 'react';
import { createPortal } from 'react-dom';
import {
  AlertTriangle,
  CheckCircle2,
  Copy,
  Download,
  FileCode2,
  FileText,
  Loader2,
  Printer,
  X,
} from 'lucide-react';
import {
  ACTION_PRIORITY_LABELS,
  ACTION_STATUS_LABELS,
  formatDatePtBr,
  formatDateTimePtBr,
  formatDuration,
  MEETING_STATUS_LABELS,
  MODALITY_LABELS,
} from '../../models/entities';
import {
  buildMinutesMarkdown,
  MinutesExportBundle,
  normalizeMinutesExportBundle,
} from '../../services/minutesExportService';

interface MinutesDocumentSheetProps {
  bundle: MinutesExportBundle;
}

/**
 * Folha estruturada em estilo documento (fundo branco, tipografia limpa A4)
 * usada tanto na prévia interativa quanto na impressão / salvamento em PDF.
 */
export function MinutesDocumentSheet({ bundle }: MinutesDocumentSheetProps) {
  const data = useMemo(() => normalizeMinutesExportBundle(bundle), [bundle]);
  const { meeting, participants, minutes, actionItems, approved, exportedAtIso, originLabel } =
    data;

  return (
    <article className="bg-white text-[#111827] rounded-md shadow-sm print:shadow-none print:rounded-none p-7 sm:p-10 print:p-0 text-[13px] leading-relaxed">
      {/* Status Banner */}
      <div
        className={`rounded border px-4 py-3 mb-6 print-avoid-break ${
          approved
            ? 'bg-[#ecfdf5] border-[#10b981] text-[#065f46]'
            : 'bg-[#fffbeb] border-[#d97706] text-[#92400e]'
        }`}
      >
        <div className="flex items-center gap-2 font-semibold text-xs tracking-wide uppercase">
          {approved ? (
            <CheckCircle2 className="w-4 h-4 shrink-0" aria-hidden="true" />
          ) : (
            <AlertTriangle className="w-4 h-4 shrink-0" aria-hidden="true" />
          )}
          <span>{approved ? 'ATA APROVADA' : 'MINUTA — NÃO APROVADA'}</span>
        </div>
        <p className="text-[11.5px] mt-1 opacity-90">
          {approved
            ? `Aprovada${
                minutes.approvedBy
                  ? ` por ${minutes.approvedBy}${
                      minutes.approvedRole ? ` (${minutes.approvedRole})` : ''
                    }`
                  : ''
              }${minutes.approvedAt ? ` em ${formatDateTimePtBr(minutes.approvedAt)}` : ''}.`
            : 'Documento preliminar sujeito a revisão e aprovação formal. Não representa ata oficialmente aprovada.'}
        </p>
      </div>

      {/* Document Title Header */}
      <header className="pb-4 border-b-2 border-[#4f46e5] mb-6 print-avoid-break">
        <div className="flex items-center justify-between gap-4 text-[11px] font-medium text-[#4f46e5] uppercase tracking-wider">
          <span>{approved ? 'Ata de Reunião' : 'Minuta de Ata de Reunião'}</span>
          <span className="font-mono text-[#6b7280] normal-case">Meeting AI</span>
        </div>
        <h1 className="text-xl sm:text-2xl font-bold text-[#111827] mt-1.5 leading-snug">
          {meeting.title}
        </h1>
        <p className="text-xs text-[#4b5563] mt-1 font-mono tabular-nums">
          {formatDateTimePtBr(meeting.scheduledAt)} · {MODALITY_LABELS[meeting.modality]} · Duração:{' '}
          {formatDuration(meeting.durationSeconds)}
        </p>
      </header>

      {/* 1. Metadados */}
      <section className="mb-6 print-avoid-break">
        <h2 className="text-xs font-bold uppercase tracking-wider text-[#111827] border-b border-[#d1d5db] pb-1 mb-2.5">
          1. Metadados da reunião
        </h2>
        <table className="w-full border-collapse text-xs">
          <tbody>
            {[
              ['Status do documento', approved ? 'Aprovada' : 'MINUTA — não aprovada'],
              ['ID da reunião', meeting.id],
              ['Data e hora', formatDateTimePtBr(meeting.scheduledAt)],
              ['Modalidade', MODALITY_LABELS[meeting.modality]],
              ['Status da reunião', MEETING_STATUS_LABELS[meeting.status]],
              ['Duração registrada', formatDuration(meeting.durationSeconds)],
              ...(meeting.locationOrLink
                ? ([['Local / Link / Origem', meeting.locationOrLink]] as Array<[string, string]>)
                : []),
              ['Objetivo', meeting.objective || 'Não informado'],
              ['Origem da ata', originLabel],
              ['Atualizada em', formatDateTimePtBr(minutes.updatedAt)],
              ['Exportada em', formatDateTimePtBr(exportedAtIso)],
            ].map(([label, value]) => (
              <tr key={label} className="border border-[#d1d5db]">
                <th className="w-[32%] text-left font-semibold bg-[#f3f4f6] text-[#374151] px-3 py-1.5 align-top border-r border-[#d1d5db]">
                  {label}
                </th>
                <td className="px-3 py-1.5 text-[#1f2937] break-words">{value}</td>
              </tr>
            ))}
          </tbody>
        </table>
      </section>

      {/* Pauta (quando informada) */}
      {meeting.agenda.trim() && (
        <section className="mb-6 print-avoid-break">
          <h2 className="text-xs font-bold uppercase tracking-wider text-[#111827] border-b border-[#d1d5db] pb-1 mb-2">
            Pauta
          </h2>
          <p className="whitespace-pre-wrap text-[#1f2937] text-xs leading-relaxed">
            {meeting.agenda.trim()}
          </p>
        </section>
      )}

      {/* 2. Participantes */}
      <section className="mb-6 print-avoid-break">
        <h2 className="text-xs font-bold uppercase tracking-wider text-[#111827] border-b border-[#d1d5db] pb-1 mb-2.5">
          2. Participantes ({participants.length})
        </h2>
        {participants.length === 0 ? (
          <p className="text-xs italic text-[#6b7280]">
            Nenhum participante registrado nesta reunião.
          </p>
        ) : (
          <table className="w-full border-collapse text-xs">
            <thead>
              <tr className="bg-[#eef2ff] text-[#1e1b4b]">
                <th className="text-left font-semibold px-3 py-1.5 border border-[#d1d5db]">Nome</th>
                <th className="text-left font-semibold px-3 py-1.5 border border-[#d1d5db]">
                  Cargo / Papel
                </th>
                <th className="text-left font-semibold px-3 py-1.5 border border-[#d1d5db]">
                  Área / Time
                </th>
                <th className="text-left font-semibold px-3 py-1.5 border border-[#d1d5db]">
                  E-mail
                </th>
              </tr>
            </thead>
            <tbody>
              {participants.map((p) => (
                <tr key={p.id}>
                  <td className="px-3 py-1.5 border border-[#d1d5db] font-medium">{p.name}</td>
                  <td className="px-3 py-1.5 border border-[#d1d5db]">{p.role || '—'}</td>
                  <td className="px-3 py-1.5 border border-[#d1d5db]">{p.department || '—'}</td>
                  <td className="px-3 py-1.5 border border-[#d1d5db] break-all">
                    {p.email || '—'}
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        )}
      </section>

      {/* 3. Resumo executivo */}
      <section className="mb-6 print-avoid-break">
        <h2 className="text-xs font-bold uppercase tracking-wider text-[#111827] border-b border-[#d1d5db] pb-1 mb-2">
          3. Resumo executivo
        </h2>
        {minutes.summary.trim() ? (
          <p className="whitespace-pre-wrap text-[#1f2937]">{minutes.summary.trim()}</p>
        ) : (
          <p className="text-xs italic text-[#6b7280]">Nenhum resumo executivo registrado.</p>
        )}
      </section>

      {/* 4. Decisões */}
      <section className="mb-6 print-avoid-break">
        <h2 className="text-xs font-bold uppercase tracking-wider text-[#111827] border-b border-[#d1d5db] pb-1 mb-2">
          4. Decisões tomadas ({minutes.decisions.length})
        </h2>
        {minutes.decisions.length === 0 ? (
          <p className="text-xs italic text-[#6b7280]">Nenhuma decisão formal registrada.</p>
        ) : (
          <ol className="list-decimal pl-5 space-y-1 text-[#1f2937]">
            {minutes.decisions.map((dec, idx) => (
              <li key={idx}>{dec}</li>
            ))}
          </ol>
        )}
      </section>

      {/* 5. Próximos passos */}
      <section className="mb-6 print-avoid-break">
        <h2 className="text-xs font-bold uppercase tracking-wider text-[#111827] border-b border-[#d1d5db] pb-1 mb-2">
          5. Próximos passos ({minutes.nextSteps.length})
        </h2>
        {minutes.nextSteps.length === 0 ? (
          <p className="text-xs italic text-[#6b7280]">
            Nenhum próximo passo registrado na ata.
          </p>
        ) : (
          <ul className="list-disc pl-5 space-y-1 text-[#1f2937]">
            {minutes.nextSteps.map((step, idx) => (
              <li key={idx}>{step}</li>
            ))}
          </ul>
        )}
      </section>

      {/* 6. Plano de ação */}
      <section className="mb-6">
        <h2 className="text-xs font-bold uppercase tracking-wider text-[#111827] border-b border-[#d1d5db] pb-1 mb-2.5">
          6. Plano de ação ({actionItems.length})
        </h2>
        {actionItems.length === 0 ? (
          <p className="text-xs italic text-[#6b7280]">
            Nenhuma tarefa cadastrada no plano de ação desta reunião.
          </p>
        ) : (
          <table className="w-full border-collapse text-xs">
            <thead>
              <tr className="bg-[#eef2ff] text-[#1e1b4b]">
                <th className="text-left font-semibold px-3 py-1.5 border border-[#d1d5db]">
                  Tarefa
                </th>
                <th className="text-left font-semibold px-3 py-1.5 border border-[#d1d5db]">
                  Responsável
                </th>
                <th className="text-left font-semibold px-3 py-1.5 border border-[#d1d5db]">
                  Prazo
                </th>
                <th className="text-left font-semibold px-3 py-1.5 border border-[#d1d5db]">
                  Prioridade
                </th>
                <th className="text-left font-semibold px-3 py-1.5 border border-[#d1d5db]">
                  Status
                </th>
              </tr>
            </thead>
            <tbody>
              {actionItems.map((item) => (
                <tr key={item.id} className="print-avoid-break">
                  <td className="px-3 py-1.5 border border-[#d1d5db] font-medium">{item.title}</td>
                  <td className="px-3 py-1.5 border border-[#d1d5db]">
                    {item.assigneeName || 'Não definido'}
                  </td>
                  <td className="px-3 py-1.5 border border-[#d1d5db] font-mono tabular-nums whitespace-nowrap">
                    {item.dueDate ? formatDatePtBr(item.dueDate) : 'Sem prazo'}
                  </td>
                  <td className="px-3 py-1.5 border border-[#d1d5db] whitespace-nowrap">
                    {ACTION_PRIORITY_LABELS[item.priority]}
                  </td>
                  <td className="px-3 py-1.5 border border-[#d1d5db] whitespace-nowrap">
                    {ACTION_STATUS_LABELS[item.status]}
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        )}
      </section>

      {/* 7. Pendências e pontos em aberto */}
      <section className="mb-6 print-avoid-break">
        <h2 className="text-xs font-bold uppercase tracking-wider text-[#111827] border-b border-[#d1d5db] pb-1 mb-2">
          7. Pendências e pontos em aberto ({minutes.openQuestions.length})
        </h2>
        {minutes.openQuestions.length === 0 ? (
          <p className="text-xs italic text-[#6b7280]">
            Nenhuma pendência ou ponto em aberto registrado.
          </p>
        ) : (
          <ul className="list-disc pl-5 space-y-1 text-[#1f2937]">
            {minutes.openQuestions.map((q, idx) => (
              <li key={idx}>{q}</li>
            ))}
          </ul>
        )}
      </section>

      {/* 8. Campos de aprovação */}
      <section className="mb-6 print-avoid-break">
        <h2 className="text-xs font-bold uppercase tracking-wider text-[#111827] border-b border-[#d1d5db] pb-1 mb-2.5">
          8. Campos de aprovação
        </h2>
        <table className="w-full border-collapse text-xs">
          <tbody>
            <tr className="border border-[#d1d5db]">
              <th className="w-[34%] text-left font-semibold bg-[#f3f4f6] text-[#374151] px-3 py-1.5 border-r border-[#d1d5db]">
                Situação do documento
              </th>
              <td
                className={`px-3 py-1.5 font-semibold ${
                  approved ? 'text-[#065f46]' : 'text-[#92400e]'
                }`}
              >
                {approved ? 'Aprovada' : 'MINUTA — não aprovada'}
              </td>
            </tr>
            <tr className="border border-[#d1d5db]">
              <th className="text-left font-semibold bg-[#f3f4f6] text-[#374151] px-3 py-1.5 border-r border-[#d1d5db]">
                Responsável pela aprovação
              </th>
              <td className="px-3 py-1.5">{minutes.approvedBy || 'Pendente de definição'}</td>
            </tr>
            <tr className="border border-[#d1d5db]">
              <th className="text-left font-semibold bg-[#f3f4f6] text-[#374151] px-3 py-1.5 border-r border-[#d1d5db]">
                Cargo / Função
              </th>
              <td className="px-3 py-1.5">{minutes.approvedRole || '—'}</td>
            </tr>
            <tr className="border border-[#d1d5db]">
              <th className="text-left font-semibold bg-[#f3f4f6] text-[#374151] px-3 py-1.5 border-r border-[#d1d5db]">
                Data da aprovação
              </th>
              <td className="px-3 py-1.5 font-mono tabular-nums">
                {approved && minutes.approvedAt
                  ? formatDateTimePtBr(minutes.approvedAt)
                  : 'Pendente'}
              </td>
            </tr>
            {minutes.approvalNotes?.trim() && (
              <tr className="border border-[#d1d5db]">
                <th className="text-left font-semibold bg-[#f3f4f6] text-[#374151] px-3 py-1.5 border-r border-[#d1d5db]">
                  Observações
                </th>
                <td className="px-3 py-1.5 whitespace-pre-wrap">
                  {minutes.approvalNotes.trim()}
                </td>
              </tr>
            )}
          </tbody>
        </table>

        {!approved && (
          <div className="grid grid-cols-1 sm:grid-cols-3 gap-6 mt-8 pt-4 text-[11px] text-[#4b5563]">
            <div className="sm:col-span-2 border-t border-[#6b7280] pt-1.5">
              Assinatura / Visto de aprovação
              {minutes.approvedBy ? ` — ${minutes.approvedBy}` : ''}
            </div>
            <div className="border-t border-[#6b7280] pt-1.5">Data: ____ / ____ / ________</div>
          </div>
        )}
      </section>

      <footer className="pt-3 border-t border-[#e5e7eb] flex flex-wrap items-center justify-between gap-2 text-[10.5px] text-[#6b7280]">
        <span>
          Meeting AI · Escopo restrito à reunião “{meeting.title}”
        </span>
        <span className="font-mono tabular-nums">
          {approved ? 'Aprovada' : 'MINUTA — não aprovada'} · {formatDateTimePtBr(exportedAtIso)}
        </span>
      </footer>
    </article>
  );
}

interface MinutesPrintPortalProps {
  bundle: MinutesExportBundle | null;
}

/**
 * Portal fora de #root visível exclusivamente durante window.print() com body.printing-minutes.
 */
export function MinutesPrintPortal({ bundle }: MinutesPrintPortalProps) {
  if (!bundle || typeof document === 'undefined') return null;
  return createPortal(
    <div className="minutes-print-portal" aria-hidden="true">
      <MinutesDocumentSheet bundle={bundle} />
    </div>,
    document.body,
  );
}

interface MinutesPreviewModalProps {
  open: boolean;
  bundle: MinutesExportBundle | null;
  hasUnsavedChanges?: boolean;
  exportingDocx: boolean;
  onClose: () => void;
  onExportMarkdown: () => void;
  onExportDocx: () => void;
  onPrintPdf: () => void;
}

export function MinutesPreviewModal({
  open,
  bundle,
  hasUnsavedChanges = false,
  exportingDocx,
  onClose,
  onExportMarkdown,
  onExportDocx,
  onPrintPdf,
}: MinutesPreviewModalProps) {
  const [mode, setMode] = useState<'document' | 'markdown'>('document');
  const [copied, setCopied] = useState(false);

  const markdownText = useMemo(
    () => (bundle ? buildMinutesMarkdown(bundle) : ''),
    [bundle],
  );

  useEffect(() => {
    if (!open) return;
    const onKey = (ev: KeyboardEvent) => {
      if (ev.key === 'Escape') onClose();
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [open, onClose]);

  if (!open || !bundle) return null;

  const handleCopyMarkdown = async () => {
    try {
      await navigator.clipboard.writeText(markdownText);
      setCopied(true);
      window.setTimeout(() => setCopied(false), 1800);
    } catch {
      // Clipboard blocked in sandboxed iframe — user can still download .md
    }
  };

  return (
    <div
      className="fixed inset-0 z-50 bg-black/75 flex items-center justify-center p-3 sm:p-6"
      role="dialog"
      aria-modal="true"
      aria-label="Prévia de exportação da ata"
    >
      <div className="bg-surface border border-line-strong rounded-lg w-full max-w-5xl max-h-[92vh] flex flex-col overflow-hidden shadow-2xl">
        {/* Top bar */}
        <div className="px-4 sm:px-5 py-3.5 border-b border-line flex flex-col lg:flex-row lg:items-center justify-between gap-3">
          <div className="min-w-0">
            <h2 className="text-sm font-semibold text-ink truncate">
              Prévia da ata — {bundle.meeting.title}
            </h2>
            <p className="text-xs text-ink-muted mt-0.5">
              Exportação restrita exclusivamente à reunião selecionada.
              {hasUnsavedChanges ? ' Exibindo alterações atuais do formulário.' : ''}
            </p>
          </div>

          <div className="flex flex-wrap items-center gap-2 shrink-0">
            <div
              role="group"
              aria-label="Formato da prévia"
              className="inline-flex rounded-md border border-line-strong bg-canvas p-0.5 text-xs"
            >
              <button
                type="button"
                onClick={() => setMode('document')}
                className={`px-2.5 py-1 rounded inline-flex items-center gap-1.5 font-medium whitespace-nowrap cursor-pointer ${
                  mode === 'document'
                    ? 'bg-accent text-white'
                    : 'text-ink-secondary hover:text-ink'
                }`}
              >
                <FileText className="w-3.5 h-3.5" aria-hidden="true" />
                Documento
              </button>
              <button
                type="button"
                onClick={() => setMode('markdown')}
                className={`px-2.5 py-1 rounded inline-flex items-center gap-1.5 font-medium whitespace-nowrap cursor-pointer ${
                  mode === 'markdown'
                    ? 'bg-accent text-white'
                    : 'text-ink-secondary hover:text-ink'
                }`}
              >
                <FileCode2 className="w-3.5 h-3.5" aria-hidden="true" />
                Markdown
              </button>
            </div>

            <button
              type="button"
              onClick={onExportMarkdown}
              className="px-3 py-1.5 rounded-md border border-line-strong bg-canvas hover:bg-surface-hover text-xs font-medium text-ink inline-flex items-center gap-1.5 whitespace-nowrap cursor-pointer"
            >
              <Download className="w-3.5 h-3.5" aria-hidden="true" />
              .md
            </button>

            <button
              type="button"
              onClick={onPrintPdf}
              className="px-3 py-1.5 rounded-md border border-line-strong bg-canvas hover:bg-surface-hover text-xs font-medium text-ink inline-flex items-center gap-1.5 whitespace-nowrap cursor-pointer"
            >
              <Printer className="w-3.5 h-3.5" aria-hidden="true" />
              Imprimir / PDF
            </button>

            <button
              type="button"
              disabled={exportingDocx}
              onClick={onExportDocx}
              className="px-3 py-1.5 rounded-md bg-accent hover:bg-accent-hover disabled:opacity-50 text-xs font-medium text-white inline-flex items-center gap-1.5 whitespace-nowrap cursor-pointer disabled:cursor-not-allowed"
            >
              {exportingDocx ? (
                <Loader2 className="w-3.5 h-3.5 animate-spin" aria-hidden="true" />
              ) : (
                <Download className="w-3.5 h-3.5" aria-hidden="true" />
              )}
              .docx
            </button>

            <button
              type="button"
              onClick={onClose}
              aria-label="Fechar prévia"
              className="p-1.5 rounded-md text-ink-muted hover:text-ink hover:bg-surface-hover cursor-pointer"
            >
              <X className="w-4 h-4" />
            </button>
          </div>
        </div>

        {/* Content */}
        <div className="flex-1 overflow-y-auto bg-canvas p-4 sm:p-6">
          {mode === 'document' ? (
            <div className="max-w-[820px] mx-auto">
              <MinutesDocumentSheet bundle={bundle} />
            </div>
          ) : (
            <div className="max-w-4xl mx-auto space-y-2">
              <div className="flex items-center justify-between text-xs text-ink-muted">
                <span>Prévia exata do arquivo Markdown (.md)</span>
                <button
                  type="button"
                  onClick={() => void handleCopyMarkdown()}
                  className="inline-flex items-center gap-1 text-accent-text hover:underline cursor-pointer"
                >
                  <Copy className="w-3.5 h-3.5" aria-hidden="true" />
                  {copied ? 'Copiado' : 'Copiar texto'}
                </button>
              </div>
              <pre className="rounded-lg border border-line bg-surface p-4 sm:p-5 text-xs font-mono text-ink-secondary whitespace-pre-wrap break-words leading-relaxed overflow-x-auto">
                {markdownText}
              </pre>
            </div>
          )}
        </div>

        {/* Footer tip for PDF */}
        <div className="px-4 sm:px-5 py-2.5 border-t border-line bg-surface text-[11.5px] text-ink-muted flex flex-wrap items-center justify-between gap-2">
          <span>
            Para salvar em PDF, clique em <strong>Imprimir / PDF</strong> e escolha{' '}
            <em>Salvar como PDF</em> no diálogo do navegador.
          </span>
          <span className="font-mono">DOCX gerado em formato OOXML real</span>
        </div>
      </div>
    </div>
  );
}
