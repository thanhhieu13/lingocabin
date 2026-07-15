"use client";

import {
  ArrowLeftRight,
  AudioLines,
  Check,
  ChevronDown,
  Clock3,
  Download,
  Ellipsis,
  Headphones,
  History,
  Languages,
  LoaderCircle,
  Mic,
  Search,
  ShieldCheck,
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
};

interface SpeechRecognitionAlternativeLike {
  transcript: string;
}

interface SpeechRecognitionResultLike {
  isFinal: boolean;
  [index: number]: SpeechRecognitionAlternativeLike;
}

interface SpeechRecognitionEventLike {
  resultIndex: number;
  results: {
    length: number;
    [index: number]: SpeechRecognitionResultLike;
  };
}

interface SpeechRecognitionErrorLike {
  error: string;
}

interface SpeechRecognitionLike {
  lang: string;
  continuous: boolean;
  interimResults: boolean;
  onresult: ((event: SpeechRecognitionEventLike) => void) | null;
  onerror: ((event: SpeechRecognitionErrorLike) => void) | null;
  onend: (() => void) | null;
  start: () => void;
  stop: () => void;
}

type SpeechRecognitionConstructor = new () => SpeechRecognitionLike;

declare global {
  interface Window {
    SpeechRecognition?: SpeechRecognitionConstructor;
    webkitSpeechRecognition?: SpeechRecognitionConstructor;
  }
}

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

export default function Home() {
  const [sourceCode, setSourceCode] = useState("vi");
  const [targetCode, setTargetCode] = useState("zh-TW");
  const [status, setStatus] = useState<SessionStatus>("idle");
  const [segments, setSegments] = useState<TranscriptSegment[]>([]);
  const [interimText, setInterimText] = useState("");
  const [elapsed, setElapsed] = useState(0);
  const [autoSpeak, setAutoSpeak] = useState(true);
  const [errorMessage, setErrorMessage] = useState("");
  const [recordingUrl, setRecordingUrl] = useState("");
  const [recordingFileName, setRecordingFileName] = useState("phien-dich.webm");
  const [historyOpen, setHistoryOpen] = useState(false);
  const [historySearch, setHistorySearch] = useState("");
  const [sessions, setSessions] = useState<SavedSession[]>([]);

  const recognitionRef = useRef<SpeechRecognitionLike | null>(null);
  const recorderRef = useRef<MediaRecorder | null>(null);
  const streamRef = useRef<MediaStream | null>(null);
  const audioChunksRef = useRef<Blob[]>([]);
  const recordingResolveRef = useRef<((blob: Blob | null) => void) | null>(null);
  const recordingPromiseRef = useRef<Promise<Blob | null>>(Promise.resolve(null));
  const recordingUrlRef = useRef("");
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
      recognitionRef.current?.stop();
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

  const startSession = useCallback(async () => {
    setErrorMessage("");
    setStatus("requesting");
    setElapsed(0);
    setInterimText("");
    setRecordingFileName(`phien-dich-${new Date().toISOString().replaceAll(":", "-")}.webm`);
    updateSegments([]);
    translationQueueRef.current = Promise.resolve();
    window.speechSynthesis?.cancel();

    if (recordingUrl) {
      URL.revokeObjectURL(recordingUrl);
      setRecordingUrl("");
    }

    try {
      const Recognition = window.SpeechRecognition ?? window.webkitSpeechRecognition;
      if (!Recognition) {
        throw new Error("speech_recognition_unsupported");
      }
      if (!("MediaRecorder" in window) || !navigator.mediaDevices?.getUserMedia) {
        throw new Error("recording_unsupported");
      }

      const stream = await navigator.mediaDevices.getUserMedia({
        audio: {
          echoCancellation: true,
          noiseSuppression: true,
          autoGainControl: true,
        },
      });
      streamRef.current = stream;

      const mimeCandidates = ["audio/webm;codecs=opus", "audio/mp4", "audio/webm"];
      const mimeType = mimeCandidates.find((candidate) => MediaRecorder.isTypeSupported(candidate));
      const recorder = mimeType
        ? new MediaRecorder(stream, { mimeType })
        : new MediaRecorder(stream);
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

      const recognition = new Recognition();
      recognition.lang = sourceRef.current.speechCode;
      recognition.continuous = true;
      recognition.interimResults = true;
      recognition.onresult = (event) => {
        let interim = "";
        const completed: string[] = [];
        for (let index = event.resultIndex; index < event.results.length; index += 1) {
          const phrase = event.results[index][0]?.transcript?.trim();
          if (!phrase) continue;
          if (event.results[index].isFinal) completed.push(phrase);
          else interim += `${phrase} `;
        }
        setInterimText(interim.trim());
        if (completed.length) queueTranslation(completed.join(" "));
      };
      recognition.onerror = (event) => {
        if (["aborted", "no-speech"].includes(event.error)) return;
        setErrorMessage(
          event.error === "not-allowed"
            ? "Hãy cho phép truy cập micro để bắt đầu phiên dịch."
            : "Mình chưa nghe rõ. Hãy kiểm tra micro và thử lại.",
        );
      };
      recognition.onend = () => {
        if (!liveRef.current) return;
        window.setTimeout(() => {
          try {
            recognition.start();
          } catch {
            // The browser may still be closing the previous recognition cycle.
          }
        }, 250);
      };
      recognitionRef.current = recognition;

      startedAtRef.current = Date.now();
      liveRef.current = true;
      recorder.start(500);
      recognition.start();
      setStatus("live");
    } catch (error) {
      liveRef.current = false;
      streamRef.current?.getTracks().forEach((track) => track.stop());
      streamRef.current = null;
      setStatus("idle");
      const reason = error instanceof Error ? error.message : "";
      if (reason === "speech_recognition_unsupported") {
        setErrorMessage("Trình duyệt này chưa hỗ trợ nhận giọng nói trực tiếp. Hãy mở bằng Chrome hoặc Edge.");
      } else if (reason === "recording_unsupported") {
        setErrorMessage("Thiết bị này chưa hỗ trợ ghi âm trên web.");
      } else {
        setErrorMessage("Không thể mở micro. Hãy kiểm tra quyền truy cập và thử lại.");
      }
    }
  }, [queueTranslation, recordingUrl, updateSegments]);

  const finishSession = useCallback(async () => {
    if (!liveRef.current) return;
    liveRef.current = false;
    setStatus("processing");
    setInterimText("");
    recognitionRef.current?.stop();
    if (recorderRef.current?.state !== "inactive") recorderRef.current?.stop();
    streamRef.current?.getTracks().forEach((track) => track.stop());
    streamRef.current = null;
    window.speechSynthesis?.cancel();

    await translationQueueRef.current;
    await Promise.race([
      recordingPromiseRef.current,
      new Promise<null>((resolve) => window.setTimeout(() => resolve(null), 1800)),
    ]);

    const duration = Math.max(1, Math.floor((Date.now() - startedAtRef.current) / 1000));
    const completedSegments = segmentsRef.current;
    if (completedSegments.length) {
      const saved: SavedSession = {
        id: makeId(),
        createdAt: new Date().toISOString(),
        duration,
        sourceCode: sourceRef.current.code,
        targetCode: targetRef.current.code,
        sourceLabel: sourceRef.current.label,
        targetLabel: targetRef.current.label,
        sourceText: completedSegments.map((segment) => segment.source).join(" "),
        targetText: completedSegments.map((segment) => segment.translation).join(" "),
      };
      setSessions((current) => {
        const next = [saved, ...current].slice(0, 30);
        persistSessions(next);
        return next;
      });
    }
    setElapsed(duration);
    setStatus("finished");
  }, []);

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
  const hasTranscript = segments.length > 0 || Boolean(interimText);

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
              <p className="subtitle">Nói tự nhiên, nghe bản dịch gần như tức thì.</p>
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
            <span className="privacy-note"><ShieldCheck size={16} /> Audio không được tải lên</span>
          </div>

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
                        ? "Đang hoàn tất phiên…"
                        : status === "finished"
                          ? "Phiên dịch đã kết thúc"
                          : "Sẵn sàng phiên dịch đầu tiên"}
                </h2>
                <p>
                  {status === "live"
                    ? `Hãy nói ${source.label} rõ ràng và tự nhiên.`
                    : "Đeo tai nghe để bản dịch giọng nói không vọng lại micro."}
                </p>
                {status === "idle" && (
                  <div className="how-it-works">
                    <span><span>1</span>Nói</span>
                    <i />
                    <span><span>2</span>Dịch</span>
                    <i />
                    <span><span>3</span>Nghe</span>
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
                    {interimText && <p className="interim">{interimText}</p>}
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

          {status === "finished" && recordingUrl && (
            <div className="recording-result">
              <span className="result-check"><Check size={18} /></span>
              <div>
                <strong>Bản ghi đã sẵn sàng</strong>
                <small>{formatDuration(elapsed)} · Lưu tại thiết bị</small>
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
              <div className="live-copy"><strong>Đang phiên dịch</strong><small>{source.shortLabel} → {target.shortLabel}</small></div>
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
                  <p>{session.sourceText}</p>
                  <p className="history-translation">{session.targetText}</p>
                  <time>{new Intl.DateTimeFormat("vi-VN", { dateStyle: "medium", timeStyle: "short" }).format(new Date(session.createdAt))}</time>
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
