import { appFetch } from "@/lib/http";
import type { VoiceCommand } from "@/lib/voice-commands";

export interface VoiceHit {
  heard: string;
  command: VoiceCommand | null;
  reason: "trigger" | "cooldown" | "speech" | "ignored";
}

export type VoiceLabel = { expected: VoiceCommand | "noise"; attempt: "first" | "retry" | "unknown" };
export interface TrialClip {
  id: string;
  session: string;
  sequence: number;
  capturedAt: number;
  model: string;
  source: "activity" | "keyword" | "manual";
  speaking: boolean;
  hits: (VoiceHit & { offsetMs: number })[];
}
export type SavedClip = TrialClip & { durationMs: number; label: VoiceLabel | null };
export type TrialInfo = { clips: SavedClip[]; expires: number; limit: number };

const apiBase = process.env.NEXT_PUBLIC_API_URL || process.env.NEXT_PUBLIC_API_BASE || "http://localhost:8000/api/v1";

export async function trialRequest(code: string, method: string, id = "", body?: unknown) {
  const url = new URL(apiBase.replace(/\/$/, "") + "/voice-samples" + (id ? "/" + encodeURIComponent(id) : ""), location.origin);
  if (url.protocol !== "https:" && !["localhost", "127.0.0.1"].includes(url.hostname)) {
    throw new Error("上传样本需要 HTTPS");
  }
  if (!/^[\w-]{32}$/.test(code)) throw new Error("请输入有效的 32 位采集码");
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), 20000);
  try {
    const res = await appFetch(url.toString(), {
      method, cache: "no-store", credentials: "omit", redirect: "error", signal: controller.signal,
      headers: { Authorization: "Bearer " + code, "Content-Type": "application/json" },
      body: body === undefined ? undefined : JSON.stringify(body),
    });
    if (res.status === 401) throw new Error("采集码无效或已过期");
    if (res.status === 409) throw new Error("样本已满，请先清理");
    if (!res.ok) throw new Error("样本服务不可用（" + res.status + "）");
    return res;
  } finally {
    clearTimeout(timer);
  }
}

export function encodePCM(chunks: Float32Array[]) {
  const count = chunks.reduce((sum, frame) => sum + frame.length, 0);
  const bytes = new Uint8Array(count * 2);
  const data = new DataView(bytes.buffer);
  let index = 0;
  for (const frame of chunks) {
    for (const value of frame) {
      data.setInt16(index, Math.round(Math.max(-1, Math.min(1, value)) * 32767), true);
      index += 2;
    }
  }
  let raw = "";
  for (let i = 0; i < bytes.length; i += 8192) raw += String.fromCharCode(...bytes.subarray(i, i + 8192));
  return btoa(raw);
}

// 只在本次主动开启时创建。短时能量检测独立于关键词模型，没命中的声音也能留下。
// 以 16 kHz 采样点计时。保留词首，延迟截尾，给流式模型留出返回结果的时间。
const RATE = 16000;
const FRAME = RATE / 50;
type Frame = { samples: Float32Array; hits: VoiceHit[]; speaking: boolean };
export class VoiceSegmenter {
  private session = crypto.randomUUID();
  private sequence = 0;
  private history: Frame[] = [];
  private current: Frame[] = [];
  private tail = new Float32Array(0);
  private noise: number | undefined;
  private quiet = 0;
  private voiced = 0;
  private sustained = false;
  private matched = false;

  constructor(private readonly submit: (clip: TrialClip, pcm: string) => void) {}

  push(samples: Float32Array, hits: VoiceHit[], speaking: boolean) {
    const block = new Float32Array(this.tail.length + samples.length);
    block.set(this.tail);
    block.set(samples, this.tail.length);
    let i = 0;
    for (; i + FRAME <= block.length; i += FRAME) {
      this.process({ samples: block.slice(i, i + FRAME), speaking, hits: i + 2 * FRAME > block.length ? hits : [] });
    }
    this.tail = block.slice(i);
  }

  private process(frame: Frame) {
    const rms = Math.sqrt(frame.samples.reduce((s, x) => s + x * x, 0) / FRAME);
    // 按当前房间的底噪起步，避免打开油烟机时把稳定风声当作第一句。
    this.noise ??= rms;
    const active = rms > Math.max(0.003, this.noise * 1.8);
    this.noise += (Math.min(rms, Math.max(0.003, this.noise * 3)) - this.noise) * (rms < this.noise ? 0.08 : 0.012);
    this.quiet = active ? 0 : this.quiet + 1;
    if (this.quiet >= 20) this.sustained = false;
    if (this.current.length) this.current.push(frame);
    else if ((active && !this.sustained) || frame.hits.length) {
      // 低声口令可能只被关键词模型检出，此时从短缓存中取回词首。
      this.current = [...this.history.slice(active ? -18 : -90), frame];
    }
    this.history.push(frame);
    if (this.history.length > 200) this.history.shift();
    if (!this.current.length) return;
    if (active) this.voiced++;
    if (frame.hits.length) {
      this.matched = true;
      this.quiet = 0;
    }
    if (this.current.length >= 250) {
      // 连续的油烟机声或长对话不按固定时间切成连续录音。
      this.sustained = true;
      this.finish(true);
    } else if (this.quiet >= (this.matched ? 14 : 30)) {
      this.finish(false);
    }
  }

  private emit(frames: Frame[], source: TrialClip["source"]) {
    if (frames.length < 5) return;
    this.submit({
      id: crypto.randomUUID(), session: this.session, sequence: ++this.sequence,
      capturedAt: Date.now() - frames.length * 20, source, model: "kws-v1-0.1.13",
      speaking: frames.some(f => f.speaking),
      hits: frames.flatMap((f, i) => f.hits.map(hit => ({ ...hit, offsetMs: i * 20 }))).slice(0, 20),
    }, encodePCM(frames.map(f => f.samples)));
  }

  private finish(long: boolean) {
    if (this.matched || (!long && this.voiced >= 5)) {
      this.emit(this.current, this.matched ? "keyword" : "activity");
    }
    this.current = [];
    this.matched = false;
    this.voiced = 0;
    // 上一次的识别结果不能归到下一句。
    for (const frame of this.history) frame.hits = [];
  }

  manual() {
    if (this.history.length < 5) return;
    this.emit(this.history, "manual");
    this.current = [];
    this.history = [];
    this.matched = false;
    this.voiced = 0;
  }

  stop() {
    this.finish(false);
    this.history = [];
    this.tail = new Float32Array(0);
  }
}
