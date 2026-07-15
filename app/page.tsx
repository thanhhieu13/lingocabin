"use client";

import {
  ArrowLeftRight,
  AudioLines,
  Check,
  ChevronDown,
  Clock3,
  Download,
  Ellipsis,
  FileDown,
  Headphones,
  History,
  Languages,
  ListChecks,
  LoaderCircle,
  Mic,
  Search,
  ShieldCheck,
  Sparkles,
  Square,
  Trash2,
  Volume2,
  VolumeX,
  X,
} from "lucide-react";
import { useCallback, useEffect, useMemo, useRef, useState } from "react";

type SessionStatus = "idle" | "requesting" | "live" | "processing" | "finished";

type LanguageOption = {
  code: string;
  speechCode: string;
  label: string;
  shortLabel: string;
  mark: string;
};

type TranscriptSegment = {
  id: string;
  source: string;
  translation: string;
  translating: boolean;
};

type MeetingActionItem = {
  task: string;
  owner: string;
  deadline: string;
};

type MeetingSummary = {
  title: string;
  overview: string;
  keyPoints: string[];
  decisions: string[];
  actionItems: MeetingActionItem[];
  risks: string[];
};

type SavedSession = {
  id: string;
  createdAt: string;
  duration: number;
  sourceCode: string;
  targetCode: string;
  sourceLabel: string;
  targetLabel: string;
  sourceText: string;
  targetText: string;
  summary?: MeetingSummary;
};

const LANGUAGES: LanguageOption[] = [
  { code: "vi", speechCode: "vi-VN", label: "Tiếng Việt", shortLabel: "VI", mark: "VĨ" },
  { code: "zh-TW", speechCode: "zh-TW", label: "Trung phồn thể", shortLabel: "ZH", mark: "中" },
  { code: "en", speechCode: "en-US", label: "English", shortLabel: "EN", mark: "EN" },
  { code: "ja", speechCode: "ja-JP", label: "Nhật Bản", shortLabel: "JA", mark: "あ" },
  { code: "ko", speechCode: "ko-KR", label: "Hàn Quốc", shortLabel: "KO", mark: "한" },
];

const STORAGE_KEY = "lingocabin-sessions-v1";

const makeId = () =>
  typeof crypto !== "undefined" && "randomUUID" in crypto
    ? crypto.randomUUID()
    : `${Date.now()}-${Math.random().toString(16).slice(2)}`;

const formatDuration = (seconds: number) => {
  const minutes = Math.floor(seconds / 60).toString().padStart(2, "0");
  const remaining = Math.floor(seconds % 60).toString().padStart(2, "0");
  return `${minutes}:${remaining}`;
};

const persistSessions = (sessions: SavedSession[]) => {
  try {
    localStorage.setItem(STORAGE_KEY, JSON.stringify(sessions.slice(0, 30)));
  } catch {
    // The live session still works when private browsing blocks storage.
  }
};

const mergeSamples = (chunks: Float32Array[], sampleCount: number) => {
  const merged = new Float32Array(sampleCount);
  let offset = 0;
  for (const chunk of chunks) {
    merged.set(chunk, offset);
    offset += chunk.length;
  }
  return merged;
};

const downsampleAudio = (input: Float32Array, inputRate: number, outputRate: number) => {
  if (inputRate === outputRate) return input;
  const ratio = inputRate / outputRate;
  const outputLength = Math.max(1, Math.round(input.length / ratio));
  const output = new Float32Array(outputLength);

  for (let index = 0; index < outputLength; index += 1) {
    const start = Math.floor(index * ratio);
    const end = Math.min(input.length, Math.floor((index + 1) * ratio));
    let total = 0;
    for (let cursor = start; cursor < end; cursor += 1) total += input[cursor];
    output[index] = total / Math.max(1, end - start);
  }
  return output;
};

const encodeWav = (samples: Float32Array, sampleRate: number) => {
  const buffer = new ArrayBuffer(44 + samples.length * 2);
  const view = new DataView(buffer);
  const writeString = (offset: number, value: string) => {
    for (let index = 0; index < value.length; index += 1) {
      view.setUint8(offset + index, value.charCodeAt(index));
    }
  };

  writeString(0, "RIFF");
  view.setUint32(4, 36 + samples.length * 2, true);
  writeString(8, "WAVE");
  writeString(12, "fmt ");
  view.setUint32(16, 16, true);
  view.setUint16(20, 1, true);
  view.setUint16(22, 1, true);
  view.setUint32(24, sampleRate, true);
  view.setUint32(28, sampleRate * 2, true);
  view.setUint16(32, 2, true);
  view.setUint16(34, 16, true);
  writeString(36, "data");
  view.setUint32(40, samples.length * 2, true);

  let offset = 44;
  for (const sample of samples) {
    const clamped = Math.max(-1, Math.min(1, sample));
    view.setInt16(offset, clamped < 0 ? clamped * 0x8000 : clamped * 0x7fff, true);
    offset += 2;
  }
  return new Blob([buffer], { type: "audio/wav" });
};

export default function Home() {
  const [sourceCode, setSourceCode] = useState("vi");
  const [targetCode, setTargetCode] = useState("zh-TW");
  const [status, setStatus] = useState<SessionStatus>("idle");
  const [segments, setSegments] = useState<TranscriptSegment[]>([]);
  const [elapsed, setElapsed] = useState(0);
  const [pendingChunks, setPendingChunks] = useState(0);
  const [processingMessage, setProcessingMessage] = useState("");
  const [autoSpeak, setAutoSpeak] = useState(true);
  const [errorMessage, setErrorMessage] = useState("");
  const [recordingUrl, setRecordingUrl] = useState("");
  const [recordingFileName, setRecordingFileName] = useState("phien-dich.webm");
  const [historyOpen, setHistoryOpen] = useState(false);
  const [historySearch, setHistorySearch] = useState("");
  const [sessions, setSessions] = useState<SavedSession[]>([]);
  const [meetingSummary, setMeetingSummary] = useState<MeetingSummary | null>(null);

  const recorderRef = useRef<MediaRecorder | null>(null);
  const streamRef = useRef<MediaStream | null>(null);
  const audioContextRef = useRef<AudioContext | null>(null);
  const audioSourceRef = useRef<MediaStreamAudioSourceNode | null>(null);
  const processorRef = useRef<ScriptProcessorNode | null>(null);
  const silentGainRef = useRef<GainNode | null>(null);
  const pcmChunksRef = useRef<Float32Array[]>([]);
  const pcmSampleCountRef = useRef(0);
  const inputSampleRateRef = useRef(48_000);
  const chunkHasVoiceRef = useRef(false);
  const lastVoiceAtRef = useRef(0);
  const audioChunksRef = useRef<Blob[]>([]);
  const recordingResolveRef = useRef<((blob: Blob | null) => void) | null>(null);
  const recordingPromiseRef = useRef<Promise<Blob | null>>(Promise.resolve(null));
  const recordingUrlRef = useRef("");
  const sttQueueRef = useRef<Promise<void>>(Promise.resolve());
  const translationQueueRef = useRef<Promise<void>>(Promise.resolve());
  const segmentsRef = useRef<TranscriptSegment[]>([]);
  const liveRef = useRef(false);
  const startedAtRef = useRef(0);
  const autoSpeakRef = useRef(true);
  const sourceRef = useRef(LANGUAGES[0]);
  const targetRef = useRef(LANGUAGES[1]);

  const source = useMemo(
    () => LANGUAGES.find((language) => language.code === sourceCode) ?? LANGUAGES[0],
    [sourceCode],
  );
  const target = useMemo(
    () => LANGUAGES.find((language) => language.code === targetCode) ?? LANGUAGES[1],
    [targetCode],
  );

  useEffect(() => {
    sourceRef.current = source;
    targetRef.current = target;
  }, [source, target]);

  useEffect(() => {
    autoSpeakRef.current = autoSpeak;
  }, [autoSpeak]);

  useEffect(() => {
    let savedSessions: SavedSession[] = [];
    try {
      const saved = JSON.parse(localStorage.getItem(STORAGE_KEY) ?? "[]") as SavedSession[];
      if (Array.isArray(saved)) savedSessions = saved;
    } catch {}
    const timeout = window.setTimeout(() => setSessions(savedSessions), 0);
    return () => window.clearTimeout(timeout);
  }, []);

  useEffect(() => {
    if (status !== "live") return;
    const timer = window.setInterval(() => {
      setElapsed(Math.max(0, Math.floor((Date.now() - startedAtRef.current) / 1000)));
    }, 1000);
    return () => window.clearInterval(timer);
  }, [status]);

  useEffect(() => {
    recordingUrlRef.current = recordingUrl;
  }, [recordingUrl]);

  useEffect(
    () => () => {
      liveRef.current = false;
      processorRef.current?.disconnect();
      audioSourceRef.current?.disconnect();
      silentGainRef.current?.disconnect();
      void audioContextRef.current?.close();
      streamRef.current?.getTracks().forEach((track) => track.stop());
      window.speechSynthesis?.cancel();
      if (recordingUrlRef.current) URL.revokeObjectURL(recordingUrlRef.current);
    },
    [],
  );

  const updateSegments = useCallback((next: TranscriptSegment[]) => {
    segmentsRef.current = next;
    setSegments(next);
  }, []);

  const speakTranslation = useCallback((text: string, language: LanguageOption) => {
    if (!autoSpeakRef.current || !("speechSynthesis" in window) || !text) return;
    const utterance = new SpeechSynthesisUtterance(text);
    utterance.lang = language.speechCode;
    utterance.rate = 0.98;
    utterance.pitch = 1;
    window.speechSynthesis.speak(utterance);
  }, []);

  const translateText = useCallback(async (text: string) => {
    const response = await fetch("/api/translate", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({
        text,
        source: sourceRef.current.code,
        target: targetRef.current.code,
      }),
    });

    if (!response.ok) throw new Error("translation_failed");
    const data = (await response.json()) as { translation?: string };
    if (!data.translation) throw new Error("translation_empty");
    return data.translation;
  }, []);

  const queueTranslation = useCallback(
    (sourceText: string) => {
      const id = makeId();
      const pending: TranscriptSegment = {
        id,
        source: sourceText,
        translation: "",
        translating: true,
      };
      updateSegments([...segmentsRef.current, pending]);

      translationQueueRef.current = translationQueueRef.current.then(async () => {
        try {
          const translated = await translateText(sourceText);
          const next = segmentsRef.current.map((segment) =>
            segment.id === id
              ? { ...segment, translation: translated, translating: false }
              : segment,
          );
          updateSegments(next);
          speakTranslation(translated, targetRef.current);
        } catch {
          const next = segmentsRef.current.map((segment) =>
            segment.id === id
              ? {
                  ...segment,
                  translation: "Chưa dịch được đoạn này. Vui lòng thử lại.",
                  translating: false,
                }
              : segment,
          );
          updateSegments(next);
          setErrorMessage("Kết nối dịch bị gián đoạn. Bản ghi âm vẫn đang tiếp tục.");
        }
      });
    },
    [speakTranslation, translateText, updateSegments],
  );

  const queueAudioChunk = useCallback(
    (audio: Blob) => {
      if (audio.size <= 44) return;
      setPendingChunks((current) => current + 1);

      sttQueueRef.current = sttQueueRef.current
        .then(async () => {
          const contextPrompt = segmentsRef.current.map((segment) => segment.source).join(" ").slice(-500);
          const formData = new FormData();
          formData.append("audio", audio, `meeting-${Date.now()}.wav`);
          formData.append("source", sourceRef.current.code);
          if (contextPrompt) formData.append("prompt", contextPrompt);

          const response = await fetch("/api/transcribe", { method: "POST", body: formData });
          const data = (await response.json().catch(() => ({}))) as { text?: string; error?: string };
          if (!response.ok) throw new Error(data.error || "transcription_failed");
          const text = data.text?.trim();
          if (text) queueTranslation(text);
        })
        .catch((error: unknown) => {
          const reason = error instanceof Error ? error.message : "transcription_failed";
          setErrorMessage(
            reason === "groq_not_configured"
              ? "Chưa cấu hình GROQ_API_KEY trên server. Bạn cần thêm key trên Vercel rồi deploy lại."
              : "Groq chưa phiên âm được một đoạn. Phiên ghi âm vẫn tiếp tục.",
          );
        })
        .finally(() => setPendingChunks((current) => Math.max(0, current - 1)));
    },
    [queueTranslation],
  );

  const flushPcmBuffer = useCallback(() => {
    const sampleCount = pcmSampleCountRef.current;
    const inputRate = inputSampleRateRef.current;
    const hasEnoughAudio = sampleCount >= inputRate * 0.45;
    const shouldSend = chunkHasVoiceRef.current && hasEnoughAudio;
    const chunks = pcmChunksRef.current;

    pcmChunksRef.current = [];
    pcmSampleCountRef.current = 0;
    chunkHasVoiceRef.current = false;
    lastVoiceAtRef.current = 0;

    if (!shouldSend) return;
    const merged = mergeSamples(chunks, sampleCount);
    const downsampled = downsampleAudio(merged, inputRate, 16_000);
    queueAudioChunk(encodeWav(downsampled, 16_000));
  }, [queueAudioChunk]);

  const summarizeMeeting = useCallback(async (transcript: string) => {
    const response = await fetch("/api/summarize", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ transcript, outputLanguage: "vi" }),
    });
    const data = (await response.json().catch(() => ({}))) as MeetingSummary & { error?: string };
    if (!response.ok) throw new Error(data.error || "summary_failed");
    return data;
  }, []);

  const startSession = useCallback(async () => {
    setErrorMessage("");
    setStatus("requesting");
    setElapsed(0);
    setPendingChunks(0);
    setProcessingMessage("");
    setMeetingSummary(null);
    updateSegments([]);
    sttQueueRef.current = Promise.resolve();
    translationQueueRef.current = Promise.resolve();
    window.speechSynthesis?.cancel();

    if (recordingUrl) {
      URL.revokeObjectURL(recordingUrl);
      setRecordingUrl("");
    }

    try {
      if (!("MediaRecorder" in window) || !navigator.mediaDevices?.getUserMedia) {
        throw new Error("recording_unsupported");
      }

      const AudioContextConstructor = window.AudioContext ??
        (window as typeof window & { webkitAudioContext?: typeof AudioContext }).webkitAudioContext;
      if (!AudioContextConstructor) throw new Error("audio_context_unsupported");
      const audioContext = new AudioContextConstructor();
      audioContextRef.current = audioContext;
      await audioContext.resume();

      const serverStatus = await fetch("/api/transcribe");
      const serverData = (await serverStatus.json().catch(() => ({}))) as { configured?: boolean };
      if (!serverData.configured) throw new Error("groq_not_configured");

      const stream = await navigator.mediaDevices.getUserMedia({
        audio: {
          echoCancellation: true,
          noiseSuppression: false,
          autoGainControl: true,
          channelCount: 1,
        },
      });
      streamRef.current = stream;

      const mimeCandidates = ["audio/mp4", "audio/webm;codecs=opus", "audio/webm"];
      const mimeType = mimeCandidates.find((candidate) => MediaRecorder.isTypeSupported(candidate));
      const recorder = mimeType
        ? new MediaRecorder(stream, { mimeType })
        : new MediaRecorder(stream);
      const extension = recorder.mimeType.includes("mp4") ? "m4a" : recorder.mimeType.includes("ogg") ? "ogg" : "webm";
      setRecordingFileName(`phien-hop-${new Date().toISOString().replaceAll(":", "-")}.${extension}`);
      audioChunksRef.current = [];
      recordingPromiseRef.current = new Promise((resolve) => {
        recordingResolveRef.current = resolve;
      });
      recorder.ondataavailable = (event) => {
        if (event.data.size > 0) audioChunksRef.current.push(event.data);
      };
      recorder.onstop = () => {
        const blob = audioChunksRef.current.length
          ? new Blob(audioChunksRef.current, { type: recorder.mimeType || "audio/webm" })
          : null;
        if (blob) setRecordingUrl(URL.createObjectURL(blob));
        recordingResolveRef.current?.(blob);
        recordingResolveRef.current = null;
      };
      recorderRef.current = recorder;

      inputSampleRateRef.current = audioContext.sampleRate;
      pcmChunksRef.current = [];
      pcmSampleCountRef.current = 0;
      chunkHasVoiceRef.current = false;
      lastVoiceAtRef.current = 0;

      const audioSource = audioContext.createMediaStreamSource(stream);
      const processor = audioContext.createScriptProcessor(4096, 1, 1);
      const silentGain = audioContext.createGain();
      silentGain.gain.value = 0;
      audioSource.connect(processor);
      processor.connect(silentGain);
      silentGain.connect(audioContext.destination);
      audioSourceRef.current = audioSource;
      processorRef.current = processor;
      silentGainRef.current = silentGain;

      startedAtRef.current = Date.now();
      liveRef.current = true;
      processor.onaudioprocess = (event) => {
        if (!liveRef.current) return;
        const input = event.inputBuffer.getChannelData(0);
        const copy = new Float32Array(input);
        let energy = 0;
        for (const sample of copy) energy += sample * sample;
        const rms = Math.sqrt(energy / copy.length);
        const now = Date.now();
        const hasVoice = rms >= 0.009;

        pcmChunksRef.current.push(copy);
        pcmSampleCountRef.current += copy.length;
        if (hasVoice) {
          chunkHasVoiceRef.current = true;
          lastVoiceAtRef.current = now;
        }

        const duration = pcmSampleCountRef.current / inputSampleRateRef.current;
        if (!chunkHasVoiceRef.current && duration >= 1) {
          pcmChunksRef.current = [copy];
          pcmSampleCountRef.current = copy.length;
          return;
        }

        const pausedAfterSentence = duration >= 4 && now - lastVoiceAtRef.current >= 850;
        if (pausedAfterSentence || duration >= 10) flushPcmBuffer();
      };

      recorder.start(1000);
      setStatus("live");
    } catch (error) {
      liveRef.current = false;
      processorRef.current?.disconnect();
      audioSourceRef.current?.disconnect();
      silentGainRef.current?.disconnect();
      void audioContextRef.current?.close();
      streamRef.current?.getTracks().forEach((track) => track.stop());
      streamRef.current = null;
      setStatus("idle");
      const reason = error instanceof Error ? error.message : "";
      if (reason === "groq_not_configured") {
        setErrorMessage("Chưa cấu hình GROQ_API_KEY trên Vercel. Hãy thêm key rồi deploy lại website.");
      } else if (reason === "recording_unsupported") {
        setErrorMessage("Thiết bị này chưa hỗ trợ ghi âm trên web.");
      } else {
        setErrorMessage("Không thể mở micro. Hãy kiểm tra quyền truy cập và thử lại.");
      }
    }
  }, [flushPcmBuffer, recordingUrl, updateSegments]);

  const finishSession = useCallback(async () => {
    if (!liveRef.current) return;
    liveRef.current = false;
    setStatus("processing");
    setProcessingMessage("Đang phiên âm đoạn cuối…");
    flushPcmBuffer();
    if (processorRef.current) processorRef.current.onaudioprocess = null;
    processorRef.current?.disconnect();
    audioSourceRef.current?.disconnect();
    silentGainRef.current?.disconnect();
    await audioContextRef.current?.close();
    if (recorderRef.current?.state !== "inactive") recorderRef.current?.stop();
    streamRef.current?.getTracks().forEach((track) => track.stop());
    streamRef.current = null;
    window.speechSynthesis?.cancel();

    await sttQueueRef.current;
    setProcessingMessage("Đang hoàn tất bản dịch…");
    await translationQueueRef.current;
    await Promise.race([
      recordingPromiseRef.current,
      new Promise<null>((resolve) => window.setTimeout(() => resolve(null), 4000)),
    ]);

    const duration = Math.max(1, Math.floor((Date.now() - startedAtRef.current) / 1000));
    const completedSegments = segmentsRef.current;
    const transcript = completedSegments.map((segment) => segment.source).join(" ");
    let summary: MeetingSummary | undefined;

    if (transcript) {
      setProcessingMessage("Groq AI đang tổng hợp biên bản và ý quan trọng…");
      try {
        summary = await summarizeMeeting(transcript);
        setMeetingSummary(summary);
      } catch (error) {
        const reason = error instanceof Error ? error.message : "summary_failed";
        setErrorMessage(
          reason === "groq_not_configured"
            ? "Chưa cấu hình GROQ_API_KEY nên chưa thể tổng hợp biên bản."
            : "Phiên âm đã lưu nhưng Groq chưa tổng hợp được biên bản.",
        );
      }
    } else {
      setErrorMessage("Chưa phát hiện được lời nói trong phiên này. Hãy đặt iPhone gần người nói hơn.");
    }

    if (completedSegments.length) {
      const saved: SavedSession = {
        id: makeId(),
        createdAt: new Date().toISOString(),
        duration,
        sourceCode: sourceRef.current.code,
        targetCode: targetRef.current.code,
        sourceLabel: sourceRef.current.label,
        targetLabel: targetRef.current.label,
        sourceText: transcript,
        targetText: completedSegments.map((segment) => segment.translation).join(" "),
        summary,
      };
      setSessions((current) => {
        const next = [saved, ...current].slice(0, 30);
        persistSessions(next);
        return next;
      });
    }
    setElapsed(duration);
    setProcessingMessage("");
    setStatus("finished");
  }, [flushPcmBuffer, summarizeMeeting]);

  const exportMinutes = (summary: MeetingSummary | undefined | null, transcript: string) => {
    if (!summary) return;
    const actions = summary.actionItems.length
      ? summary.actionItems.map((item) => `- ${item.task} — Phụ trách: ${item.owner}; Hạn: ${item.deadline}`).join("\n")
      : "- Chưa có";
    const markdown = `# ${summary.title}\n\n## Tóm tắt\n${summary.overview}\n\n## Ý quan trọng\n${summary.keyPoints.map((item) => `- ${item}`).join("\n") || "- Chưa có"}\n\n## Quyết định\n${summary.decisions.map((item) => `- ${item}`).join("\n") || "- Chưa có"}\n\n## Việc cần làm\n${actions}\n\n## Rủi ro / vấn đề còn mở\n${summary.risks.map((item) => `- ${item}`).join("\n") || "- Chưa có"}\n\n## Toàn bộ biên bản\n${transcript}\n`;
    const url = URL.createObjectURL(new Blob([markdown], { type: "text/markdown;charset=utf-8" }));
    const anchor = document.createElement("a");
    anchor.href = url;
    anchor.download = `bien-ban-${new Date().toISOString().slice(0, 10)}.md`;
    anchor.click();
    window.setTimeout(() => URL.revokeObjectURL(url), 500);
  };

  const swapLanguages = () => {
    if (status === "live" || status === "processing" || status === "requesting") return;
    setSourceCode(targetCode);
    setTargetCode(sourceCode);
  };

  const clearHistory = () => {
    setSessions([]);
    persistSessions([]);
  };

  const filteredSessions = sessions.filter((session) => {
    const needle = historySearch.trim().toLowerCase();
    if (!needle) return true;
    return `${session.sourceText} ${session.targetText}`.toLowerCase().includes(needle);
  });

  const isBusy = status === "requesting" || status === "processing";
  const hasTranscript = segments.length > 0;

  return (
    <main className="app-shell">
      <div className="ambient ambient-one" />
      <div className="ambient ambient-two" />

      <section className="app-card" aria-label="LingoCabin - Dịch cabin trực tiếp">
        <header className="topbar">
          <button className="brand-button" aria-label="LingoCabin">
            <span className="brand-mark"><Headphones size={25} strokeWidth={2.6} /></span>
            <span className="brand-name">lingo<span>cabin</span></span>
          </button>

          <div className="topbar-actions">
            <span className={`connection-pill ${status === "live" ? "is-live" : ""}`}>
              <span className="connection-dot" />
              {status === "live" ? "Đang dịch" : "Sẵn sàng"}
            </span>
            <button
              className="icon-button"
              aria-label="Mở lịch sử phiên dịch"
              onClick={() => setHistoryOpen(true)}
            >
              <Ellipsis size={25} />
            </button>
          </div>
        </header>

        <div className="content">
          <div className="heading-row">
            <div>
              <p className="eyebrow"><AudioLines size={16} /> PHIÊN DỊCH TRỰC TIẾP</p>
              <h1>Dịch cabin</h1>
              <p className="subtitle">Đặt iPhone giữa bàn, dịch liên tục và tự tổng hợp biên bản.</p>
            </div>
            {status === "live" && (
              <div className="live-timer" aria-label={`Thời gian ${formatDuration(elapsed)}`}>
                <span className="recording-dot" />
                {formatDuration(elapsed)}
              </div>
            )}
          </div>

          <div className="language-switcher">
            <label className="language-card">
              <span className="language-caption">NGƯỜI NÓI</span>
              <span className="language-main">
                <span className="language-mark source-mark">{source.mark}</span>
                <span>
                  <strong>{source.label}</strong>
                  <small>Nhận giọng nói</small>
                </span>
                <ChevronDown size={18} />
              </span>
              <select
                aria-label="Ngôn ngữ người nói"
                value={sourceCode}
                disabled={status === "live" || isBusy}
                onChange={(event) => {
                  const next = event.target.value;
                  setSourceCode(next);
                  if (next === targetCode) {
                    setTargetCode(next === "vi" ? "zh-TW" : "vi");
                  }
                }}
              >
                {LANGUAGES.map((language) => (
                  <option key={language.code} value={language.code}>{language.label}</option>
                ))}
              </select>
            </label>

            <button
              className="swap-button"
              aria-label="Đổi hai ngôn ngữ"
              onClick={swapLanguages}
              disabled={status === "live" || isBusy}
            >
              <ArrowLeftRight size={20} />
            </button>

            <label className="language-card target-language-card">
              <span className="language-caption">NGƯỜI NGHE</span>
              <span className="language-main">
                <span className="language-mark target-mark">{target.mark}</span>
                <span>
                  <strong>{target.label}</strong>
                  <small>Nghe bản dịch</small>
                </span>
                <ChevronDown size={18} />
              </span>
              <select
                aria-label="Ngôn ngữ người nghe"
                value={targetCode}
                disabled={status === "live" || isBusy}
                onChange={(event) => {
                  const next = event.target.value;
                  setTargetCode(next);
                  if (next === sourceCode) {
                    setSourceCode(next === "vi" ? "zh-TW" : "vi");
                  }
                }}
              >
                {LANGUAGES.map((language) => (
                  <option key={language.code} value={language.code}>{language.label}</option>
                ))}
              </select>
            </label>
          </div>

          <div className="utility-row">
            <button
              className={`speak-toggle ${autoSpeak ? "active" : ""}`}
              onClick={() => {
                setAutoSpeak((current) => !current);
                if (autoSpeak) window.speechSynthesis?.cancel();
              }}
              aria-pressed={autoSpeak}
            >
              {autoSpeak ? <Volume2 size={18} /> : <VolumeX size={18} />}
              Đọc bản dịch
              <span className="toggle-track"><span /></span>
            </button>
            <span className="privacy-note"><ShieldCheck size={16} /> Đoạn audio ngắn gửi Groq để phiên âm</span>
          </div>

          {status === "live" && (
            <div className="streaming-status" aria-live="polite">
              <span className="streaming-bars"><i /><i /><i /></span>
              <span>{pendingChunks > 0 ? `Groq đang xử lý ${pendingChunks} đoạn giọng nói` : "Micro phòng họp đang nghe liên tục"}</span>
            </div>
          )}

          {errorMessage && (
            <div className="notice" role="alert">
              <span>{errorMessage}</span>
              <button aria-label="Đóng thông báo" onClick={() => setErrorMessage("")}><X size={17} /></button>
            </div>
          )}

          <section className={`transcript-stage ${hasTranscript ? "has-content" : ""}`} aria-live="polite">
            {!hasTranscript ? (
              <div className="empty-state">
                <div className={`empty-orb ${status === "live" ? "listening" : ""}`}>
                  {status === "requesting" || status === "processing" ? (
                    <LoaderCircle className="spinner" size={38} />
                  ) : (
                    <Mic size={40} strokeWidth={2.1} />
                  )}
                  {status === "live" && <span className="pulse-ring" />}
                </div>
                <h2>
                  {status === "live"
                    ? "Mình đang lắng nghe…"
                    : status === "requesting"
                      ? "Đang mở micro…"
                      : status === "processing"
                        ? processingMessage || "Đang hoàn tất phiên…"
                        : status === "finished"
                          ? "Phiên dịch đã kết thúc"
                          : "Sẵn sàng phiên dịch đầu tiên"}
                </h2>
                <p>
                  {status === "live"
                    ? `Đặt iPhone gần những người nói ${source.label}; bản dịch sẽ xuất hiện sau mỗi nhịp nói.`
                    : "Cho phép micro, đặt iPhone giữa bàn và giữ màn hình mở trong suốt cuộc họp."}
                </p>
                {status === "idle" && (
                  <div className="how-it-works">
                    <span><span>1</span>Nói</span>
                    <i />
                    <span><span>2</span>Dịch</span>
                    <i />
                    <span><span>3</span>Biên bản</span>
                  </div>
                )}
              </div>
            ) : (
              <div className="transcript-grid">
                <article className="transcript-column source-column">
                  <header>
                    <span className="column-icon"><Mic size={17} /></span>
                    <div><small>LỜI GỐC</small><strong>{source.label}</strong></div>
                  </header>
                  <div className="transcript-copy">
                    {segments.map((segment) => <p key={segment.id}>{segment.source}</p>)}
                    {pendingChunks > 0 && <p className="interim">Groq đang chuyển giọng nói thành văn bản…</p>}
                  </div>
                </article>

                <article className="transcript-column target-column">
                  <header>
                    <span className="column-icon"><Languages size={17} /></span>
                    <div><small>BẢN DỊCH</small><strong>{target.label}</strong></div>
                    {autoSpeak && <Volume2 className="column-volume" size={17} />}
                  </header>
                  <div className="transcript-copy translated-copy">
                    {segments.map((segment) => (
                      <p key={segment.id} className={segment.translating ? "translating" : ""}>
                        {segment.translating ? <><span className="typing-dot" /><span className="typing-dot" /><span className="typing-dot" /></> : segment.translation}
                      </p>
                    ))}
                  </div>
                </article>
              </div>
            )}
          </section>

          {status === "finished" && meetingSummary && (
            <section className="summary-card" aria-label="Biên bản cuộc họp do Groq AI tổng hợp">
              <header className="summary-header">
                <div className="summary-title-wrap">
                  <span className="summary-mark"><Sparkles size={20} /></span>
                  <div><small>GROQ AI · BIÊN BẢN CUỘC HỌP</small><h2>{meetingSummary.title}</h2></div>
                </div>
                <button className="minutes-download" onClick={() => exportMinutes(meetingSummary, segmentsRef.current.map((segment) => segment.source).join(" "))}><FileDown size={18} /> Tải biên bản</button>
              </header>

              <p className="summary-overview">{meetingSummary.overview}</p>

              <div className="summary-grid">
                <article>
                  <h3><ListChecks size={17} /> Ý quan trọng</h3>
                  <ul>{meetingSummary.keyPoints.map((item) => <li key={item}>{item}</li>)}</ul>
                </article>
                <article>
                  <h3><Check size={17} /> Quyết định</h3>
                  <ul>{meetingSummary.decisions.length ? meetingSummary.decisions.map((item) => <li key={item}>{item}</li>) : <li>Chưa có quyết định rõ ràng.</li>}</ul>
                </article>
              </div>

              {meetingSummary.actionItems.length > 0 && (
                <div className="action-list">
                  <h3>Việc cần làm tiếp theo</h3>
                  {meetingSummary.actionItems.map((item, index) => (
                    <div className="action-row" key={`${item.task}-${index}`}>
                      <span>{index + 1}</span>
                      <strong>{item.task}</strong>
                      <small>{item.owner} · {item.deadline}</small>
                    </div>
                  ))}
                </div>
              )}
            </section>
          )}

          {status === "finished" && recordingUrl && (
            <div className="recording-result">
              <span className="result-check"><Check size={18} /></span>
              <div>
                <strong>Bản ghi âm đã sẵn sàng</strong>
                <small>{formatDuration(elapsed)} · Tải về iPhone để lưu lâu dài</small>
              </div>
              <a href={recordingUrl} download={recordingFileName} aria-label="Tải bản ghi âm">
                <Download size={20} />
              </a>
            </div>
          )}
        </div>

        <footer className={`bottom-dock ${status === "live" ? "dock-live" : ""}`}>
          {status === "live" ? (
            <>
              <div className="live-wave" aria-hidden="true">
                {[1, 2, 3, 4, 5].map((bar) => <span key={bar} />)}
              </div>
              <div className="live-copy"><strong>Đang ghi &amp; phiên dịch</strong><small>{source.shortLabel} → {target.shortLabel}{pendingChunks > 0 ? ` · ${pendingChunks} đoạn chờ` : " · Groq STT"}</small></div>
              <button className="stop-button" onClick={finishSession}><Square size={16} fill="currentColor" /> Kết thúc</button>
            </>
          ) : (
            <>
              <button className="history-button" onClick={() => setHistoryOpen(true)}>
                <History size={22} />
                <span>Lịch sử</span>
                {sessions.length > 0 && <small>{sessions.length}</small>}
              </button>
              <button
                className={`record-button ${status === "finished" ? "new-session" : ""}`}
                onClick={startSession}
                disabled={isBusy}
              >
                {isBusy ? <LoaderCircle className="spinner" size={25} /> : status === "finished" ? <AudioLines size={25} /> : <Mic size={26} />}
                <span>{status === "finished" ? "Phiên mới" : "Bắt đầu phiên dịch"}</span>
              </button>
            </>
          )}
        </footer>
      </section>

      {historyOpen && (
        <div className="drawer-layer" role="presentation" onMouseDown={(event) => {
          if (event.target === event.currentTarget) setHistoryOpen(false);
        }}>
          <aside className="history-drawer" aria-label="Lịch sử phiên dịch">
            <header>
              <div><span className="drawer-icon"><History size={20} /></span><div><small>BẢN GHI</small><h2>Lịch sử phiên</h2></div></div>
              <button className="icon-button" onClick={() => setHistoryOpen(false)} aria-label="Đóng lịch sử"><X size={22} /></button>
            </header>

            <label className="history-search">
              <Search size={19} />
              <input value={historySearch} onChange={(event) => setHistorySearch(event.target.value)} placeholder="Tìm trong bản dịch" />
            </label>

            <div className="history-list">
              {filteredSessions.length ? filteredSessions.map((session) => (
                <article className="history-card" key={session.id}>
                  <div className="history-card-top">
                    <span className="history-language">{session.sourceCode.toUpperCase()} <ArrowLeftRight size={13} /> {session.targetCode.toUpperCase()}</span>
                    <span><Clock3 size={14} /> {formatDuration(session.duration)}</span>
                  </div>
                  <p>{session.summary?.overview ?? session.sourceText}</p>
                  <p className="history-translation">{session.summary ? `${session.summary.keyPoints.length} ý quan trọng · ${session.summary.actionItems.length} việc cần làm` : session.targetText}</p>
                  <time>{new Intl.DateTimeFormat("vi-VN", { dateStyle: "medium", timeStyle: "short" }).format(new Date(session.createdAt))}</time>
                  <details className="history-details">
                    <summary>Xem biên bản đầy đủ</summary>
                    {session.summary && (
                      <>
                        <h4>Ý quan trọng</h4>
                        <ul>{session.summary.keyPoints.map((item) => <li key={item}>{item}</li>)}</ul>
                        {session.summary.actionItems.length > 0 && <><h4>Việc cần làm</h4><ul>{session.summary.actionItems.map((item, index) => <li key={`${item.task}-${index}`}>{item.task} — {item.owner} · {item.deadline}</li>)}</ul></>}
                        <button onClick={() => exportMinutes(session.summary, session.sourceText)}><FileDown size={15} /> Tải biên bản</button>
                      </>
                    )}
                    <h4>Toàn bộ lời cuộc họp</h4>
                    <p className="history-full-transcript">{session.sourceText}</p>
                  </details>
                </article>
              )) : (
                <div className="history-empty"><History size={34} /><strong>Chưa có phiên nào</strong><p>Các bản dịch đã hoàn tất sẽ xuất hiện tại đây.</p></div>
              )}
            </div>

            {sessions.length > 0 && <button className="clear-history" onClick={clearHistory}><Trash2 size={17} /> Xóa tất cả lịch sử</button>}
          </aside>
        </div>
      )}
    </main>
  );
}
