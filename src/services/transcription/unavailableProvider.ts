import {
  getProviderDescriptor,
  TranscriptionProviderId,
} from '../../models/transcription';
import {
  ITranscriptionProvider,
  TranscriptErrorListener,
  TranscriptionProviderError,
  TranscriptionStartOptions,
  TranscriptResultListener,
} from './types';

/**
 * Estratégia explícita para provedores listados no catálogo cujo conector de streaming/lote
 * ainda não foi implementado e testado. Nunca simula transcrição nem troca de fornecedor.
 */
export class UnavailableTranscriptionProvider implements ITranscriptionProvider {
  public readonly id: TranscriptionProviderId;
  public readonly model: string;
  private readonly name: string;
  private readonly note: string;
  private errorListeners = new Set<TranscriptErrorListener>();

  constructor(providerId: TranscriptionProviderId) {
    const desc = getProviderDescriptor(providerId);
    this.id = desc.id;
    this.model = desc.model;
    this.name = desc.name;
    this.note = desc.implementationNote;
  }

  async start(_options: TranscriptionStartOptions): Promise<void> {
    const err: TranscriptionProviderError = {
      provider: this.id,
      code: 'PROVIDER_UNIMPLEMENTED',
      status: 'unavailable',
      message: `${this.name} (${this.model}) está explicitamente indisponível: ${this.note} Nenhuma troca automática de provedor foi executada.`,
    };
    for (const listener of this.errorListeners) {
      listener(err);
    }
    throw new Error(err.message);
  }

  sendAudio(_pcm16kBase64: string): void {
    // Intencionalmente inativo
  }

  pause(): void {
    // Intencionalmente inativo
  }

  resume(): void {
    // Intencionalmente inativo
  }

  async stop(): Promise<void> {
    // Intencionalmente inativo
  }

  onResult(_listener: TranscriptResultListener): () => void {
    return () => {};
  }

  onError(listener: TranscriptErrorListener): () => void {
    this.errorListeners.add(listener);
    return () => {
      this.errorListeners.delete(listener);
    };
  }
}
