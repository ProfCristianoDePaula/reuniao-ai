import { createId } from '../../models/entities';
import {
  NormalizedTranscriptSegment,
  TranscriptionProviderId,
  TranscriptionProviderStatus,
} from '../../models/transcription';
import {
  ITranscriptionProvider,
  TranscriptConnectionListener,
  TranscriptErrorListener,
  TranscriptGapListener,
  TranscriptionConnectionState,
  TranscriptionGapEvent,
  TranscriptionProviderError,
  TranscriptionStartOptions,
  TranscriptResultListener,
} from './types';

interface ServerWsMessage {
  type: 'ready' | 'segment' | 'error' | 'finalized' | 'closed' | 'pong';
  status?: 'partial' | 'final';
  text?: string;
  startMs?: number;
  endMs?: number;
  speakerId?: string;
  code?: string;
  providerStatus?: TranscriptionProviderStatus;
  message?: string;
  timedOut?: boolean;
}

const MAX_RECONNECT_ATTEMPTS = 3;
const RECONNECT_DELAYS_MS = [1500, 3000, 6000];

/**
 * Classe base Strategy para provedores conectados à ponte WebSocket segura do servidor
 * (`/api/transcription/ws`). Todas as chaves permanecem exclusivamente no servidor.
 *
 * Garantias:
 * - Normaliza segmentos parciais e finais sem inventar tempos nem nomes.
 * - Deduplica emissões finais consecutivas idênticas em curto intervalo.
 * - Finalização protocolar via `end_stream` aguardando resultados finais dentro de limite razoável.
 * - Reconexão exponencial limitada (máx. 3 tentativas) ao MESMO provedor em queda de rede.
 * - Nunca reconecta em cota esgotada / falta de configuração e nunca troca de fornecedor.
 */
export class ServerWsTranscriptionProvider implements ITranscriptionProvider {
  public readonly id: TranscriptionProviderId;
  public readonly model: string;
  protected readonly displayName: string;
  protected readonly finalizeTimeoutMs: number;

  private ws: WebSocket | null = null;
  private startOptions: TranscriptionStartOptions | null = null;
  private paused = false;
  private closingByUser = false;
  private fatalErrorReceived = false;
  private activePartialId: string | null = null;
  private reconnectAttempts = 0;
  private reconnectTimer: number | null = null;
  private finalizeResolver: (() => void) | null = null;

  private lastFinalText = '';
  private lastFinalAtMs = 0;

  private resultListeners = new Set<TranscriptResultListener>();
  private errorListeners = new Set<TranscriptErrorListener>();
  private gapListeners = new Set<TranscriptGapListener>();
  private connectionListeners = new Set<TranscriptConnectionListener>();

  constructor(params: {
    id: TranscriptionProviderId;
    model: string;
    displayName: string;
    finalizeTimeoutMs?: number;
  }) {
    this.id = params.id;
    this.model = params.model;
    this.displayName = params.displayName;
    this.finalizeTimeoutMs = params.finalizeTimeoutMs ?? 4500;
  }

  onResult(listener: TranscriptResultListener): () => void {
    this.resultListeners.add(listener);
    return () => this.resultListeners.delete(listener);
  }

  onError(listener: TranscriptErrorListener): () => void {
    this.errorListeners.add(listener);
    return () => this.errorListeners.delete(listener);
  }

  onGap(listener: TranscriptGapListener): () => void {
    this.gapListeners.add(listener);
    return () => this.gapListeners.delete(listener);
  }

  onConnectionState(listener: TranscriptConnectionListener): () => void {
    this.connectionListeners.add(listener);
    return () => this.connectionListeners.delete(listener);
  }

  private emitResult(segment: NormalizedTranscriptSegment): void {
    for (const listener of this.resultListeners) listener(segment);
  }

  private emitError(error: TranscriptionProviderError): void {
    for (const listener of this.errorListeners) listener(error);
  }

  private emitGap(gap: TranscriptionGapEvent): void {
    for (const listener of this.gapListeners) listener(gap);
  }

  private emitConnection(state: TranscriptionConnectionState): void {
    for (const listener of this.connectionListeners) listener(state);
  }

  private clearReconnectTimer(): void {
    if (this.reconnectTimer !== null) {
      window.clearTimeout(this.reconnectTimer);
      this.reconnectTimer = null;
    }
  }

  async start(options: TranscriptionStartOptions): Promise<void> {
    await this.forceCloseImmediate();

    this.startOptions = { ...options };
    this.paused = false;
    this.closingByUser = false;
    this.fatalErrorReceived = false;
    this.activePartialId = null;
    this.reconnectAttempts = 0;
    this.lastFinalText = '';
    this.lastFinalAtMs = 0;

    this.emitConnection('connecting');
    await this.openSocket(options, false);
  }

  private openSocket(options: TranscriptionStartOptions, isReconnect: boolean): Promise<void> {
    const protocol = window.location.protocol === 'https:' ? 'wss:' : 'ws:';
    const wsUrl = `${protocol}//${window.location.host}/api/transcription/ws`;

    return new Promise<void>((resolve, reject) => {
      let settled = false;
      const ws = new WebSocket(wsUrl);
      this.ws = ws;

      const connectTimeout = window.setTimeout(() => {
        if (!settled) {
          settled = true;
          const err: TranscriptionProviderError = {
            provider: this.id,
            code: 'CONNECT_TIMEOUT',
            status: 'unavailable',
            message: `Tempo esgotado ao iniciar sessão ${this.displayName} no servidor.`,
          };
          this.emitError(err);
          ws.close();
          reject(new Error(err.message));
        }
      }, 15000);

      ws.onopen = () => {
        ws.send(
          JSON.stringify({
            type: 'start',
            provider: this.id,
            meetingId: options.meetingId,
            language: options.language,
            autoDetectLanguage: options.autoDetectLanguage,
          }),
        );
      };

      ws.onmessage = (event) => {
        let msg: ServerWsMessage;
        try {
          msg = JSON.parse(String(event.data)) as ServerWsMessage;
        } catch {
          return;
        }

        if (msg.type === 'ready') {
          if (!settled) {
            settled = true;
            window.clearTimeout(connectTimeout);
            this.reconnectAttempts = 0;
            this.emitConnection('connected');
            if (isReconnect) {
              if (this.paused) {
                ws.send(JSON.stringify({ type: 'pause' }));
              }
              this.emitGap({
                kind: 'reconnected',
                timestamp: new Date().toISOString(),
                message: `Conexão restabelecida com ${this.displayName}. Trechos de áudio durante a queda podem não ter sido transcritos.`,
              });
            }
            resolve();
          }
          return;
        }

        if (msg.type === 'segment' && typeof msg.text === 'string') {
          const cleanText = msg.text.trim();
          if (!cleanText) return;

          const isPartial = msg.status === 'partial';
          if (!isPartial) {
            const nowMs = Date.now();
            if (cleanText === this.lastFinalText && nowMs - this.lastFinalAtMs < 3000) {
              this.activePartialId = null;
              return;
            }
            this.lastFinalText = cleanText;
            this.lastFinalAtMs = nowMs;
          }

          const segId = isPartial
            ? (this.activePartialId ?? (this.activePartialId = createId()))
            : (this.activePartialId ?? createId());

          if (!isPartial) {
            this.activePartialId = null;
          }

          const normalized: NormalizedTranscriptSegment = {
            id: segId,
            meetingId: options.meetingId,
            text: cleanText,
            status: isPartial ? 'partial' : 'final',
            provider: this.id,
            ...(typeof msg.startMs === 'number' ? { startMs: msg.startMs } : {}),
            ...(typeof msg.endMs === 'number' ? { endMs: msg.endMs } : {}),
            ...(typeof msg.speakerId === 'string' && msg.speakerId.trim()
              ? { speakerId: msg.speakerId.trim() }
              : {}),
          };

          this.emitResult(normalized);
          return;
        }

        if (msg.type === 'finalized' || msg.type === 'closed') {
          if (msg.timedOut) {
            this.emitGap({
              kind: 'finalize_timeout',
              timestamp: new Date().toISOString(),
              message:
                'Tempo limite de espera pelos segmentos finais atingido ao encerrar. Segmentos já confirmados foram preservados.',
            });
          }
          const resolver = this.finalizeResolver;
          this.finalizeResolver = null;
          resolver?.();
          return;
        }

        if (msg.type === 'error') {
          const provStatus = msg.providerStatus || 'unavailable';
          const isFatal =
            provStatus === 'quota_exceeded' ||
            provStatus === 'not_configured' ||
            msg.code === 'PROVIDER_AUTH_ERROR' ||
            msg.code === 'PROVIDER_UNIMPLEMENTED';

          if (isFatal) {
            this.fatalErrorReceived = true;
          }

          if (provStatus === 'quota_exceeded') {
            this.emitGap({
              kind: 'quota_exceeded',
              timestamp: new Date().toISOString(),
              message: `Cota de ${this.displayName} esgotada. A transcrição foi interrompida sem trocar de fornecedor automaticamente.`,
            });
          }

          const err: TranscriptionProviderError = {
            provider: this.id,
            code: msg.code || 'LIVE_SESSION_ERROR',
            status: provStatus,
            message: msg.message || `Erro na sessão ${this.displayName}.`,
            fatal: isFatal,
          };
          this.emitError(err);

          if (!settled) {
            settled = true;
            window.clearTimeout(connectTimeout);
            reject(new Error(err.message));
          }
        }
      };

      ws.onerror = () => {
        if (!settled) {
          settled = true;
          window.clearTimeout(connectTimeout);
          const err: TranscriptionProviderError = {
            provider: this.id,
            code: 'WS_TRANSPORT_ERROR',
            status: 'unavailable',
            message: 'Falha na conexão WebSocket com o runtime do servidor.',
          };
          this.emitError(err);
          reject(new Error(err.message));
        }
      };

      ws.onclose = (ev) => {
        window.clearTimeout(connectTimeout);
        if (this.ws === ws) {
          this.ws = null;
        }

        if (this.finalizeResolver) {
          const resolver = this.finalizeResolver;
          this.finalizeResolver = null;
          resolver();
        }

        if (!settled) {
          settled = true;
          const message =
            ev.reason || `A conexão com ${this.displayName} foi encerrada antes de iniciar.`;
          reject(new Error(message));
          return;
        }

        if (this.closingByUser || this.fatalErrorReceived) {
          this.emitConnection('closed');
          return;
        }

        this.scheduleReconnect(ev.code, ev.reason);
      };
    });
  }

  private scheduleReconnect(code: number, reason: string): void {
    if (this.closingByUser || this.fatalErrorReceived || !this.startOptions) {
      this.emitConnection('closed');
      return;
    }

    if (this.reconnectAttempts >= MAX_RECONNECT_ATTEMPTS) {
      this.emitConnection('closed');
      this.emitError({
        provider: this.id,
        code: `RECONNECT_EXHAUSTED_${code}`,
        status: 'unavailable',
        fatal: true,
        message: `Conexão com ${this.displayName} perdida e não restabelecida após ${MAX_RECONNECT_ATTEMPTS} tentativas. Segmentos finais já recebidos foram preservados. Nenhuma troca automática de fornecedor foi feita.`,
      });
      return;
    }

    const attemptNumber = this.reconnectAttempts + 1;
    const delayMs = RECONNECT_DELAYS_MS[this.reconnectAttempts] ?? 6000;
    this.reconnectAttempts = attemptNumber;
    this.activePartialId = null;

    this.emitConnection('reconnecting');
    this.emitGap({
      kind: 'connection_lost',
      timestamp: new Date().toISOString(),
      message: `Conexão perdida (${reason || `código ${code}`}). Reconectando a ${this.displayName} (tentativa ${attemptNumber}/${MAX_RECONNECT_ATTEMPTS})...`,
    });

    this.clearReconnectTimer();
    this.reconnectTimer = window.setTimeout(() => {
      this.reconnectTimer = null;
      if (this.closingByUser || this.fatalErrorReceived || !this.startOptions) return;
      void this.openSocket(this.startOptions, true).catch(() => {
        // onclose/error triggers next backoff step or exhaustion
      });
    }, delayMs);
  }

  sendAudio(pcm16kBase64: string): void {
    if (this.paused || this.closingByUser || !pcm16kBase64) return;
    if (!this.ws || this.ws.readyState !== WebSocket.OPEN) return;
    this.ws.send(JSON.stringify({ type: 'audio', audio: pcm16kBase64 }));
  }

  pause(): void {
    this.paused = true;
    if (this.ws && this.ws.readyState === WebSocket.OPEN) {
      this.ws.send(JSON.stringify({ type: 'pause' }));
    }
  }

  resume(): void {
    this.paused = false;
    if (this.ws && this.ws.readyState === WebSocket.OPEN) {
      this.ws.send(JSON.stringify({ type: 'resume' }));
    }
  }

  async stop(): Promise<void> {
    this.closingByUser = true;
    this.paused = true;
    this.clearReconnectTimer();

    const ws = this.ws;
    if (!ws) {
      this.activePartialId = null;
      this.emitConnection('closed');
      return;
    }

    if (ws.readyState === WebSocket.OPEN) {
      this.emitConnection('finalizing');
      await new Promise<void>((resolve) => {
        const timer = window.setTimeout(() => {
          if (this.finalizeResolver) {
            this.finalizeResolver = null;
            this.emitGap({
              kind: 'finalize_timeout',
              timestamp: new Date().toISOString(),
              message:
                'Tempo limite atingido ao aguardar resultados finais do servidor. Segmentos confirmados foram preservados.',
            });
          }
          resolve();
        }, this.finalizeTimeoutMs);

        this.finalizeResolver = () => {
          window.clearTimeout(timer);
          resolve();
        };

        try {
          ws.send(JSON.stringify({ type: 'end_stream' }));
        } catch {
          window.clearTimeout(timer);
          this.finalizeResolver = null;
          resolve();
        }
      });
    }

    await this.forceCloseImmediate();
  }

  private async forceCloseImmediate(): Promise<void> {
    this.clearReconnectTimer();
    this.activePartialId = null;
    this.finalizeResolver = null;

    const ws = this.ws;
    this.ws = null;
    if (ws) {
      try {
        if (ws.readyState === WebSocket.OPEN || ws.readyState === WebSocket.CONNECTING) {
          ws.close(1000, 'Encerrado pelo usuário');
        }
      } catch {
        // Ignore close errors
      }
    }
    this.emitConnection('closed');
  }
}
