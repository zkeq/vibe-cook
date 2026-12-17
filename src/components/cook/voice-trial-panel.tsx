"use client";

import { useEffect, useImperativeHandle, useRef, useState, type Ref } from "react";
import { createPortal } from "react-dom";
import { VOICE_COMMAND_LABELS } from "@/lib/voice-commands";
import { VoiceSegmenter, trialRequest, type SavedClip, type TrialInfo, type VoiceHit, type VoiceLabel } from "@/lib/voice-trial";

const outcomes = { trigger: "已触发", cooldown: "冷却拦截", speech: "朗读过滤", ignored: "干扰词" };
const commands = { ...VOICE_COMMAND_LABELS, noise: "环境声 / 非口令" };
const attempts = { first: "第一遍", retry: "重复喊", unknown: "不确定" };
const action = "rounded-xl bg-primary px-4 py-2.5 text-sm font-bold text-white disabled:opacity-50";
const secondary = "rounded-xl border border-border bg-white px-3 py-2 text-sm font-bold disabled:opacity-50";
const errorText = (e: unknown) => e instanceof Error ? e.message : "请检查网络后重试";

export interface TrialHandle {
  open: () => void;
  push: (samples: Float32Array, hits: VoiceHit[], speaking: boolean) => void;
  stop: () => void;
}

function Review({ info, code, onRefresh }: { info: TrialInfo; code: string; onRefresh: () => void }) {
  const [onlyPending, setOnlyPending] = useState(true);
  const [selected, setSelected] = useState("");
  const [audio, setAudio] = useState("");
  const [label, setLabel] = useState<VoiceLabel | null>(null);
  const [attempt, setAttempt] = useState<VoiceLabel["attempt"]>("unknown");
  const [error, setError] = useState("");
  const [busy, setBusy] = useState(false);
  const pending = info.clips.filter(c => !c.label);
  const clips = onlyPending ? pending : info.clips;
  const clip = clips.find(c => c.id === selected);
  const first = info.clips.filter(c => c.label?.attempt === "first" && c.label.expected !== "noise");
  const correct = first.filter(c => c.hits.find(h => h.reason === "trigger")?.command === c.label?.expected);
  useEffect(() => () => { if (audio) URL.revokeObjectURL(audio); }, [audio]);

  async function run(fn: () => Promise<void>) {
    setBusy(true);
    setError("");
    try { await fn(); } catch (e) { setError(errorText(e)); } finally { setBusy(false); }
  }

  function select(item: SavedClip) {
    setSelected(item.id);
    setAudio("");
    setLabel(item.label);
    setAttempt(item.label?.attempt ?? "unknown");
    void run(async () => {
      const res = await trialRequest(code, "GET", item.id);
      setAudio(URL.createObjectURL(await res.blob()));
    });
  }

  function update(method: "PATCH" | "DELETE") {
    if (!clip) return;
    void run(async () => {
      await trialRequest(code, method, clip.id, method === "PATCH" && label
        ? { expected: label.expected, attempt: label.expected === "noise" ? "unknown" : attempt } : undefined);
      setAudio("");
      setSelected("");
      onRefresh();
    });
  }

  return <>
    <div className="flex items-center justify-between gap-2 text-sm font-bold">
      <span>待标注 {pending.length} / {info.clips.length}</span>
      <button disabled={busy} className="text-primary" onClick={() => { setOnlyPending(!onlyPending); setSelected(""); setAudio(""); }}>
        {onlyPending ? "查看全部" : "只看待标注"}
      </button>
    </div>
    {!!first.length && <p className="text-xs text-muted-foreground">已标为第一遍的口令中，{correct.length} / {first.length} 次触发了正确动作。</p>}
    {error && <p role="alert" className="text-sm text-red-600">{error}</p>}
    {clip && <div className="space-y-3 rounded-2xl bg-neutral-50 p-3">
      <p className="text-sm font-bold">第 {clip.sequence} 段 · {clip.hits.map(h => h.heard + "（" + outcomes[h.reason] + "）").join("、") || "未命中关键词"}</p>
      {audio && <audio key={audio} controls src={audio} className="w-full" />}
      <label className="block text-sm">当时想说什么？
        <select className="mt-1 block w-full rounded-lg border bg-white p-2" value={label?.expected ?? ""}
          onChange={e => setLabel(e.target.value ? { expected: e.target.value as VoiceLabel["expected"], attempt } : null)}>
          <option value="">选择实际意图</option>
          {Object.entries(commands).map(([id, text]) => <option value={id} key={id}>{text}</option>)}
        </select>
      </label>
      {label?.expected !== "noise" && <div className="flex flex-wrap gap-1.5">
        {(Object.keys(attempts) as (keyof typeof attempts)[]).map(key =>
          <button key={key} aria-pressed={attempt === key} className={attempt === key ? action : secondary}
            onClick={() => setAttempt(key)}>{attempts[key]}</button>)}
      </div>}
      <div className="flex justify-between">
        <button disabled={busy} className="text-sm text-red-600" onClick={() => { if (confirm("删除这段录音和标注？")) update("DELETE"); }}>删除此段</button>
        <button className={action} disabled={busy || !label} onClick={() => update("PATCH")}>保存标注</button>
      </div>
    </div>}
    <div className="max-h-56 divide-y overflow-y-auto">
      {!clips.length && <p className="py-3 text-sm text-muted-foreground">暂无{onlyPending ? "待标注" : ""}片段</p>}
      {clips.map(c => <button key={c.id} disabled={busy} className="block w-full py-3 text-left text-sm" onClick={() => select(c)}>
        <span className="block font-semibold">{c.hits.map(h => h.heard + " · " + outcomes[h.reason]).join("、") || "未命中关键词"}
          {c.label && " → " + commands[c.label.expected]}</span>
        <span className="text-xs text-muted-foreground">{new Date(c.capturedAt).toLocaleString()} · {(c.durationMs / 1000).toFixed(1)} 秒
          {c.speaking && " · 朗读中"}{c.source === "manual" && " · 手动补存"}</span>
      </button>)}
    </div>
  </>;
}

export function VoiceTrialPanel({ ref, listening, stopListening }: {
  ref: Ref<TrialHandle>; listening: boolean; stopListening: () => void;
}) {
  const [open, setOpen] = useState(false);
  const [active, setActive] = useState(false);
  const [code, setCode] = useState("");
  const [info, setInfo] = useState<TrialInfo | null>(null);
  const [error, setError] = useState("");
  const [busy, setBusy] = useState(false);
  const [count, setCount] = useState(0);
  const [pending, setPending] = useState(0);
  const [failed, setFailed] = useState(0);
  const capture = useRef<VoiceSegmenter | null>(null);
  const retries = useRef(new Map<string, () => Promise<void>>());
  const uploading = useRef(0);

  async function load() {
    setBusy(true);
    setError("");
    try {
      const data: TrialInfo = await (await trialRequest(code, "GET")).json();
      setInfo(data);
    } catch (e) { setError(errorText(e)); }
    finally { setBusy(false); }
  }

  function stop() {
    if (!capture.current) return;
    capture.current.stop();
    capture.current = null;
    setActive(false);
    setOpen(true);
    if (!uploading.current) void load();
  }

  useImperativeHandle(ref, () => ({
    push: (samples, hits, speaking) => {
      if (!document.hidden) capture.current?.push(samples, hits, speaking);
    },
    open: () => { setOpen(true); },
    stop,
  }));

  useEffect(() => () => {
    capture.current?.stop();
    capture.current = null;
  }, []);

  useEffect(() => {
    if (!active) return;
    const onHidden = () => { if (document.hidden) stopListening(); };
    document.addEventListener("visibilitychange", onHidden);
    window.addEventListener("pagehide", stopListening);
    return () => {
      document.removeEventListener("visibilitychange", onHidden);
      window.removeEventListener("pagehide", stopListening);
    };
  }, [active, stopListening]);

  function start() {
    if (!listening || !info || document.hidden || capture.current) return;
    if (!globalThis.crypto?.randomUUID) {
      setError("当前环境不支持安全采集，请使用新版浏览器并通过 HTTPS 访问");
      return;
    }
    setError("");
    setCount(0);
    capture.current = new VoiceSegmenter((clip, pcm) => {
      const upload = async () => {
        uploading.current++;
        setPending(uploading.current);
        try {
          const { id, ...meta } = clip;
          const saved = await (await trialRequest(code, "PUT", id, { ...meta, pcm })).json();
          if (saved.id !== id) throw new Error("样本未确认");
          retries.current.delete(id);
          setCount(n => n + 1);
        } catch (e) {
          retries.current.set(clip.id, upload);
          setError(errorText(e));
        } finally {
          setFailed(retries.current.size);
          setPending(--uploading.current);
          if (!capture.current && !uploading.current) void load();
          if (capture.current && retries.current.size >= 5) stopListening();
        }
      };
      void upload();
    });
    setActive(true);
    setOpen(false);
  }

  if (typeof document === "undefined") return null;
  return createPortal(<>
    {active && <div className="fixed inset-x-0 top-[calc(3.75rem+env(safe-area-inset-top))] z-[110] mx-auto flex w-fit max-w-[96vw] items-center gap-3 rounded-full bg-neutral-900 px-4 py-2.5 text-xs font-semibold text-white shadow-lg">
      <span><span className="text-rose-400">● </span>采集中 · 已传 {count}{failed > 0 && " · 失败 " + failed}</span>
      <button onClick={() => capture.current?.manual()} className="underline">补存前 4 秒</button>
      <button onClick={stopListening} className="text-rose-300">停止</button>
    </div>}
    {open && <div className="fixed inset-0 z-[120] flex items-end justify-center bg-black/40 p-3 sm:items-center">
      <section role="dialog" aria-modal="true" aria-label="厨房语音实测" className="max-h-[88dvh] w-full max-w-lg space-y-3 overflow-y-auto rounded-3xl bg-white p-5 pb-[max(1.25rem,env(safe-area-inset-bottom))] text-foreground shadow-xl">
        <div className="flex items-center justify-between">
          <h2 className="text-lg font-black">厨房语音实测</h2>
          <button disabled={busy || pending > 0} className={secondary} onClick={() => {
            if (failed && !confirm("关闭将丢弃未上传的片段，确定关闭？")) return;
            retries.current.clear(); setFailed(0); setOpen(false); setInfo(null); setCode(""); setError("");
          }}>关闭</button>
        </div>
        {error && <p role="alert" className="text-sm text-red-600">{error}</p>}
        {!info ? <>
          <p className="text-sm leading-6">日常语音控制只在本机运行。用个人采集码进入，可查看历史样本。只有明确开启本次采集才会上传。</p>
          <input aria-label="个人采集码" type="password" autoComplete="off" disabled={busy} placeholder="输入个人采集码" value={code} onChange={e => setCode(e.target.value.trim())} className="w-full rounded-xl border p-3 text-base" />
          <button disabled={busy || !code} className={action} onClick={() => void load()}>验证采集码</button>
        </> : <>
          <p className="text-xs leading-5 text-muted-foreground">仅供语音识别调试，服务器保存至 {new Date(info.expires * 1000).toLocaleString()}，最多 {info.limit} 段。持码人可回听、标注或删除。请勿分享采集码。</p>
          {pending > 0 && <p className="text-sm">正在上传 {pending} 段，请稍候…</p>}
          {!!failed && <button className={secondary} disabled={pending > 0 || busy} onClick={() => {
            setError(""); for (const retry of retries.current.values()) void retry();
          }}>重试 {failed} 段未上传录音</button>}
          {listening ? <>
            <p className="rounded-xl bg-orange-50 p-3 text-sm leading-6">开启后把疑似说话的短音频（每段最多 5 秒）、识别结果和时间自动上传到灵感厨房服务器，包括未命中的声音，也可能录到旁人。请先征得在场者同意。关闭麦克风、离开烹饪页或切到后台即停止采集。</p>
            <button className={action} disabled={busy || info.clips.length >= info.limit} onClick={start}>同意并开启本次采集</button>
            <button className={secondary} onClick={stopListening}>关麦回听</button>
          </> : !pending && !busy && <>
            <Review info={info} code={code} onRefresh={() => void load()} />
            <button className="text-xs text-red-600" onClick={async () => {
              if (!confirm("立即删除此码的全部样本、标注并作废采集码？")) return;
              setBusy(true);
              try {
                await trialRequest(code, "DELETE");
                retries.current.clear(); setFailed(0); setInfo(null); setCode(""); setError("");
              } catch (e) { setError(errorText(e)); } finally { setBusy(false); }
            }}>清空样本并结束实测</button>
          </>}
        </>}
      </section>
    </div>}
  </>, document.body);
}
