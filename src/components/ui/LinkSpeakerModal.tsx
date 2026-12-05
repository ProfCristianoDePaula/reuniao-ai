import React, { useEffect, useMemo, useState } from 'react';
import { AudioWaveform, UserCheck, X } from 'lucide-react';
import { SpeakerVoiceProfile } from '../../models/entities';
import { findExistingVoiceProfile } from '../../services/voiceProfileService';

export interface LinkableParticipantOption {
  id: string;
  name: string;
  role: string;
  email: string;
  department: string;
}

export interface LinkSpeakerModalResult {
  mode: 'existing' | 'new' | 'profile';
  participantId: string | null;
  personName: string;
  personEmail: string;
  personRole: string;
  personDepartment: string;
  addToMeetingParticipants: boolean;
  applyToSameSpeakerId: boolean;
  saveVoicePattern: boolean;
}

interface LinkSpeakerModalProps {
  open: boolean;
  segmentExcerpt: string;
  currentParticipantId: string | null;
  currentSpeakerName: string;
  speakerIdLabel?: string;
  sameSpeakerSegmentCount: number;
  hasVoiceSignature: boolean;
  participants: LinkableParticipantOption[];
  voiceProfiles: SpeakerVoiceProfile[];
  onCancel: () => void;
  onConfirm: (result: LinkSpeakerModalResult) => void;
}

export function LinkSpeakerModal({
  open,
  segmentExcerpt,
  currentParticipantId,
  currentSpeakerName,
  speakerIdLabel,
  sameSpeakerSegmentCount,
  hasVoiceSignature,
  participants,
  voiceProfiles,
  onCancel,
  onConfirm,
}: LinkSpeakerModalProps) {
  const [selection, setSelection] = useState<string>('');
  const [newName, setNewName] = useState('');
  const [newRole, setNewRole] = useState('');
  const [newEmail, setNewEmail] = useState('');
  const [addToMeeting, setAddToMeeting] = useState(true);
  const [applyToAll, setApplyToAll] = useState(false);
  const [savePattern, setSavePattern] = useState(false);

  // Perfis vocais salvos que ainda não estão na lista de participantes desta reunião
  const extraProfiles = useMemo(() => {
    const names = new Set(participants.map((p) => p.name.trim().toLowerCase()));
    const emails = new Set(
      participants.map((p) => p.email.trim().toLowerCase()).filter(Boolean),
    );
    return voiceProfiles.filter((vp) => {
      if (vp.personEmail && emails.has(vp.personEmail.trim().toLowerCase())) return false;
      return !names.has(vp.personName.trim().toLowerCase());
    });
  }, [participants, voiceProfiles]);

  useEffect(() => {
    if (!open) return;
    if (currentParticipantId && participants.some((p) => p.id === currentParticipantId)) {
      setSelection(`p:${currentParticipantId}`);
      setNewName('');
    } else if (participants.length > 0) {
      const byName = participants.find(
        (p) => p.name.trim().toLowerCase() === currentSpeakerName.trim().toLowerCase(),
      );
      setSelection(byName ? `p:${byName.id}` : `p:${participants[0].id}`);
      setNewName('');
    } else if (extraProfiles.length > 0) {
      setSelection(`vp:${extraProfiles[0].id}`);
      setNewName('');
    } else {
      setSelection('new');
      setNewName(
        currentSpeakerName && !/^Falante\s+\d+$/i.test(currentSpeakerName.trim())
          ? currentSpeakerName.trim()
          : '',
      );
    }
    setNewRole('');
    setNewEmail('');
    setAddToMeeting(true);
    setApplyToAll(sameSpeakerSegmentCount > 1);
    setSavePattern(hasVoiceSignature);
  }, [
    open,
    currentParticipantId,
    currentSpeakerName,
    participants,
    extraProfiles,
    sameSpeakerSegmentCount,
    hasVoiceSignature,
  ]);

  useEffect(() => {
    if (!open) return;
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Escape') onCancel();
    };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, [open, onCancel]);

  const resolvedPerson = useMemo(() => {
    if (selection.startsWith('p:')) {
      const id = selection.slice(2);
      const found = participants.find((p) => p.id === id);
      if (found) {
        return {
          mode: 'existing' as const,
          participantId: found.id,
          name: found.name,
          email: found.email,
          role: found.role,
          department: found.department,
        };
      }
    }
    if (selection.startsWith('vp:')) {
      const id = selection.slice(3);
      const found = voiceProfiles.find((vp) => vp.id === id);
      if (found) {
        return {
          mode: 'profile' as const,
          participantId: null,
          name: found.personName,
          email: found.personEmail,
          role: found.personRole,
          department: found.personDepartment,
        };
      }
    }
    return {
      mode: 'new' as const,
      participantId: null,
      name: newName.trim(),
      email: newEmail.trim(),
      role: newRole.trim(),
      department: '',
    };
  }, [selection, participants, voiceProfiles, newName, newEmail, newRole]);

  const matchedExistingProfile = useMemo(() => {
    if (!resolvedPerson.name) return null;
    return findExistingVoiceProfile(voiceProfiles, resolvedPerson.name, resolvedPerson.email);
  }, [voiceProfiles, resolvedPerson.name, resolvedPerson.email]);

  if (!open) return null;

  const canSubmit = resolvedPerson.name.length > 0;

  return (
    <div
      className="fixed inset-0 z-50 flex items-center justify-center bg-black/75 p-4"
      role="dialog"
      aria-modal="true"
      aria-labelledby="link-speaker-modal-title"
    >
      <div className="w-full max-w-lg rounded-lg border border-line-strong bg-surface-elevated p-6 space-y-5">
        <div className="flex items-start justify-between gap-3">
          <div className="flex items-start gap-3">
            <UserCheck className="w-5 h-5 text-accent-text mt-0.5 shrink-0" aria-hidden="true" />
            <div>
              <h2 id="link-speaker-modal-title" className="text-base font-semibold text-ink">
                Vincular participante à fala
              </h2>
              <p className="mt-1 text-xs text-ink-secondary">
                Associe uma pessoa real a este trecho e, se houver assinatura acústica, guarde o
                padrão vocal para reconhecê-la em futuros áudios.
              </p>
            </div>
          </div>
          <button
            type="button"
            onClick={onCancel}
            aria-label="Fechar diálogo de vínculo"
            className="p-1 text-ink-muted hover:text-ink cursor-pointer"
          >
            <X className="w-4 h-4" />
          </button>
        </div>

        <blockquote className="border-l-2 border-accent pl-3 py-1 text-xs text-ink-secondary bg-canvas/70 rounded-r-sm pr-3">
          “{segmentExcerpt.slice(0, 180)}
          {segmentExcerpt.length > 180 ? '…' : ''}”
        </blockquote>

        <div className="space-y-3">
          <label className="block space-y-1.5">
            <span className="text-xs font-medium text-ink">Participante</span>
            <select
              value={selection}
              onChange={(e) => setSelection(e.target.value)}
              className="w-full rounded-md border border-line-strong bg-canvas px-3 py-2 text-sm text-ink"
            >
              {participants.length > 0 && (
                <optgroup label="Participantes desta reunião">
                  {participants.map((p) => (
                    <option key={p.id} value={`p:${p.id}`}>
                      {p.name}
                      {p.role ? ` — ${p.role}` : ''}
                    </option>
                  ))}
                </optgroup>
              )}
              {extraProfiles.length > 0 && (
                <optgroup label="Pessoas com padrão vocal salvo">
                  {extraProfiles.map((vp) => (
                    <option key={vp.id} value={`vp:${vp.id}`}>
                      {vp.personName} ({vp.sampleCount}{' '}
                      {vp.sampleCount === 1 ? 'amostra' : 'amostras'})
                    </option>
                  ))}
                </optgroup>
              )}
              <option value="new">+ Cadastrar nova pessoa...</option>
            </select>
          </label>

          {selection === 'new' && (
            <div className="grid grid-cols-1 sm:grid-cols-2 gap-2.5 pt-1">
              <input
                type="text"
                value={newName}
                onChange={(e) => setNewName(e.target.value)}
                placeholder="Nome completo *"
                autoFocus
                className="sm:col-span-2 rounded-md border border-line-strong bg-canvas px-3 py-2 text-sm text-ink placeholder:text-ink-muted"
              />
              <input
                type="text"
                value={newRole}
                onChange={(e) => setNewRole(e.target.value)}
                placeholder="Cargo / Papel (opcional)"
                className="rounded-md border border-line-strong bg-canvas px-3 py-2 text-xs text-ink placeholder:text-ink-muted"
              />
              <input
                type="email"
                value={newEmail}
                onChange={(e) => setNewEmail(e.target.value)}
                placeholder="E-mail (opcional)"
                className="rounded-md border border-line-strong bg-canvas px-3 py-2 text-xs text-ink placeholder:text-ink-muted"
              />
            </div>
          )}

          {selection !== '' && !selection.startsWith('p:') && (
            <label className="flex items-start gap-2.5 text-xs text-ink-secondary cursor-pointer select-none">
              <input
                type="checkbox"
                checked={addToMeeting}
                onChange={(e) => setAddToMeeting(e.target.checked)}
                className="mt-0.5 h-3.5 w-3.5 accent-accent shrink-0"
              />
              <span>Adicionar também à lista de participantes desta reunião</span>
            </label>
          )}

          {speakerIdLabel && sameSpeakerSegmentCount > 1 && (
            <label className="flex items-start gap-2.5 text-xs text-ink-secondary cursor-pointer select-none border border-line rounded-md bg-canvas/60 px-3 py-2.5">
              <input
                type="checkbox"
                checked={applyToAll}
                onChange={(e) => setApplyToAll(e.target.checked)}
                className="mt-0.5 h-3.5 w-3.5 accent-accent shrink-0"
              />
              <span>
                Aplicar a todas as{' '}
                <strong className="text-ink font-mono tabular-nums">
                  {sameSpeakerSegmentCount}
                </strong>{' '}
                falas de <strong className="text-ink">{speakerIdLabel}</strong> nesta reunião
              </span>
            </label>
          )}

          <div className="border border-line rounded-md bg-canvas px-3.5 py-3 space-y-1.5">
            {hasVoiceSignature ? (
              <label className="flex items-start gap-2.5 text-xs text-ink-secondary cursor-pointer select-none">
                <input
                  type="checkbox"
                  checked={savePattern}
                  onChange={(e) => setSavePattern(e.target.checked)}
                  className="mt-0.5 h-3.5 w-3.5 accent-accent shrink-0"
                />
                <span className="leading-relaxed">
                  <strong className="text-ink inline-flex items-center gap-1">
                    <AudioWaveform className="w-3.5 h-3.5 text-accent-text" aria-hidden="true" />
                    Guardar padrão vocal para futuros áudios
                  </strong>
                  <span className="block text-ink-muted mt-0.5">
                    {matchedExistingProfile
                      ? `Vai refinar o perfil existente de ${matchedExistingProfile.personName} (${matchedExistingProfile.sampleCount} ${
                          matchedExistingProfile.sampleCount === 1 ? 'amostra' : 'amostras'
                        }). Apenas um vetor numérico (20 valores) é salvo — sem áudio bruto.`
                      : 'Salva apenas uma assinatura matemática compacta (20 valores) no IndexedDB, sem armazenar áudio bruto. Pode ser excluída em Configurações.'}
                  </span>
                </span>
              </label>
            ) : (
              <p className="text-xs text-ink-muted leading-relaxed">
                <span className="text-ink-secondary font-medium">Sem assinatura acústica:</span>{' '}
                este trecho não tem padrão vocal extraído (disponível para arquivos de áudio
                enviados). O vínculo do participante será salvo normalmente nesta reunião.
              </p>
            )}
          </div>
        </div>

        <div className="flex items-center justify-end gap-2.5 pt-1">
          <button
            type="button"
            onClick={onCancel}
            className="px-3.5 py-2 rounded-md border border-line-strong text-xs font-medium text-ink-secondary hover:text-ink hover:bg-surface-hover cursor-pointer"
          >
            Cancelar
          </button>
          <button
            type="button"
            disabled={!canSubmit}
            onClick={() => {
              if (!canSubmit) return;
              onConfirm({
                mode: resolvedPerson.mode,
                participantId: resolvedPerson.participantId,
                personName: resolvedPerson.name,
                personEmail: resolvedPerson.email,
                personRole: resolvedPerson.role,
                personDepartment: resolvedPerson.department,
                addToMeetingParticipants: resolvedPerson.mode !== 'existing' && addToMeeting,
                applyToSameSpeakerId: Boolean(
                  speakerIdLabel && sameSpeakerSegmentCount > 1 && applyToAll,
                ),
                saveVoicePattern: hasVoiceSignature && savePattern,
              });
            }}
            className="px-3.5 py-2 rounded-md bg-accent hover:bg-accent-hover disabled:bg-surface disabled:text-ink-muted text-white text-xs font-medium cursor-pointer disabled:cursor-not-allowed"
          >
            {hasVoiceSignature && savePattern ? 'Vincular e salvar padrão' : 'Vincular participante'}
          </button>
        </div>
      </div>
    </div>
  );
}
