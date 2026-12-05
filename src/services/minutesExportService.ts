import {
  AlignmentType,
  BorderStyle,
  Document,
  Footer,
  Header,
  Packer,
  PageNumber,
  Paragraph,
  ShadingType,
  Table,
  TableCell,
  TableRow,
  TextRun,
  VerticalAlign,
  WidthType,
} from 'docx';
import {
  ACTION_PRIORITY_LABELS,
  ACTION_STATUS_LABELS,
  ActionItem,
  formatDatePtBr,
  formatDateTimePtBr,
  formatDuration,
  isMinutesApproved,
  Meeting,
  MEETING_STATUS_LABELS,
  MeetingMinutes,
  MODALITY_LABELS,
  Participant,
} from '../models/entities';

export interface MinutesExportBundle {
  meeting: Meeting;
  participants: Participant[];
  minutes: MeetingMinutes;
  actionItems: ActionItem[];
  exportedAt?: string;
}

export interface NormalizedMinutesExport {
  meeting: Meeting;
  participants: Participant[];
  minutes: MeetingMinutes;
  actionItems: ActionItem[];
  approved: boolean;
  statusBanner: string;
  exportedAtIso: string;
  originLabel: string;
}

/**
 * Garante defensivamente que apenas os registros vinculados à reunião selecionada
 * sejam incluídos em qualquer exportação (Markdown, PDF/impressão ou DOCX).
 */
export function normalizeMinutesExportBundle(
  bundle: MinutesExportBundle,
): NormalizedMinutesExport {
  const meetingId = bundle.meeting.id;
  if (bundle.minutes.meetingId !== meetingId) {
    throw new Error('A ata informada não pertence à reunião selecionada.');
  }

  const participants = bundle.participants.filter((p) => p.meetingId === meetingId);
  const actionItems = bundle.actionItems.filter((a) => a.meetingId === meetingId);
  const approved = isMinutesApproved(bundle.minutes);
  const statusBanner = approved
    ? 'ATA APROVADA'
    : 'MINUTA — NÃO APROVADA';
  const exportedAtIso = bundle.exportedAt ?? new Date().toISOString();
  const originLabel =
    bundle.minutes.authoredBy === 'server_ai'
      ? `Assistida por IA (${bundle.minutes.modelUsed || 'Gemini'})`
      : 'Redação manual';

  return {
    meeting: bundle.meeting,
    participants,
    minutes: bundle.minutes,
    actionItems,
    approved,
    statusBanner,
    exportedAtIso,
    originLabel,
  };
}

export function buildMinutesFileBaseName(meeting: Meeting, approved: boolean): string {
  const slug = meeting.title
    .toLowerCase()
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '')
    .replace(/[^a-z0-9]+/g, '-')
    .replace(/^-+|-+$/g, '')
    .slice(0, 48);

  const datePart = /^\d{4}-\d{2}-\d{2}/.test(meeting.scheduledAt)
    ? meeting.scheduledAt.slice(0, 10)
    : new Date().toISOString().slice(0, 10);

  const prefix = approved ? 'ata-aprovada' : 'ata-minuta';
  return `${prefix}-${slug || 'reuniao'}-${datePart}`;
}

function escapeMdCell(raw: string): string {
  return raw.replace(/\|/g, '\\|').replace(/\r?\n/g, ' ').trim() || '—';
}

/**
 * Gera documento Markdown (.md) estruturado exclusivamente para a reunião selecionada.
 */
export function buildMinutesMarkdown(bundle: MinutesExportBundle): string {
  const data = normalizeMinutesExportBundle(bundle);
  const { meeting, participants, minutes, actionItems, approved, exportedAtIso, originLabel } =
    data;

  const lines: string[] = [];

  if (!approved) {
    lines.push('> **⚠️ MINUTA — NÃO APROVADA**');
    lines.push(
      '> Este documento é uma minuta preliminar sujeita a revisão e aprovação formal dos participantes responsáveis.',
    );
    lines.push('');
  } else {
    lines.push('> **ATA APROVADA**');
    if (minutes.approvedBy || minutes.approvedAt) {
      const who = minutes.approvedBy
        ? `${minutes.approvedBy}${minutes.approvedRole ? ` (${minutes.approvedRole})` : ''}`
        : 'Aprovador não informado';
      const when = minutes.approvedAt ? formatDateTimePtBr(minutes.approvedAt) : 'data não informada';
      lines.push(`> Aprovada por ${who} em ${when}.`);
    }
    lines.push('');
  }

  lines.push(`# ${approved ? 'Ata de Reunião' : 'Minuta de Ata de Reunião'} — ${meeting.title}`);
  lines.push('');

  lines.push('## Metadados');
  lines.push('');
  lines.push('| Campo | Informação |');
  lines.push('| :--- | :--- |');
  lines.push(`| **Status do documento** | ${approved ? 'Aprovada' : 'MINUTA — não aprovada'} |`);
  lines.push(`| **Reunião** | ${escapeMdCell(meeting.title)} |`);
  lines.push(`| **ID da reunião** | \`${escapeMdCell(meeting.id)}\` |`);
  lines.push(`| **Data e hora** | ${formatDateTimePtBr(meeting.scheduledAt)} |`);
  lines.push(`| **Modalidade** | ${MODALITY_LABELS[meeting.modality]} |`);
  lines.push(`| **Status da reunião** | ${MEETING_STATUS_LABELS[meeting.status]} |`);
  lines.push(`| **Duração registrada** | ${formatDuration(meeting.durationSeconds)} |`);
  if (meeting.locationOrLink) {
    lines.push(`| **Local / Link / Origem** | ${escapeMdCell(meeting.locationOrLink)} |`);
  }
  lines.push(`| **Objetivo** | ${escapeMdCell(meeting.objective || 'Não informado')} |`);
  lines.push(`| **Origem da ata** | ${escapeMdCell(originLabel)} |`);
  lines.push(`| **Última atualização da ata** | ${formatDateTimePtBr(minutes.updatedAt)} |`);
  lines.push(`| **Exportado em** | ${formatDateTimePtBr(exportedAtIso)} |`);
  lines.push('');

  if (meeting.agenda.trim()) {
    lines.push('## Pauta');
    lines.push('');
    lines.push(meeting.agenda.trim());
    lines.push('');
  }

  lines.push(`## Participantes (${participants.length})`);
  lines.push('');
  if (participants.length === 0) {
    lines.push('_Nenhum participante registrado nesta reunião._');
  } else {
    lines.push('| Nome | Cargo / Papel | Área / Time | E-mail |');
    lines.push('| :--- | :--- | :--- | :--- |');
    for (const p of participants) {
      lines.push(
        `| ${escapeMdCell(p.name)} | ${escapeMdCell(p.role)} | ${escapeMdCell(p.department)} | ${escapeMdCell(p.email)} |`,
      );
    }
  }
  lines.push('');

  lines.push('## Resumo executivo');
  lines.push('');
  lines.push(minutes.summary.trim() || '_Nenhum resumo executivo registrado._');
  lines.push('');

  lines.push(`## Decisões tomadas (${minutes.decisions.length})`);
  lines.push('');
  if (minutes.decisions.length === 0) {
    lines.push('_Nenhuma decisão formal registrada._');
  } else {
    minutes.decisions.forEach((dec, idx) => {
      lines.push(`${idx + 1}. ${dec}`);
    });
  }
  lines.push('');

  lines.push(`## Próximos passos (${minutes.nextSteps.length})`);
  lines.push('');
  if (minutes.nextSteps.length === 0) {
    lines.push('_Nenhum próximo passo registrado na ata._');
  } else {
    minutes.nextSteps.forEach((step) => {
      lines.push(`- ${step}`);
    });
  }
  lines.push('');

  lines.push(`## Plano de ação (${actionItems.length})`);
  lines.push('');
  if (actionItems.length === 0) {
    lines.push('_Nenhuma tarefa cadastrada no plano de ação desta reunião._');
  } else {
    lines.push('| Tarefa | Responsável | Prazo | Prioridade | Status |');
    lines.push('| :--- | :--- | :--- | :--- | :--- |');
    for (const item of actionItems) {
      lines.push(
        `| ${escapeMdCell(item.title)} | ${escapeMdCell(item.assigneeName || 'Não definido')} | ${
          item.dueDate ? formatDatePtBr(item.dueDate) : 'Sem prazo'
        } | ${ACTION_PRIORITY_LABELS[item.priority]} | ${ACTION_STATUS_LABELS[item.status]} |`,
      );
    }
  }
  lines.push('');

  lines.push(`## Pendências e pontos em aberto (${minutes.openQuestions.length})`);
  lines.push('');
  if (minutes.openQuestions.length === 0) {
    lines.push('_Nenhuma pendência ou ponto em aberto registrado._');
  } else {
    minutes.openQuestions.forEach((q) => {
      lines.push(`- ${q}`);
    });
  }
  lines.push('');

  lines.push('## Aprovação');
  lines.push('');
  lines.push('| Campo | Registro |');
  lines.push('| :--- | :--- |');
  lines.push(`| **Situação** | ${approved ? 'Aprovada' : 'MINUTA — não aprovada'} |`);
  lines.push(
    `| **Responsável pela aprovação** | ${escapeMdCell(minutes.approvedBy || 'Pendente de definição')} |`,
  );
  lines.push(
    `| **Cargo / Função** | ${escapeMdCell(minutes.approvedRole || '—')} |`,
  );
  lines.push(
    `| **Data da aprovação** | ${
      approved && minutes.approvedAt ? formatDateTimePtBr(minutes.approvedAt) : 'Pendente'
    } |`,
  );
  if (minutes.approvalNotes?.trim()) {
    lines.push(`| **Observações de aprovação** | ${escapeMdCell(minutes.approvalNotes)} |`);
  }
  lines.push('');

  if (!approved) {
    lines.push('Assinatura / Visto de aprovação: `________________________________________`   Data: `____/____/________`');
    lines.push('');
  }

  lines.push('---');
  lines.push(
    `_Gerado pelo Meeting AI em ${formatDateTimePtBr(exportedAtIso)} · ${
      approved ? 'Documento aprovado' : 'MINUTA — não aprovada'
    } · Escopo restrito à reunião "${meeting.title}"._`,
  );

  return lines.join('\n');
}

function triggerBlobDownload(blob: Blob, fileName: string): void {
  const url = URL.createObjectURL(blob);
  const a = document.createElement('a');
  a.href = url;
  a.download = fileName;
  a.rel = 'noopener';
  document.body.appendChild(a);
  a.click();
  document.body.removeChild(a);
  window.setTimeout(() => URL.revokeObjectURL(url), 1500);
}

export function downloadMinutesMarkdown(bundle: MinutesExportBundle): string {
  const data = normalizeMinutesExportBundle(bundle);
  const md = buildMinutesMarkdown(bundle);
  const fileName = `${buildMinutesFileBaseName(data.meeting, data.approved)}.md`;
  const blob = new Blob([md], { type: 'text/markdown;charset=utf-8' });
  triggerBlobDownload(blob, fileName);
  return fileName;
}

const BORDER_LIGHT = { style: BorderStyle.SINGLE, size: 4, color: 'D1D5DB' };
const CELL_BORDERS = {
  top: BORDER_LIGHT,
  bottom: BORDER_LIGHT,
  left: BORDER_LIGHT,
  right: BORDER_LIGHT,
};

function makeSectionHeading(title: string): Paragraph {
  return new Paragraph({
    spacing: { before: 280, after: 110 },
    border: {
      bottom: { style: BorderStyle.SINGLE, size: 6, color: '4F46E5' },
    },
    children: [
      new TextRun({
        text: title,
        bold: true,
        size: 24, // 12pt
        color: '111827',
        font: 'Calibri',
      }),
    ],
  });
}

function makeBodyParagraph(text: string, italic = false, color = '1F2937'): Paragraph {
  return new Paragraph({
    spacing: { after: 90 },
    children: [
      new TextRun({
        text,
        italics: italic,
        size: 20, // 10pt
        color,
        font: 'Calibri',
      }),
    ],
  });
}

function makeTableCell(
  text: string,
  options?: {
    bold?: boolean;
    shade?: string;
    color?: string;
    widthPct?: number;
  },
): TableCell {
  return new TableCell({
    verticalAlign: VerticalAlign.CENTER,
    borders: CELL_BORDERS,
    width: options?.widthPct
      ? { size: options.widthPct, type: WidthType.PERCENTAGE }
      : undefined,
    shading: options?.shade
      ? { type: ShadingType.CLEAR, color: 'auto', fill: options.shade }
      : undefined,
    margins: { top: 80, bottom: 80, left: 120, right: 120 },
    children: [
      new Paragraph({
        spacing: { after: 0 },
        children: [
          new TextRun({
            text: text || '—',
            bold: options?.bold,
            size: 18, // 9pt
            color: options?.color ?? '1F2937',
            font: 'Calibri',
          }),
        ],
      }),
    ],
  });
}

/**
 * Constrói um objeto Document OOXML genuíno via biblioteca `docx`.
 */
export function buildMinutesDocxDocument(bundle: MinutesExportBundle): Document {
  const data = normalizeMinutesExportBundle(bundle);
  const { meeting, participants, minutes, actionItems, approved, exportedAtIso, originLabel } =
    data;

  const statusFill = approved ? 'ECFDF5' : 'FFFBEB';
  const statusBorder = approved ? '10B981' : 'D97706';
  const statusTextColor = approved ? '065F46' : '92400E';

  const statusBannerTable = new Table({
    width: { size: 100, type: WidthType.PERCENTAGE },
    rows: [
      new TableRow({
        children: [
          new TableCell({
            shading: { type: ShadingType.CLEAR, color: 'auto', fill: statusFill },
            borders: {
              top: { style: BorderStyle.SINGLE, size: 10, color: statusBorder },
              bottom: { style: BorderStyle.SINGLE, size: 10, color: statusBorder },
              left: { style: BorderStyle.SINGLE, size: 18, color: statusBorder },
              right: { style: BorderStyle.SINGLE, size: 10, color: statusBorder },
            },
            margins: { top: 110, bottom: 110, left: 160, right: 160 },
            children: [
              new Paragraph({
                spacing: { after: 40 },
                children: [
                  new TextRun({
                    text: approved ? 'ATA APROVADA' : 'MINUTA — NÃO APROVADA',
                    bold: true,
                    size: 21,
                    color: statusTextColor,
                    font: 'Calibri',
                  }),
                ],
              }),
              new Paragraph({
                spacing: { after: 0 },
                children: [
                  new TextRun({
                    text: approved
                      ? `Documento aprovado${
                          minutes.approvedBy
                            ? ` por ${minutes.approvedBy}${
                                minutes.approvedRole ? ` (${minutes.approvedRole})` : ''
                              }`
                            : ''
                        }${minutes.approvedAt ? ` em ${formatDateTimePtBr(minutes.approvedAt)}` : ''}.`
                      : 'Minuta preliminar sujeita a revisão e aprovação formal. Não representa documento oficial aprovado.',
                    size: 18,
                    color: statusTextColor,
                    font: 'Calibri',
                  }),
                ],
              }),
            ],
          }),
        ],
      }),
    ],
  });

  const metadataRows: Array<[string, string]> = [
    ['Status do documento', approved ? 'Aprovada' : 'MINUTA — não aprovada'],
    ['ID da reunião', meeting.id],
    ['Data e hora', formatDateTimePtBr(meeting.scheduledAt)],
    ['Modalidade', MODALITY_LABELS[meeting.modality]],
    ['Status da reunião', MEETING_STATUS_LABELS[meeting.status]],
    ['Duração registrada', formatDuration(meeting.durationSeconds)],
    ...(meeting.locationOrLink ? ([['Local / Link / Origem', meeting.locationOrLink]] as Array<[string, string]>) : []),
    ['Objetivo', meeting.objective || 'Não informado'],
    ['Origem da ata', originLabel],
    ['Atualizada em', formatDateTimePtBr(minutes.updatedAt)],
    ['Exportada em', formatDateTimePtBr(exportedAtIso)],
  ];

  const metadataTable = new Table({
    width: { size: 100, type: WidthType.PERCENTAGE },
    rows: metadataRows.map(
      ([label, value]) =>
        new TableRow({
          children: [
            makeTableCell(label, { bold: true, shade: 'F3F4F6', widthPct: 32, color: '374151' }),
            makeTableCell(value, { widthPct: 68 }),
          ],
        }),
    ),
  });

  const children: Array<Paragraph | Table> = [
    statusBannerTable,
    new Paragraph({
      spacing: { before: 220, after: 40 },
      children: [
        new TextRun({
          text: approved ? 'ATA DE REUNIÃO' : 'MINUTA DE ATA DE REUNIÃO',
          bold: true,
          size: 18,
          color: '4F46E5',
          font: 'Calibri',
        }),
      ],
    }),
    new Paragraph({
      spacing: { after: 180 },
      children: [
        new TextRun({
          text: meeting.title,
          bold: true,
          size: 36, // 18pt
          color: '111827',
          font: 'Calibri',
        }),
      ],
    }),
    makeSectionHeading('1. Metadados da reunião'),
    metadataTable,
  ];

  if (meeting.agenda.trim()) {
    children.push(makeSectionHeading('Pauta'));
    for (const line of meeting.agenda.trim().split(/\r?\n/)) {
      if (line.trim()) children.push(makeBodyParagraph(line.trim()));
    }
  }

  // Participants
  children.push(makeSectionHeading(`2. Participantes (${participants.length})`));
  if (participants.length === 0) {
    children.push(makeBodyParagraph('Nenhum participante registrado nesta reunião.', true, '6B7280'));
  } else {
    children.push(
      new Table({
        width: { size: 100, type: WidthType.PERCENTAGE },
        rows: [
          new TableRow({
            tableHeader: true,
            children: [
              makeTableCell('Nome', { bold: true, shade: 'EEF2FF', widthPct: 32, color: '1E1B4B' }),
              makeTableCell('Cargo / Papel', { bold: true, shade: 'EEF2FF', widthPct: 24, color: '1E1B4B' }),
              makeTableCell('Área / Time', { bold: true, shade: 'EEF2FF', widthPct: 20, color: '1E1B4B' }),
              makeTableCell('E-mail', { bold: true, shade: 'EEF2FF', widthPct: 24, color: '1E1B4B' }),
            ],
          }),
          ...participants.map(
            (p) =>
              new TableRow({
                children: [
                  makeTableCell(p.name, { bold: true }),
                  makeTableCell(p.role || '—'),
                  makeTableCell(p.department || '—'),
                  makeTableCell(p.email || '—'),
                ],
              }),
          ),
        ],
      }),
    );
  }

  // Executive summary
  children.push(makeSectionHeading('3. Resumo executivo'));
  if (minutes.summary.trim()) {
    for (const para of minutes.summary.trim().split(/\r?\n/)) {
      if (para.trim()) children.push(makeBodyParagraph(para.trim()));
    }
  } else {
    children.push(makeBodyParagraph('Nenhum resumo executivo registrado.', true, '6B7280'));
  }

  // Decisions
  children.push(makeSectionHeading(`4. Decisões tomadas (${minutes.decisions.length})`));
  if (minutes.decisions.length === 0) {
    children.push(makeBodyParagraph('Nenhuma decisão formal registrada.', true, '6B7280'));
  } else {
    minutes.decisions.forEach((dec, idx) => {
      children.push(makeBodyParagraph(`${idx + 1}. ${dec}`));
    });
  }

  // Next steps
  children.push(makeSectionHeading(`5. Próximos passos (${minutes.nextSteps.length})`));
  if (minutes.nextSteps.length === 0) {
    children.push(makeBodyParagraph('Nenhum próximo passo registrado na ata.', true, '6B7280'));
  } else {
    minutes.nextSteps.forEach((step) => {
      children.push(
        new Paragraph({
          spacing: { after: 70 },
          bullet: { level: 0 },
          children: [
            new TextRun({
              text: step,
              size: 20,
              color: '1F2937',
              font: 'Calibri',
            }),
          ],
        }),
      );
    });
  }

  // Action plan
  children.push(makeSectionHeading(`6. Plano de ação (${actionItems.length})`));
  if (actionItems.length === 0) {
    children.push(
      makeBodyParagraph('Nenhuma tarefa cadastrada no plano de ação desta reunião.', true, '6B7280'),
    );
  } else {
    children.push(
      new Table({
        width: { size: 100, type: WidthType.PERCENTAGE },
        rows: [
          new TableRow({
            tableHeader: true,
            children: [
              makeTableCell('Tarefa', { bold: true, shade: 'EEF2FF', widthPct: 38, color: '1E1B4B' }),
              makeTableCell('Responsável', { bold: true, shade: 'EEF2FF', widthPct: 22, color: '1E1B4B' }),
              makeTableCell('Prazo', { bold: true, shade: 'EEF2FF', widthPct: 14, color: '1E1B4B' }),
              makeTableCell('Prioridade', { bold: true, shade: 'EEF2FF', widthPct: 12, color: '1E1B4B' }),
              makeTableCell('Status', { bold: true, shade: 'EEF2FF', widthPct: 14, color: '1E1B4B' }),
            ],
          }),
          ...actionItems.map(
            (item) =>
              new TableRow({
                children: [
                  makeTableCell(item.title, { bold: true }),
                  makeTableCell(item.assigneeName || 'Não definido'),
                  makeTableCell(item.dueDate ? formatDatePtBr(item.dueDate) : 'Sem prazo'),
                  makeTableCell(ACTION_PRIORITY_LABELS[item.priority]),
                  makeTableCell(ACTION_STATUS_LABELS[item.status]),
                ],
              }),
          ),
        ],
      }),
    );
  }

  // Open questions / pendências
  children.push(
    makeSectionHeading(`7. Pendências e pontos em aberto (${minutes.openQuestions.length})`),
  );
  if (minutes.openQuestions.length === 0) {
    children.push(
      makeBodyParagraph('Nenhuma pendência ou ponto em aberto registrado.', true, '6B7280'),
    );
  } else {
    minutes.openQuestions.forEach((q) => {
      children.push(
        new Paragraph({
          spacing: { after: 70 },
          bullet: { level: 0 },
          children: [
            new TextRun({
              text: q,
              size: 20,
              color: '1F2937',
              font: 'Calibri',
            }),
          ],
        }),
      );
    });
  }

  // Approval section
  children.push(makeSectionHeading('8. Campos de aprovação'));
  const approvalRows: Array<[string, string]> = [
    ['Situação do documento', approved ? 'Aprovada' : 'MINUTA — não aprovada'],
    ['Responsável pela aprovação', minutes.approvedBy || 'Pendente de definição'],
    ['Cargo / Função', minutes.approvedRole || '—'],
    [
      'Data da aprovação',
      approved && minutes.approvedAt ? formatDateTimePtBr(minutes.approvedAt) : 'Pendente',
    ],
    ...(minutes.approvalNotes?.trim()
      ? ([['Observações', minutes.approvalNotes.trim()]] as Array<[string, string]>)
      : []),
    ...(!approved
      ? ([
          ['Assinatura / Visto', '_______________________________________________'],
          ['Data do visto', '____ / ____ / ________'],
        ] as Array<[string, string]>)
      : []),
  ];

  children.push(
    new Table({
      width: { size: 100, type: WidthType.PERCENTAGE },
      rows: approvalRows.map(
        ([label, value]) =>
          new TableRow({
            children: [
              makeTableCell(label, { bold: true, shade: 'F3F4F6', widthPct: 34, color: '374151' }),
              makeTableCell(value, { widthPct: 66 }),
            ],
          }),
      ),
    }),
  );

  return new Document({
    title: `${approved ? 'Ata' : 'Minuta de Ata'} — ${meeting.title}`,
    description: `Ata estruturada da reunião ${meeting.title} (${
      approved ? 'Aprovada' : 'MINUTA — não aprovada'
    })`,
    creator: 'Meeting AI',
    sections: [
      {
        properties: {
          page: {
            margin: {
              top: 1080,
              bottom: 1080,
              left: 1080,
              right: 1080,
            },
          },
        },
        headers: {
          default: new Header({
            children: [
              new Paragraph({
                alignment: AlignmentType.RIGHT,
                children: [
                  new TextRun({
                    text: `Meeting AI  ·  ${
                      approved ? 'ATA APROVADA' : 'MINUTA — NÃO APROVADA'
                    }`,
                    size: 16,
                    color: approved ? '065F46' : 'B45309',
                    bold: !approved,
                    font: 'Calibri',
                  }),
                ],
              }),
            ],
          }),
        },
        footers: {
          default: new Footer({
            children: [
              new Paragraph({
                alignment: AlignmentType.CENTER,
                children: [
                  new TextRun({
                    text: `${meeting.title}  ·  Exportado em ${formatDateTimePtBr(exportedAtIso)}  ·  Página `,
                    size: 16,
                    color: '6B7280',
                    font: 'Calibri',
                  }),
                  new TextRun({
                    children: [PageNumber.CURRENT],
                    size: 16,
                    color: '6B7280',
                    font: 'Calibri',
                  }),
                  new TextRun({
                    text: ' de ',
                    size: 16,
                    color: '6B7280',
                    font: 'Calibri',
                  }),
                  new TextRun({
                    children: [PageNumber.TOTAL_PAGES],
                    size: 16,
                    color: '6B7280',
                    font: 'Calibri',
                  }),
                ],
              }),
            ],
          }),
        },
        children,
      },
    ],
  });
}

export async function generateMinutesDocxBlob(bundle: MinutesExportBundle): Promise<Blob> {
  const doc = buildMinutesDocxDocument(bundle);
  return Packer.toBlob(doc);
}

export async function downloadMinutesDocx(bundle: MinutesExportBundle): Promise<string> {
  const data = normalizeMinutesExportBundle(bundle);
  const blob = await generateMinutesDocxBlob(bundle);
  const fileName = `${buildMinutesFileBaseName(data.meeting, data.approved)}.docx`;
  triggerBlobDownload(blob, fileName);
  return fileName;
}
