import type { VoiceHit } from "./voice-trial";

// 烹饪模式语音指令：sherpa-onnx 关键词识别（WebAssembly），完全在本地运行。
// 模型首次使用时从 COS 下载并缓存到 Cache Storage，之后离线可用。
// 构建方式见 native/kws/build.sh。

export type VoiceCommand = "next" | "prev" | "pause" | "resume" | "reset" | "repeat" | "ingredients" | "close";

const KWS_BASE_URL = "https://cos.onmicrosoft.cn/cook/kws/v1/";
const KWS_FILES = [
  "sherpa-onnx-wasm-kws-main.js",
  "sherpa-onnx-wasm-kws-main.wasm",
  "sherpa-onnx-wasm-kws-main.data",
  "sherpa-onnx-kws.js",
] as const;
const CACHE_NAME = "vibe-cook-kws-v1";

// 关键词写成模型的拼音 token（由 pypinyin 按整词生成并逐个核对过 tokens.txt）。
// 「一」口语里会变调，三个声调都收；短词单独设触发门槛。
// 不收做饭时随口会说的词（好了、开始、回去、等等、调料…），避免误触发。
const KEYWORDS: Record<VoiceCommand, string[]> = {
  next: [
    "x ià y ī b ù :1.3 #0.17 @下一步",
    "x ià y í b ù :1.3 #0.17 @下一步",
    "x ià y ì b ù :1.3 #0.17 @下一步",
    "x ià y ī y è :1.3 #0.17 @下一页",
    "x ià y í y è :1.3 #0.17 @下一页",
    "x ià y ì y è :1.3 #0.17 @下一页",
    "x ià y ī g è :1.3 #0.17 @下一个",
    "x ià y í g è :1.3 #0.17 @下一个",
    "x ià y ì g è :1.3 #0.17 @下一个",
    "x ià y ī t iáo @下一条",
    "x ià y í t iáo @下一条",
    "x ià y ì t iáo @下一条",
    "x ià y ī x iàng @下一项",
    "x ià y í x iàng @下一项",
    "x ià y ì x iàng @下一项",
    "x ià y è #0.30 @下页",
    "h òu y ī b ù @后一步",
    "h òu y í b ù @后一步",
    "h òu y ì b ù @后一步",
    "h òu y ī y è @后一页",
    "h òu y í y è @后一页",
    "h òu y ì y è @后一页",
    "f ān y ī y è @翻一页",
    "f ān y í y è @翻一页",
    "f ān y ì y è @翻一页",
    "f ān y è :2.0 #0.18 @翻页",
    "f ān x ià y ī y è @翻下一页",
    "f ān x ià y í y è @翻下一页",
    "f ān x ià y ì y è @翻下一页",
    "w ǎng x ià #0.35 @往下",
    "x iàng x ià #0.35 @向下",
    "w ǎng h òu #0.30 @往后",
    "x iàng h òu #0.30 @向后",
    "w ǎng h òu f ān @往后翻",
  ],
  prev: [
    "sh àng y ī b ù :1.3 #0.17 @上一步",
    "sh àng y í b ù :1.3 #0.17 @上一步",
    "sh àng y ì b ù :1.3 #0.17 @上一步",
    "sh àng y ī y è @上一页",
    "sh àng y í y è @上一页",
    "sh àng y ì y è @上一页",
    "sh àng y ī g è @上一个",
    "sh àng y í g è @上一个",
    "sh àng y ì g è @上一个",
    "sh àng y ī t iáo @上一条",
    "sh àng y í t iáo @上一条",
    "sh àng y ì t iáo @上一条",
    "sh àng y ī x iàng @上一项",
    "sh àng y í x iàng @上一项",
    "sh àng y ì x iàng @上一项",
    "sh àng y è #0.30 @上页",
    "q ián y ī b ù @前一步",
    "q ián y í b ù @前一步",
    "q ián y ì b ù @前一步",
    "q ián y ī y è @前一页",
    "q ián y í y è @前一页",
    "q ián y ì y è @前一页",
    "x iàng q ián #0.30 @向前",
    "t uì h uí #0.30 @退回",
    "h òu t uì #0.30 @后退",
    "h uí d ào sh àng y ī b ù @回到上一步",
    "h uí d ào sh àng y í b ù @回到上一步",
    "h uí d ào sh àng y ì b ù @回到上一步",
    "f ǎn h uí sh àng y ī b ù @返回上一步",
    "f ǎn h uí sh àng y í b ù @返回上一步",
    "f ǎn h uí sh àng y ì b ù @返回上一步",
    "t uì y ī b ù @退一步",
    "t uì y í b ù @退一步",
    "t uì y ì b ù @退一步",
  ],
  pause: [
    "z àn t íng :1.5 #0.24 @暂停",
    "t íng y ī x ià @停一下",
    "t íng y í x ià @停一下",
    "t íng y ì x ià @停一下",
    "t íng x ià #0.30 @停下",
    "x iān t íng #0.30 @先停",
    "t íng zh ǐ #0.30 @停止",
    "d ěng y ī x ià @等一下",
    "d ěng y í x ià @等一下",
    "d ěng y ì x ià @等一下",
    "b ié d ú l e @别读了",
    "b ù y ào d ú l e @不要读了",
    "b ú y ào d ú l e @不要读了",
  ],
  resume: [
    "j ì x ù :1.5 #0.24 @继续",
    "k āi sh ǐ j ì sh í @开始计时",
    "j ì x ù j ì sh í @继续计时",
  ],
  reset: [
    "ch óng x īn j ì sh í :1.5 #0.17 @重新计时",
    "zh òng x īn j ì sh í :1.5 #0.17 @重新计时",
    "ch óng zh ì sh í j iān @重置时间",
    "zh òng zh ì sh í j iān @重置时间",
    "ch óng zh ì j ì sh í :1.5 #0.17 @重置计时",
    "zh òng zh ì j ì sh í :1.5 #0.17 @重置计时",
    "j ì sh í g uī l íng @计时归零",
    "sh í j iān g uī l íng @时间归零",
    "g uī l íng #0.30 @归零",
    "q īng l íng #0.30 @清零",
  ],
  repeat: [
    "z ài d ú y ī b iàn @再读一遍",
    "z ài d ú y í b iàn @再读一遍",
    "z ài d ú y ì b iàn @再读一遍",
    "z ài sh uō y ī b iàn @再说一遍",
    "z ài sh uō y í b iàn @再说一遍",
    "z ài sh uō y ì b iàn @再说一遍",
    "z ài n iàn y ī b iàn @再念一遍",
    "z ài n iàn y í b iàn @再念一遍",
    "z ài n iàn y ì b iàn @再念一遍",
    "ch óng d ú :1.5 #0.24 @重读",
    "zh òng d ú :1.5 #0.24 @重读",
    "ch óng f ù :1.5 #0.24 @重复",
    "zh òng f ù :1.5 #0.24 @重复",
    "z ài l ái y ī b iàn @再来一遍",
    "z ài l ái y í b iàn @再来一遍",
    "z ài l ái y ì b iàn @再来一遍",
    "m éi t īng q īng @没听清",
    "d ú y ī x ià @读一下",
    "d ú y í x ià @读一下",
    "d ú y ì x ià @读一下",
    "n iàn y ī x ià #0.33 @念一下",
    "n iàn y í x ià #0.33 @念一下",
    "n iàn y ì x ià #0.33 @念一下",
  ],
  ingredients: [
    "p èi l iào b iǎo :1.5 #0.17 @配料表",
    "p èi l iào :1.7 #0.17 @配料",
    "k àn p èi l iào @看配料",
    "k àn k àn p èi l iào @看看配料",
    "d ǎ k āi p èi l iào b iǎo @打开配料表",
    "p èi l iào q īng d ān @配料清单",
    // 麦克风降噪有时会削弱「配」字的送气音。
    "b èi l iào :1.7 #0.17 @备料",
    "y òng l iào #0.30 @用料",
    "y òng l iào b iǎo @用料表",
    "sh í c ái q īng d ān @食材清单",
    "sh í p ǔ :1.6 #0.20 @食谱",
    "c ài p ǔ :1.6 #0.20 @菜谱",
    "f àng d uō sh ǎo @放多少",
    "j iā d uō sh ǎo @加多少",
    "y ào f àng d uō sh ǎo @要放多少",
  ],
  close: [
    "g uān b ì #0.30 @关闭",
    "g uān d iào #0.30 @关掉",
    "sh ōu q ǐ #0.30 @收起",
    "sh ōu q ǐ l ái @收起来",
    "b ù k àn l e #0.30 @不看了",
    "b ú k àn l e #0.30 @不看了",
    "h ǎo d e g uān b ì @好的关闭",
    "t uì ch ū #0.30 @退出",
    "y ǐn c áng #0.30 @隐藏",
  ],
};
// 让「翻面」参与声学匹配，避免炒菜时说「把鸡蛋翻面」被强行匹配到「翻页」。
// 仅作为干扰词，既不展示给用户，也不映射到操作。
const NON_COMMANDS = ["f ān m iàn :2.1 #0.18 @翻面"];

const COMMAND_BY_LABEL = new Map(
  Object.entries(KEYWORDS).flatMap(([command, lines]) =>
    lines.map((line) => [line.split("@")[1], command as VoiceCommand] as const)
  )
);

// 每个指令的全部说法（去掉「一」的变调重复），开启语音控制时展示给用户
export const VOICE_PHRASES = Object.fromEntries(
  Object.entries(KEYWORDS).map(([command, lines]) => [command, [...new Set(lines.map((line) => line.split("@")[1]))]])
) as Record<VoiceCommand, string[]>;

export const VOICE_COMMAND_LABELS: Record<VoiceCommand, string> = {
  next: "下一步",
  prev: "上一步",
  pause: "暂停",
  resume: "继续",
  reset: "重新计时",
  repeat: "再读一遍",
  ingredients: "配料表",
  close: "关闭",
};

const SAMPLE_RATE = 16000;
const COOLDOWN_MS = 1200;

interface KwsStream {
  acceptWaveform(sampleRate: number, samples: Float32Array): void;
  free(): void;
}
interface Kws {
  createStream(): KwsStream;
  isReady(stream: KwsStream): boolean;
  decode(stream: KwsStream): void;
  reset(stream: KwsStream): void;
  getResult(stream: KwsStream): { keyword: string };
}
type KwsModule = Record<string, unknown>;

declare global {
  interface Window {
    Module?: KwsModule;
    createKws?: (module: KwsModule, config: unknown) => Kws;
  }
}

// ---------- 模型下载与缓存 ----------

const memoryFiles = new Map<string, Blob>(); // Cache Storage 不可用时（部分 WebView）退回内存

async function openCache() {
  try {
    return typeof caches === "undefined" ? null : await caches.open(CACHE_NAME);
  } catch {
    return null;
  }
}

export async function isVoiceModelReady(): Promise<boolean> {
  if (KWS_FILES.every((name) => memoryFiles.has(name))) return true;
  const cache = await openCache();
  if (!cache) return false;
  const hits = await Promise.all(KWS_FILES.map((name) => cache.match(KWS_BASE_URL + name)));
  return hits.every(Boolean);
}

export async function downloadVoiceModel(onProgress: (ratio: number) => void): Promise<void> {
  const cache = await openCache();
  const sizes = new Map<string, number>();
  const loaded = new Map<string, number>();
  const report = () => {
    const total = [...sizes.values()].reduce((a, b) => a + b, 0);
    const done = [...loaded.values()].reduce((a, b) => a + b, 0);
    if (total > 0) onProgress(Math.min(done / total, 1));
  };

  await Promise.all(
    KWS_FILES.map(async (name) => {
      const url = KWS_BASE_URL + name;
      if (cache && (await cache.match(url))) return;
      const res = await fetch(url);
      if (!res.ok || !res.body) throw new Error(`语音模型下载失败（${res.status}）`);
      sizes.set(name, Number(res.headers.get("content-length")) || 0);
      const reader = res.body.getReader();
      const chunks: BlobPart[] = [];
      let received = 0;
      for (;;) {
        const { done, value } = await reader.read();
        if (done) break;
        chunks.push(value);
        received += value.length;
        loaded.set(name, received);
        report();
      }
      const blob = new Blob(chunks, { type: res.headers.get("content-type") || "application/octet-stream" });
      if (cache) await cache.put(url, new Response(blob, { headers: { "Content-Type": blob.type } }));
      else memoryFiles.set(name, blob);
    })
  );
  onProgress(1);
}

async function readFile(name: string): Promise<Blob> {
  const memory = memoryFiles.get(name);
  if (memory) return memory;
  const cache = await openCache();
  const res = cache && (await cache.match(KWS_BASE_URL + name));
  if (!res) throw new Error("语音模型尚未下载");
  return res.blob();
}

// ---------- 加载 WASM 运行时（整页只加载一次） ----------

let spotterPromise: Promise<Kws> | null = null;

function loadScript(src: string) {
  return new Promise<void>((resolve, reject) => {
    const script = document.createElement("script");
    script.src = src;
    script.onload = () => resolve();
    script.onerror = () => reject(new Error("语音模型加载失败"));
    document.head.appendChild(script);
  });
}

// 离线复测直接使用当前客户端的词表和阈值。
export function keywordConfig() {
  const keywords = Object.values(KEYWORDS).flat().concat(NON_COMMANDS).join("\n");
  return {
    featConfig: { samplingRate: SAMPLE_RATE, featureDim: 80 },
    modelConfig: {
      transducer: {
        encoder: "./encoder-epoch-12-avg-2-chunk-16-left-64.int8.onnx",
        decoder: "./decoder-epoch-12-avg-2-chunk-16-left-64.onnx",
        joiner: "./joiner-epoch-12-avg-2-chunk-16-left-64.int8.onnx",
      },
      tokens: "./tokens.txt",
      provider: "cpu",
      modelType: "",
      numThreads: 1,
      debug: 0,
      modelingUnit: "cjkchar",
      bpeVocab: "",
    },
    // 多保留几条候选读音，并等词尾稳定后再触发，避免截取句中的短口令。
    maxActivePaths: 24,
    numTrailingBlanks: 4,
    keywordsScore: 1.0,
    keywordsThreshold: 0.20,
    keywords: "",
    keywordsBuf: keywords,
    keywordsBufSize: new TextEncoder().encode(keywords).length,
  };
}

function loadSpotter(): Promise<Kws> {
  spotterPromise ??= (async () => {
    const urls = new Map<string, string>();
    for (const name of KWS_FILES) {
      let blob = await readFile(name);
      if (name.endsWith(".wasm")) blob = new Blob([blob], { type: "application/wasm" });
      urls.set(name, URL.createObjectURL(blob));
    }
    await loadScript(urls.get("sherpa-onnx-kws.js")!);
    const runtimeReady = new Promise<void>((resolve) => {
      window.Module = {
        locateFile: (path: string) => urls.get(path) ?? path,
        onRuntimeInitialized: () => resolve(),
        print: () => {},
        printErr: () => {},
      };
    });
    await loadScript(urls.get("sherpa-onnx-wasm-kws-main.js")!);
    await runtimeReady;
    return window.createKws!(window.Module!, keywordConfig());
  })().catch((error) => {
    spotterPromise = null;
    throw error;
  });
  return spotterPromise;
}

// ---------- 麦克风监听 ----------

function downsample(input: Float32Array, fromRate: number): Float32Array {
  if (fromRate === SAMPLE_RATE) return input;
  const ratio = fromRate / SAMPLE_RATE;
  const output = new Float32Array(Math.floor(input.length / ratio));
  for (let i = 0; i < output.length; i++) {
    const start = Math.floor(i * ratio);
    const end = Math.min(Math.floor((i + 1) * ratio), input.length);
    let sum = 0;
    for (let j = start; j < end; j++) sum += input[j];
    output[i] = sum / Math.max(end - start, 1);
  }
  return output;
}

// Sherpa 的 reset 只重置关键词搜索。长时间连续监听时，上一句和锅铲声仍会
// 影响编码器。停顿后换一条新流，带上起音之前的 160ms，保留 sh / x / p。
const FRAME_MS = 10;
const FRAME = SAMPLE_RATE * FRAME_MS / 1000;
const PRE_ROLL = 160 / FRAME_MS;
const PAUSE = 520 / FRAME_MS;
const ACTIVE_ENERGY = FRAME * 0.006 ** 2;

export function createVoiceDecoder(spotter: Kws) {
  let stream = spotter.createStream();
  const history = new Float32Array(PRE_ROLL * FRAME);
  const frame = new Float32Array(FRAME);
  let filled = 0;
  let cursor = 0;
  let quiet = PAUSE;
  let elapsed = 0;
  let lastHit = -Infinity;
  const voiced = new Uint8Array(1000 / FRAME_MS);
  let voiceFrames = 0;

  function processFrame(spoken: string, hits: VoiceHit[]) {
    let energy = 0;
    let crossings = 0;
    for (let i = 0; i < FRAME; i++) {
      energy += frame[i] * frame[i];
      if (i && frame[i] * frame[i - 1] < 0) crossings++;
    }
    const active = energy > ACTIVE_ENERGY;
    if (active && quiet >= PAUSE) {
      stream.free();
      stream = spotter.createStream();
      stream.acceptWaveform(SAMPLE_RATE, history.subarray(cursor));
      if (cursor) stream.acceptWaveform(SAMPLE_RATE, history.subarray(0, cursor));
    }
    quiet = active ? 0 : quiet + 1;
    history.set(frame, cursor);
    cursor = (cursor + FRAME) % history.length;

    // 金属连续刮擦也会命中「继续」。仅对容易误触的短词检查最近一秒
    // 是否包含至少 60ms 过零率较低的有声帧，不用绝对音量筛掉整句。
    const index = elapsed % voiced.length;
    voiceFrames -= voiced[index];
    voiced[index] = Number(active && crossings < FRAME * 0.2);
    voiceFrames += voiced[index];
    elapsed++;
    stream.acceptWaveform(SAMPLE_RATE, frame);
    while (spotter.isReady(stream)) {
      spotter.decode(stream);
      const label = spotter.getResult(stream).keyword;
      if (!label) continue;
      spotter.reset(stream);
      const command = COMMAND_BY_LABEL.get(label);
      const noise = (label === "继续" || label === "等一下") && voiceFrames * FRAME_MS < 60;
      const echo = label === "备料" || label === "配料" ? /[配备]料/.test(spoken) : spoken.includes(label);
      const reason = !command || noise ? "ignored" : (elapsed - lastHit) * FRAME_MS < COOLDOWN_MS ? "cooldown"
        : echo ? "speech" : "trigger";
      hits.push({ command: command ?? null, heard: label, reason });
      if (reason === "trigger") lastHit = elapsed;
    }
  }

  return {
    push(samples: Float32Array, spoken = "") {
      const hits: VoiceHit[] = [];
      for (let i = 0; i < samples.length;) {
        const n = Math.min(FRAME - filled, samples.length - i);
        frame.set(samples.subarray(i, i + n), filled);
        i += n;
        filled += n;
        if (filled === FRAME) {
          processFrame(spoken, hits);
          filled = 0;
        }
      }
      return hits;
    },
    free() { stream.free(); },
  };
}

export interface VoiceListenerOptions {
  onFrame?: (samples: Float32Array, hits: VoiceHit[], speaking: boolean) => void;
  onCommand: (command: VoiceCommand, heard: string) => void;
  // App 自己正在朗读的文字；朗读内容里本来就有的指令词会被忽略，避免被自己的声音触发
  getSpokenText?: () => string;
}

export async function startVoiceListener({ onCommand, getSpokenText, onFrame }: VoiceListenerOptions): Promise<() => void> {
  if (!navigator.mediaDevices?.getUserMedia) throw new Error("当前环境不支持麦克风");
  const spotter = await loadSpotter();
  let media: MediaStream;
  try {
    media = await navigator.mediaDevices.getUserMedia({
      audio: { echoCancellation: true, noiseSuppression: true, autoGainControl: true },
    });
  } catch {
    throw new Error("无法使用麦克风，请在系统设置中允许访问");
  }

  const audioCtx = new AudioContext();
  const source = audioCtx.createMediaStreamSource(media);
  const processor = audioCtx.createScriptProcessor(4096, 1, 1);
  const mute = audioCtx.createGain();
  mute.gain.value = 0;
  const decoder = createVoiceDecoder(spotter);

  processor.onaudioprocess = (event) => {
    const samples = downsample(new Float32Array(event.inputBuffer.getChannelData(0)), audioCtx.sampleRate);
    const spoken = getSpokenText?.() ?? "";
    const hits = decoder.push(samples, spoken);
    for (const hit of hits) {
      if (hit.command && hit.reason === "trigger") onCommand(hit.command, hit.heard);
    }
    onFrame?.(samples, hits, Boolean(spoken));
  };
  source.connect(processor);
  processor.connect(mute);
  mute.connect(audioCtx.destination);
  await audioCtx.resume();

  return () => {
    processor.onaudioprocess = null;
    source.disconnect();
    processor.disconnect();
    mute.disconnect();
    media.getTracks().forEach((track) => track.stop());
    void audioCtx.close();
    decoder.free();
  };
}
