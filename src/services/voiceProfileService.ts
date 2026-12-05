import { createId, SpeakerVoiceProfile } from '../models/entities';
import { TranscriptionProviderId } from '../models/transcription';

export const VOICE_EMBEDDING_DIM = 20;
export const VOICE_MATCH_THRESHOLD = 0.86;

const MEL_BANDS = 16;
const FFT_SIZE = 512;
const HOP_SIZE = 256;
const MIN_VOICED_RMS = 0.012;
const MAX_FRAMES_PER_SEGMENT = 320; // limita CPU em trechos muito longos

function hzToMel(hz: number): number {
  return 2595 * Math.log10(1 + hz / 700);
}

function melToHz(mel: number): number {
  return 700 * (Math.pow(10, mel / 2595) - 1);
}

/** FFT radix-2 in-place para potências de 2 (512). */
function fftInPlace(re: Float32Array, im: Float32Array): void {
  const n = re.length;
  for (let i = 1, j = 0; i < n; i += 1) {
    let bit = n >> 1;
    for (; j & bit; bit >>= 1) {
      j ^= bit;
    }
    j ^= bit;
    if (i < j) {
      const tr = re[i];
      re[i] = re[j];
      re[j] = tr;
      const ti = im[i];
      im[i] = im[j];
      im[j] = ti;
    }
  }
  for (let len = 2; len <= n; len <<= 1) {
    const half = len >> 1;
    const angle = (-2 * Math.PI) / len;
    const wRe = Math.cos(angle);
    const wIm = Math.sin(angle);
    for (let i = 0; i < n; i += len) {
      let curRe = 1;
      let curIm = 0;
      for (let j = 0; j < half; j += 1) {
        const uRe = re[i + j];
        const uIm = im[i + j];
        const vRe = re[i + j + half] * curRe - im[i + j + half] * curIm;
        const vIm = re[i + j + half] * curIm + im[i + j + half] * curRe;
        re[i + j] = uRe + vRe;
        im[i + j] = uIm + vIm;
        re[i + j + half] = uRe - vRe;
        im[i + j + half] = uIm - vIm;
        const nextRe = curRe * wRe - curIm * wIm;
        curIm = curRe * wIm + curIm * wRe;
        curRe = nextRe;
      }
    }
  }
}

function buildMelBins(sampleRate: number): number[] {
  const lowMel = hzToMel(160);
  const highMel = hzToMel(Math.min(7600, sampleRate / 2));
  const bins: number[] = [];
  for (let i = 0; i < MEL_BANDS + 2; i += 1) {
    const mel = lowMel + ((highMel - lowMel) * i) / (MEL_BANDS + 1);
    const hz = melToHz(mel);
    const bin = Math.min(FFT_SIZE / 2, Math.max(1, Math.floor(((FFT_SIZE + 1) * hz) / sampleRate)));
    bins.push(bin);
  }
  return bins;
}

function estimatePitchHz(frame: Float32Array, sampleRate: number): number | null {
  const minLag = Math.max(8, Math.floor(sampleRate / 360));
  const maxLag = Math.min(frame.length - 1, Math.floor(sampleRate / 75));
  if (maxLag <= minLag) return null;

  let energy0 = 0;
  for (let i = 0; i < frame.length; i += 1) {
    energy0 += frame[i] * frame[i];
  }
  if (energy0 <= 1e-7) return null;

  let bestLag = -1;
  let bestCorr = 0.28; // exige periodicidade mínima de voz
  for (let lag = minLag; lag <= maxLag; lag += 1) {
    let sum = 0;
    const limit = frame.length - lag;
    for (let i = 0; i < limit; i += 1) {
      sum += frame[i] * frame[i + lag];
    }
    const norm = sum / energy0;
    if (norm > bestCorr) {
      bestCorr = norm;
      bestLag = lag;
    }
  }
  return bestLag > 0 ? sampleRate / bestLag : null;
}

function normalizeL2(vec: number[]): number[] | null {
  let normSq = 0;
  for (let i = 0; i < vec.length; i += 1) {
    const v = vec[i];
    if (!Number.isFinite(v)) return null;
    normSq += v * v;
  }
  if (normSq <= 1e-10) return null;
  const inv = 1 / Math.sqrt(normSq);
  return vec.map((v) => Math.round(v * inv * 100_000) / 100_000);
}

/**
 * Extrai assinatura acústica compacta (20 floats normalizados, irreversível, sem áudio bruto)
 * a partir de amostras PCM mono Float32.
 */
function computeSignatureFromSamples(
  samples: Float32Array,
  sampleRate: number,
  startSample: number,
  endSample: number,
  melBins: number[],
  hann: Float32Array,
): number[] | null {
  const safeStart = Math.max(0, Math.min(samples.length, Math.floor(startSample)));
  const safeEnd = Math.max(safeStart, Math.min(samples.length, Math.floor(endSample)));
  const length = safeEnd - safeStart;
  if (length < FFT_SIZE) return null;

  const totalFrames = Math.floor((length - FFT_SIZE) / HOP_SIZE) + 1;
  const frameStep = Math.max(1, Math.floor(totalFrames / MAX_FRAMES_PER_SEGMENT));

  const re = new Float32Array(FFT_SIZE);
  const im = new Float32Array(FFT_SIZE);
  const rawFrame = new Float32Array(FFT_SIZE);
  const melSums = new Float64Array(MEL_BANDS);
  const halfFft = FFT_SIZE / 2;

  let voicedFrames = 0;
  let centroidSum = 0;
  let zcrSum = 0;
  const pitches: number[] = [];

  for (let f = 0; f < totalFrames; f += frameStep) {
    const offset = safeStart + f * HOP_SIZE;
    let sumSq = 0;
    let zcr = 0;
    let prev = samples[offset];

    for (let i = 0; i < FFT_SIZE; i += 1) {
      const s = samples[offset + i];
      rawFrame[i] = s;
      sumSq += s * s;
      if ((s >= 0 && prev < 0) || (s < 0 && prev >= 0)) zcr += 1;
      prev = s;
      re[i] = s * hann[i];
      im[i] = 0;
    }

    const rms = Math.sqrt(sumSq / FFT_SIZE);
    if (rms < MIN_VOICED_RMS) continue;

    voicedFrames += 1;
    zcrSum += zcr / FFT_SIZE;

    fftInPlace(re, im);

    let magSum = 0;
    let weightedBinSum = 0;
    const power = new Float32Array(halfFft + 1);
    for (let k = 1; k <= halfFft; k += 1) {
      const p = re[k] * re[k] + im[k] * im[k];
      power[k] = p;
      const mag = Math.sqrt(p);
      magSum += mag;
      weightedBinSum += k * mag;
    }
    if (magSum > 1e-8) {
      centroidSum += weightedBinSum / magSum / halfFft;
    }

    // 16 bandas Mel em log-energia (subtraindo média do frame para invariância a volume)
    const frameMel = new Float64Array(MEL_BANDS);
    let frameMelMean = 0;
    for (let b = 0; b < MEL_BANDS; b += 1) {
      const left = melBins[b];
      const center = melBins[b + 1];
      const right = melBins[b + 2];
      let bandEnergy = 0;
      for (let k = left; k < center; k += 1) {
        const w = center > left ? (k - left) / (center - left) : 1;
        bandEnergy += power[k] * w;
      }
      for (let k = center; k <= right; k += 1) {
        const w = right > center ? (right - k) / (right - center) : 1;
        bandEnergy += power[k] * Math.max(0, w);
      }
      const logE = Math.log10(bandEnergy + 1e-9);
      frameMel[b] = logE;
      frameMelMean += logE;
    }
    frameMelMean /= MEL_BANDS;
    for (let b = 0; b < MEL_BANDS; b += 1) {
      melSums[b] += frameMel[b] - frameMelMean;
    }

    if (pitches.length < 80) {
      const f0 = estimatePitchHz(rawFrame, sampleRate);
      if (f0 !== null) pitches.push(f0);
    }
  }

  if (voicedFrames < 3) return null;

  const vector: number[] = [];
  for (let b = 0; b < MEL_BANDS; b += 1) {
    vector.push(melSums[b] / voicedFrames);
  }

  // Pitch F0 normalizado (peso moderado para distinguir vozes graves/agudas)
  let pitchMeanNorm = 0;
  let pitchStdNorm = 0;
  if (pitches.length > 0) {
    const meanHz = pitches.reduce((acc, v) => acc + v, 0) / pitches.length;
    const variance =
      pitches.reduce((acc, v) => acc + (v - meanHz) * (v - meanHz), 0) / pitches.length;
    pitchMeanNorm = ((meanHz - 180) / 120) * 1.4;
    pitchStdNorm = (Math.sqrt(variance) / 60) * 0.6;
  }
  vector.push(pitchMeanNorm);
  vector.push(pitchStdNorm);
  vector.push(((centroidSum / voicedFrames) - 0.2) * 1.2);
  vector.push(((zcrSum / voicedFrames) - 0.08) * 1.2);

  return normalizeL2(vector);
}

function averageSignatures(vectors: number[][]): number[] | null {
  if (vectors.length === 0) return null;
  const dim = vectors[0].length;
  if (dim !== VOICE_EMBEDDING_DIM) return null;
  const acc = new Array<number>(dim).fill(0);
  let valid = 0;
  for (const vec of vectors) {
    if (vec.length !== dim) continue;
    for (let i = 0; i < dim; i += 1) acc[i] += vec[i];
    valid += 1;
  }
  if (valid === 0) return null;
  return normalizeL2(acc.map((v) => v / valid));
}

export interface SegmentTimingInput {
  id: string;
  startMs?: number;
  endMs?: number;
  speakerId?: string;
}

/**
 * Decodifica o arquivo de áudio/vídeo estritamente em memória (Web Audio API)
 * e extrai uma assinatura acústica leve (20 floats) por trecho.
 * Retorna mapa vazio silenciosamente caso o codec não seja suportado pelo navegador.
 */
export async function extractSegmentVoiceSignaturesFromFile(
  file: File,
  segments: SegmentTimingInput[],
): Promise<Map<string, number[]>> {
  const result = new Map<string, number[]>();
  if (segments.length === 0) return result;
  if (typeof window === 'undefined') return result;

  const AudioCtx =
    window.AudioContext ||
    (window as unknown as { webkitAudioContext?: typeof AudioContext }).webkitAudioContext;
  if (!AudioCtx) return result;

  let ctx: AudioContext | null = null;
  try {
    const arrayBuffer = await file.arrayBuffer();
    ctx = new AudioCtx();
    const audioBuffer = await ctx.decodeAudioData(arrayBuffer.slice(0));
    const sampleRate = audioBuffer.sampleRate;
    const totalSamples = audioBuffer.length;
    if (totalSamples < FFT_SIZE) return result;

    // Mixdown para mono em memória
    const mono = new Float32Array(totalSamples);
    const channels = audioBuffer.numberOfChannels;
    for (let ch = 0; ch < channels; ch += 1) {
      const data = audioBuffer.getChannelData(ch);
      for (let i = 0; i < totalSamples; i += 1) {
        mono[i] += data[i] / channels;
      }
    }

    const melBins = buildMelBins(sampleRate);
    const hann = new Float32Array(FFT_SIZE);
    for (let i = 0; i < FFT_SIZE; i += 1) {
      hann[i] = 0.5 * (1 - Math.cos((2 * Math.PI * i) / (FFT_SIZE - 1)));
    }

    const perSegment = new Map<string, number[]>();
    const bySpeaker = new Map<string, number[][]>();
    let anyTimed = false;

    for (const seg of segments) {
      if (
        typeof seg.startMs === 'number' &&
        typeof seg.endMs === 'number' &&
        Number.isFinite(seg.startMs) &&
        Number.isFinite(seg.endMs) &&
        seg.endMs > seg.startMs
      ) {
        anyTimed = true;
        const s0 = (seg.startMs / 1000) * sampleRate;
        const s1 = (seg.endMs / 1000) * sampleRate;
        const sig = computeSignatureFromSamples(mono, sampleRate, s0, s1, melBins, hann);
        if (sig) {
          perSegment.set(seg.id, sig);
          if (seg.speakerId) {
            const list = bySpeaker.get(seg.speakerId) ?? [];
            list.push(sig);
            bySpeaker.set(seg.speakerId, list);
          }
        }
      }
    }

    if (anyTimed) {
      // Quando há diarização confiável (speakerId), usa o centroide do falante para maior estabilidade
      const speakerCentroids = new Map<string, number[]>();
      for (const [spk, list] of bySpeaker.entries()) {
        const centroid = averageSignatures(list);
        if (centroid) speakerCentroids.set(spk, centroid);
      }

      for (const seg of segments) {
        const spkCentroid = seg.speakerId ? speakerCentroids.get(seg.speakerId) : undefined;
        const own = perSegment.get(seg.id);
        const chosen = spkCentroid ?? own;
        if (chosen) result.set(seg.id, chosen);
      }
      return result;
    }

    // Sem timestamps por trecho (ex.: Gemini batch): extrai assinatura global do clipe
    const fullSig = computeSignatureFromSamples(mono, sampleRate, 0, totalSamples, melBins, hann);
    if (fullSig) {
      for (const seg of segments) {
        result.set(seg.id, fullSig);
      }
    }
    return result;
  } catch {
    // Alguns contêineres de vídeo (ex.: MKV) não decodificam no browser — falha silenciosa segura
    return result;
  } finally {
    if (ctx) {
      try {
        await ctx.close();
      } catch {
        // ignore
      }
    }
  }
}

export function cosineSimilarity(a: number[], b: number[]): number {
  if (a.length === 0 || a.length !== b.length) return 0;
  let dot = 0;
  let na = 0;
  let nb = 0;
  for (let i = 0; i < a.length; i += 1) {
    dot += a[i] * b[i];
    na += a[i] * a[i];
    nb += b[i] * b[i];
  }
  if (na <= 1e-10 || nb <= 1e-10) return 0;
  const raw = dot / (Math.sqrt(na) * Math.sqrt(nb));
  return Math.max(0, Math.min(1, raw));
}

export interface VoiceMatchCandidate {
  profile: SpeakerVoiceProfile;
  confidence: number; // 0..1
}

export function matchVoiceSignature(
  signature: number[] | undefined,
  profiles: SpeakerVoiceProfile[],
  threshold = VOICE_MATCH_THRESHOLD,
): VoiceMatchCandidate | null {
  if (!signature || signature.length !== VOICE_EMBEDDING_DIM || profiles.length === 0) {
    return null;
  }

  let best: VoiceMatchCandidate | null = null;
  for (const profile of profiles) {
    if (!Array.isArray(profile.embedding) || profile.embedding.length !== VOICE_EMBEDDING_DIM) {
      continue;
    }
    const score = cosineSimilarity(signature, profile.embedding);
    if (score >= threshold && (!best || score > best.confidence)) {
      best = { profile, confidence: score };
    }
  }
  return best;
}

export function normalizePersonKey(name: string, email?: string): string {
  const cleanEmail = (email || '').trim().toLowerCase();
  if (cleanEmail) return `email:${cleanEmail}`;
  return `name:${name
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '')
    .trim()
    .toLowerCase()}`;
}

export function findExistingVoiceProfile(
  profiles: SpeakerVoiceProfile[],
  personName: string,
  personEmail?: string,
): SpeakerVoiceProfile | null {
  const targetKey = normalizePersonKey(personName, personEmail);
  return (
    profiles.find((p) => normalizePersonKey(p.personName, p.personEmail) === targetKey) ??
    profiles.find(
      (p) => normalizePersonKey(p.personName) === normalizePersonKey(personName),
    ) ??
    null
  );
}

/**
 * Cria ou atualiza incrementalmente (média ponderada + renormalização L2)
 * o padrão acústico de um participante.
 */
export function buildUpdatedVoiceProfile(params: {
  existing: SpeakerVoiceProfile | null;
  personName: string;
  personEmail?: string;
  personRole?: string;
  personDepartment?: string;
  newSignatures: number[][];
  addedDurationSeconds: number;
  sourceProvider?: TranscriptionProviderId;
  meetingId: string | null;
  meetingTitle: string;
}): SpeakerVoiceProfile | null {
  const batchAvg = averageSignatures(params.newSignatures);
  if (!batchAvg) return null;

  const nowIso = new Date().toISOString();
  const safeDuration = Math.max(0, Math.round(params.addedDurationSeconds));

  if (!params.existing || params.existing.embedding.length !== VOICE_EMBEDDING_DIM) {
    return {
      id: params.existing?.id ?? createId(),
      personName: params.personName.trim(),
      personEmail: (params.personEmail ?? '').trim(),
      personRole: (params.personRole ?? '').trim(),
      personDepartment: (params.personDepartment ?? '').trim(),
      embedding: batchAvg,
      sampleCount: Math.max(1, params.newSignatures.length),
      totalDurationSeconds: safeDuration,
      ...(params.sourceProvider ? { sourceProvider: params.sourceProvider } : {}),
      lastMeetingId: params.meetingId,
      lastMeetingTitle: params.meetingTitle.trim(),
      createdAt: params.existing?.createdAt ?? nowIso,
      updatedAt: nowIso,
    };
  }

  const prevWeight = Math.min(20, Math.max(1, params.existing.sampleCount));
  const nextWeight = Math.min(5, Math.max(1, params.newSignatures.length));
  const combined = new Array<number>(VOICE_EMBEDDING_DIM);
  for (let i = 0; i < VOICE_EMBEDDING_DIM; i += 1) {
    combined[i] =
      (params.existing.embedding[i] * prevWeight + batchAvg[i] * nextWeight) /
      (prevWeight + nextWeight);
  }
  const normalized = normalizeL2(combined) ?? batchAvg;

  return {
    ...params.existing,
    personName: params.personName.trim() || params.existing.personName,
    personEmail: (params.personEmail ?? '').trim() || params.existing.personEmail,
    personRole: (params.personRole ?? '').trim() || params.existing.personRole,
    personDepartment: (params.personDepartment ?? '').trim() || params.existing.personDepartment,
    embedding: normalized,
    sampleCount: params.existing.sampleCount + Math.max(1, params.newSignatures.length),
    totalDurationSeconds: params.existing.totalDurationSeconds + safeDuration,
    ...(params.sourceProvider
      ? { sourceProvider: params.sourceProvider }
      : params.existing.sourceProvider
        ? { sourceProvider: params.existing.sourceProvider }
        : {}),
    lastMeetingId: params.meetingId ?? params.existing.lastMeetingId,
    lastMeetingTitle: params.meetingTitle.trim() || params.existing.lastMeetingTitle,
    updatedAt: nowIso,
  };
}
