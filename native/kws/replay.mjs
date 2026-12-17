// Node 22: node --experimental-strip-types native/kws/replay.mjs <export-dir> [trusted-model-dir]
import { readFileSync } from "node:fs";
import { createRequire } from "node:module";
import { join, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { keywordConfig, VOICE_PHRASES } from "../../src/lib/voice-commands.ts";

if (!process.argv[2]) throw new Error("请指定含 manifest.json 的实测导出目录");
const folder = resolve(process.argv[2]);
const model = resolve(process.argv[3] || fileURLToPath(new URL("./dist", import.meta.url)));
const runtime = join(model, "sherpa-onnx-wasm-kws-main.js");
const require = createRequire(runtime);
const { createKws } = require("./sherpa-onnx-kws.js");
// Emscripten's non-modularized runtime reads a preconfigured Module variable on startup.
const initialize = new Function("Module", "require", "__dirname", "__filename", "module", readFileSync(runtime, "utf8"));
const wasm = await new Promise((ready, reject) => {
  const config = {
    locateFile: name => join(model, name),
    onRuntimeInitialized: () => ready(config),
    onAbort: reject,
    print: () => {},
  };
  initialize(config, require, model, runtime, { exports: {} });
});
const kws = createKws(wasm, keywordConfig());
if (!kws.handle) throw new Error("无法加载语音模型");
const dictionary = new Map(Object.entries(VOICE_PHRASES).flatMap(([key, list]) => list.map(word => [word, key])));

function replay(file) {
  if (!/^[0-9a-f-]+\.wav$/.test(file)) throw new Error("无效的样本文件名");
  const wav = readFileSync(join(folder, file));
  if (wav.toString("ascii", 36, 40) !== "data" || wav.readUInt32LE(24) !== 16000 ||
      wav.readUInt16LE(22) !== 1 || wav.readUInt16LE(34) !== 16) throw new Error("请使用服务器导出的 16 kHz WAV");
  const length = (wav.length - 44) / 2;
  const input = new Float32Array(length + 16000);
  for (let i = 0; i < length; i++) input[i] = wav.readInt16LE(44 + i * 2) / 32768;
  const stream = kws.createStream();
  try {
    stream.acceptWaveform(16000, input);
    while (kws.isReady(stream)) {
      kws.decode(stream);
      const { keyword } = kws.getResult(stream);
      if (!keyword) continue;
      if (dictionary.has(keyword)) return dictionary.get(keyword);
      kws.reset(stream);
    }
    return "noise";
  } finally {
    stream.free();
  }
}

const groups = new Map();
try {
  for (const clip of JSON.parse(readFileSync(join(folder, "manifest.json"), "utf8"))) {
    const { expected, attempt } = clip.label;
    const key = expected === "noise" ? "非口令" : expected + " / " + attempt;
    const row = groups.get(key) ?? { 样本数: 0, 现场正确: 0, 复测正确: 0, 复测漏听: 0, 复测错动: 0 };
    const live = clip.hits.find(hit => hit.reason === "trigger")?.command ?? "noise";
    const heard = replay(clip.file);
    row.样本数++;
    if (live === expected) row.现场正确++;
    if (heard === expected) row.复测正确++;
    else if (heard === "noise") row.复测漏听++;
    else row.复测错动++;
    groups.set(key, row);
  }
} finally {
  kws.free();
}
console.table(Object.fromEntries(groups));
console.log("现场统计含冷却与朗读过滤。复测只评估每段音频独立解码的第一个关键词动作。");
