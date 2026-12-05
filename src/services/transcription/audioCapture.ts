/**
 * Captura de áudio em tempo real (microfone, aba compartilhada ou ambos)
 * formatada em PCM 16 kHz mono (16-bit little-endian) exclusivamente em memória.
 *
 * - Usa AudioWorklet quando suportado pelo navegador, com fallback seguro para ScriptProcessorNode.
 * - Nenhuma imagem/frame de tela é lido, desenhado ou transmitido ao usar getDisplayMedia.
 * - Verifica obrigatoriamente a presença de faixa de áudio em getDisplayMedia.
 * - Quando ambas as fontes estão ativas, combina via Web Audio API com compressor e
 *   atenuação adaptativa de eco/duplicação (ducking suave no microfone durante áudio intenso da aba).
 * - NENHUM áudio bruto é salvo em IndexedDB, localStorage ou arquivo.
 */

export type AudioSourceMode = 'mic' | 'tab' | 'both';

export interface AudioCaptureCallbacks {
  onChunkBase64: (base64Pcm16k: string) => void;
  onLevel: (rmsNormalized: number) => void; // 0..1 real RMS level
  onSourceEnded?: (source: 'mic' | 'tab', reason: string) => void;
}

export interface AudioCaptureHandle {
  readonly engine: 'AudioWorklet' | 'ScriptProcessor';
  readonly sourceMode: AudioSourceMode;
  pause(): void;
  resume(): void;
  stop(): Promise<void>;
}

const WORKLET_PROCESSOR_CODE = `
class Pcm16kCaptureProcessor extends AudioWorkletProcessor {
  constructor(options) {
    super();
    this.targetRate = (options.processorOptions && options.processorOptions.targetRate) || 16000;
    this.paused = false;
    this.buffer = [];
    this.chunkTargetSamples = 2048; // ~128ms @ 16kHz
    this.port.onmessage = (event) => {
      if (event.data && event.data.type === 'pause') {
        this.paused = true;
        this.buffer = [];
      } else if (event.data && event.data.type === 'resume') {
        this.paused = false;
      }
    };
  }

  downsample(input, inputRate, targetRate) {
    if (inputRate === targetRate) return input;
    const ratio = inputRate / targetRate;
    const outLen = Math.max(1, Math.floor(input.length / ratio));
    const out = new Float32Array(outLen);
    let offsetOut = 0;
    let offsetIn = 0;
    while (offsetOut < outLen) {
      const nextIn = Math.min(input.length, Math.round((offsetOut + 1) * ratio));
      let sum = 0;
      let count = 0;
      for (let i = offsetIn; i < nextIn; i++) {
        sum += input[i];
        count++;
      }
      out[offsetOut] = count > 0 ? sum / count : 0;
      offsetOut++;
      offsetIn = nextIn;
    }
    return out;
  }

  process(inputs) {
    const input = inputs[0];
    if (!input || !input[0] || input[0].length === 0) {
      return true;
    }

    if (this.paused) {
      this.port.postMessage({ type: 'level', rms: 0 });
      return true;
    }

    const channel = input[0];
    let sqSum = 0;
    for (let i = 0; i < channel.length; i++) {
      sqSum += channel[i] * channel[i];
    }
    const rms = Math.sqrt(sqSum / channel.length);

    const resampled = this.downsample(channel, sampleRate, this.targetRate);
    for (let i = 0; i < resampled.length; i++) {
      this.buffer.push(resampled[i]);
    }

    if (this.buffer.length >= this.chunkTargetSamples) {
      const int16 = new Int16Array(this.buffer.length);
      for (let i = 0; i < this.buffer.length; i++) {
        const s = Math.max(-1, Math.min(1, this.buffer[i]));
        int16[i] = s < 0 ? Math.round(s * 0x8000) : Math.round(s * 0x7fff);
      }
      this.buffer = [];
      this.port.postMessage({ type: 'pcm', buffer: int16.buffer, rms }, [int16.buffer]);
    } else {
      this.port.postMessage({ type: 'level', rms });
    }

    return true;
  }
}

registerProcessor('pcm16k-capture-processor', Pcm16kCaptureProcessor);
`;

function int16BufferToBase64(buffer: ArrayBuffer): string {
  const bytes = new Uint8Array(buffer);
  let binary = '';
  const sliceSize = 0x8000;
  for (let i = 0; i < bytes.length; i += sliceSize) {
    const slice = bytes.subarray(i, i + sliceSize);
    binary += String.fromCharCode(...slice);
  }
  return btoa(binary);
}

function downsampleFloat32(
  buffer: Float32Array,
  inputSampleRate: number,
  targetSampleRate: number,
): Float32Array {
  if (inputSampleRate === targetSampleRate) return buffer;
  const ratio = inputSampleRate / targetSampleRate;
  const newLength = Math.max(1, Math.round(buffer.length / ratio));
  const result = new Float32Array(newLength);
  let offsetResult = 0;
  let offsetBuffer = 0;
  while (offsetResult < result.length) {
    const nextOffsetBuffer = Math.min(
      buffer.length,
      Math.round((offsetResult + 1) * ratio),
    );
    let accum = 0;
    let count = 0;
    for (let i = offsetBuffer; i < nextOffsetBuffer; i += 1) {
      accum += buffer[i];
      count += 1;
    }
    result[offsetResult] = count > 0 ? accum / count : 0;
    offsetResult += 1;
    offsetBuffer = nextOffsetBuffer;
  }
  return result;
}

function float32ToInt16Buffer(samples: Float32Array): ArrayBuffer {
  const int16 = new Int16Array(samples.length);
  for (let i = 0; i < samples.length; i += 1) {
    const clamped = Math.max(-1, Math.min(1, samples[i]));
    int16[i] = clamped < 0 ? Math.round(clamped * 0x8000) : Math.round(clamped * 0x7fff);
  }
  return int16.buffer;
}

function mapMediaError(err: unknown, sourceLabel: string): Error {
  if (err instanceof DOMException) {
    if (err.name === 'NotAllowedError' || err.name === 'PermissionDeniedError') {
      return new Error(
        `Permissão negada ou cancelada para ${sourceLabel}. Autorize o acesso no navegador (ou teste em uma aba dedicada HTTPS fora do preview) e tente novamente.`,
      );
    }
    if (err.name === 'NotFoundError' || err.name === 'DevicesNotFoundError') {
      return new Error(`Nenhum dispositivo de áudio encontrado para ${sourceLabel}.`);
    }
    if (err.name === 'NotReadableError' || err.name === 'TrackStartError') {
      return new Error(
        `Não foi possível ler o áudio de ${sourceLabel}. Verifique se outro aplicativo está bloqueando o dispositivo.`,
      );
    }
    if (err.name === 'SecurityError') {
      return new Error(
        `A política de segurança do contexto atual bloqueou ${sourceLabel}. Abra o aplicativo diretamente em HTTPS fora do iframe de preview.`,
      );
    }
  }
  if (err instanceof Error) return err;
  return new Error(`Falha desconhecida ao acessar ${sourceLabel}.`);
}

function stopStreamTracks(stream: MediaStream | null): void {
  if (!stream) return;
  for (const track of stream.getTracks()) {
    try {
      track.onended = null;
      track.stop();
    } catch {
      // Ignore track stop errors
    }
  }
}

export async function startAudioCapture(
  sourceMode: AudioSourceMode,
  callbacks: AudioCaptureCallbacks,
): Promise<AudioCaptureHandle> {
  if (!navigator.mediaDevices) {
    throw new Error(
      'API navigator.mediaDevices indisponível neste navegador. Acesse o aplicativo via HTTPS.',
    );
  }

  let micStream: MediaStream | null = null;
  let displayStream: MediaStream | null = null;

  try {
    if (sourceMode === 'mic' || sourceMode === 'both') {
      if (typeof navigator.mediaDevices.getUserMedia !== 'function') {
        throw new Error('Captura de microfone (getUserMedia) não suportada neste navegador.');
      }
      try {
        micStream = await navigator.mediaDevices.getUserMedia({
          audio: {
            channelCount: 1,
            echoCancellation: true,
            noiseSuppression: true,
            autoGainControl: true,
          },
          video: false,
        });
      } catch (err) {
        throw mapMediaError(err, 'o microfone');
      }

      if (micStream.getAudioTracks().length === 0) {
        throw new Error('O microfone selecionado não retornou nenhuma faixa de áudio.');
      }
    }

    if (sourceMode === 'tab' || sourceMode === 'both') {
      if (typeof navigator.mediaDevices.getDisplayMedia !== 'function') {
        throw new Error(
          'Compartilhamento de aba (getDisplayMedia) não suportado neste navegador. Teste em Chrome/Edge desktop via HTTPS fora do preview.',
        );
      }
      try {
        // video: true é exigido pela especificação para o seletor de aba,
        // mas NENHUM frame de vídeo é lido, renderizado ou transmitido.
        displayStream = await navigator.mediaDevices.getDisplayMedia({
          video: true,
          audio: {
            echoCancellation: true,
            noiseSuppression: true,
            autoGainControl: false,
          },
        });
      } catch (err) {
        throw mapMediaError(err, 'o compartilhamento de aba');
      }

      // Desabilita imediatamente faixas de vídeo para garantir zero captura visual
      // sem derrubar prematuramente a faixa de áudio da guia em Chromium.
      for (const vTrack of displayStream.getVideoTracks()) {
        vTrack.enabled = false;
      }

      if (displayStream.getAudioTracks().length === 0) {
        throw new Error(
          'Nenhuma faixa de áudio encontrada na aba compartilhada. Repita o compartilhamento marcando a opção "Compartilhar áudio da guia" (ou "Compartilhar áudio do sistema").',
        );
      }
    }
  } catch (err) {
    stopStreamTracks(micStream);
    stopStreamTracks(displayStream);
    throw err;
  }

  const AudioCtx =
    window.AudioContext ||
    (window as unknown as { webkitAudioContext: typeof AudioContext }).webkitAudioContext;
  const audioCtx = new AudioCtx({ sampleRate: 16000 });
  if (audioCtx.state === 'suspended') {
    await audioCtx.resume();
  }

  // Mixing graph (Web Audio API)
  const mixBus = audioCtx.createGain();
  mixBus.gain.value = 1.0;

  const compressor = audioCtx.createDynamicsCompressor();
  compressor.threshold.value = -18;
  compressor.knee.value = 12;
  compressor.ratio.value = 4;
  compressor.attack.value = 0.005;
  compressor.release.value = 0.12;

  // High-pass filter (~85 Hz) reduces low-frequency rumble & speaker bleed
  const highpass = audioCtx.createBiquadFilter();
  highpass.type = 'highpass';
  highpass.frequency.value = 85;

  mixBus.connect(highpass);
  highpass.connect(compressor);

  let micGain: GainNode | null = null;
  let tabAnalyser: AnalyserNode | null = null;
  let duckingTimer: number | null = null;
  const nodesToDisconnect: AudioNode[] = [mixBus, highpass, compressor];

  if (micStream) {
    const micOnlyStream = new MediaStream(micStream.getAudioTracks());
    const micSource = audioCtx.createMediaStreamSource(micOnlyStream);
    micGain = audioCtx.createGain();
    micGain.gain.value = sourceMode === 'both' ? 0.85 : 1.0;
    micSource.connect(micGain);
    micGain.connect(mixBus);
    nodesToDisconnect.push(micSource, micGain);

    for (const track of micStream.getAudioTracks()) {
      track.onended = () => {
        callbacks.onSourceEnded?.('mic', 'A faixa de áudio do microfone foi encerrada.');
      };
    }
  }

  if (displayStream) {
    // Extrai SOMENTE as faixas de áudio; vídeo nunca entra no grafo Web Audio
    const tabAudioOnlyStream = new MediaStream(displayStream.getAudioTracks());
    const tabSource = audioCtx.createMediaStreamSource(tabAudioOnlyStream);
    const tabGain = audioCtx.createGain();
    tabGain.gain.value = sourceMode === 'both' ? 0.85 : 1.0;
    tabSource.connect(tabGain);

    if (sourceMode === 'both') {
      // Medidor para ducking suave do microfone quando a aba está tocando alto (reduz eco/duplicação)
      tabAnalyser = audioCtx.createAnalyser();
      tabAnalyser.fftSize = 256;
      tabGain.connect(tabAnalyser);
      nodesToDisconnect.push(tabAnalyser);

      const timeDomain = new Float32Array(tabAnalyser.fftSize);
      duckingTimer = window.setInterval(() => {
        if (!tabAnalyser || !micGain || audioCtx.state !== 'running') return;
        tabAnalyser.getFloatTimeDomainData(timeDomain);
        let sq = 0;
        for (let i = 0; i < timeDomain.length; i += 1) {
          sq += timeDomain[i] * timeDomain[i];
        }
        const tabRms = Math.sqrt(sq / timeDomain.length);
        // Atenua suavemente o microfone de 0.85 para 0.35 se o áudio remoto estiver forte,
        // mantendo voz local audível e reduzindo retorno de alto-falante.
        const targetMicGain = tabRms > 0.06 ? 0.35 : 0.85;
        micGain.gain.setTargetAtTime(targetMicGain, audioCtx.currentTime, 0.06);
      }, 60);
    }

    tabGain.connect(mixBus);
    nodesToDisconnect.push(tabSource, tabGain);

    for (const track of displayStream.getAudioTracks()) {
      track.onended = () => {
        callbacks.onSourceEnded?.(
          'tab',
          'O compartilhamento de áudio da aba foi interrompido pelo usuário.',
        );
      };
    }
  }

  // Silent destination keeps processing active without producing acoustic feedback
  const silentGain = audioCtx.createGain();
  silentGain.gain.value = 0;
  silentGain.connect(audioCtx.destination);
  nodesToDisconnect.push(silentGain);

  let paused = false;
  let stopped = false;
  let workletNode: AudioWorkletNode | null = null;
  let workletBlobUrl: string | null = null;
  let scriptNode: ScriptProcessorNode | null = null;
  let engine: 'AudioWorklet' | 'ScriptProcessor' = 'ScriptProcessor';

  // Prefer AudioWorklet when available
  if (typeof AudioWorkletNode !== 'undefined' && audioCtx.audioWorklet) {
    try {
      const blob = new Blob([WORKLET_PROCESSOR_CODE], { type: 'application/javascript' });
      workletBlobUrl = URL.createObjectURL(blob);
      await audioCtx.audioWorklet.addModule(workletBlobUrl);

      workletNode = new AudioWorkletNode(audioCtx, 'pcm16k-capture-processor', {
        numberOfInputs: 1,
        numberOfOutputs: 1,
        channelCount: 1,
        processorOptions: { targetRate: 16000 },
      });

      workletNode.port.onmessage = (event: MessageEvent) => {
        if (stopped) return;
        const data = event.data as
          | { type: 'level'; rms: number }
          | { type: 'pcm'; buffer: ArrayBuffer; rms: number };
        if (!data) return;

        if (typeof data.rms === 'number') {
          // Perceptual boost clamped to [0, 1] for legible meter feedback while staying 0 on silence
          const normalized = paused ? 0 : Math.min(1, data.rms * 3.5);
          callbacks.onLevel(normalized);
        }

        if (data.type === 'pcm' && !paused && data.buffer) {
          callbacks.onChunkBase64(int16BufferToBase64(data.buffer));
        }
      };

      compressor.connect(workletNode);
      workletNode.connect(silentGain);
      nodesToDisconnect.push(workletNode);
      engine = 'AudioWorklet';
    } catch {
      if (workletBlobUrl) {
        URL.revokeObjectURL(workletBlobUrl);
        workletBlobUrl = null;
      }
      workletNode = null;
    }
  }

  // Compatible fallback to ScriptProcessorNode if AudioWorklet is blocked/unavailable
  if (!workletNode) {
    scriptNode = audioCtx.createScriptProcessor(4096, 1, 1);
    scriptNode.onaudioprocess = (event: AudioProcessingEvent) => {
      if (stopped) return;
      if (paused) {
        callbacks.onLevel(0);
        return;
      }
      const inputData = event.inputBuffer.getChannelData(0);
      let sq = 0;
      for (let i = 0; i < inputData.length; i += 1) {
        sq += inputData[i] * inputData[i];
      }
      const rms = Math.sqrt(sq / inputData.length);
      callbacks.onLevel(Math.min(1, rms * 3.5));

      const downsampled = downsampleFloat32(inputData, audioCtx.sampleRate, 16000);
      const pcmBuffer = float32ToInt16Buffer(downsampled);
      callbacks.onChunkBase64(int16BufferToBase64(pcmBuffer));
    };
    compressor.connect(scriptNode);
    scriptNode.connect(silentGain);
    nodesToDisconnect.push(scriptNode);
    engine = 'ScriptProcessor';
  }

  return {
    engine,
    sourceMode,
    pause() {
      paused = true;
      callbacks.onLevel(0);
      workletNode?.port.postMessage({ type: 'pause' });
    },
    resume() {
      paused = false;
      workletNode?.port.postMessage({ type: 'resume' });
    },
    async stop() {
      if (stopped) return;
      stopped = true;
      paused = true;
      callbacks.onLevel(0);

      if (duckingTimer !== null) {
        window.clearInterval(duckingTimer);
        duckingTimer = null;
      }

      if (workletNode) {
        workletNode.port.onmessage = null;
        try {
          workletNode.port.close();
        } catch {
          // Ignore
        }
      }

      if (scriptNode) {
        scriptNode.onaudioprocess = null;
      }

      for (const node of nodesToDisconnect) {
        try {
          node.disconnect();
        } catch {
          // Ignore disconnect errors
        }
      }

      if (workletBlobUrl) {
        URL.revokeObjectURL(workletBlobUrl);
        workletBlobUrl = null;
      }

      stopStreamTracks(micStream);
      stopStreamTracks(displayStream);
      micStream = null;
      displayStream = null;

      try {
        if (audioCtx.state !== 'closed') {
          await audioCtx.close();
        }
      } catch {
        // Ignore close errors
      }
    },
  };
}
