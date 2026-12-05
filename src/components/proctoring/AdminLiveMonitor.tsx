"use client";

import { useEffect, useRef, useState } from "react";

const API = "/api/admin/proctoring";
const SIGNAL = "/api/proctoring/signal";
type Session = { id: string; studentId: string; attemptId: string; status: string; cameraStatus: string; expiresAt: string; live: boolean; viewerAssigned: boolean };
type Signal = { type: "offer"; sdp: string } | ({ type: "candidate" } & RTCIceCandidateInit);
type Poll = { generation: string | null; expiresAt: string | null; signals: { id: string; signal: Signal }[] };
class ApiError extends Error { constructor(public code: string, public status: number) { super(code); } }
async function request<T>(path: string, body?: object, parent?: AbortSignal): Promise<T> {
  const controller = new AbortController();
  const abort = () => controller.abort();
  parent?.addEventListener("abort", abort, { once: true });
  if (parent?.aborted) abort();
  const timer = window.setTimeout(abort, 7000);
  try {
    const response = await fetch(path, { method: body ? "POST" : "GET", credentials: "same-origin", cache: "no-store", headers: body ? { "Content-Type": "application/json" } : { Accept: "application/json" }, body: body ? JSON.stringify(body) : undefined, signal: controller.signal });
    const result = await response.json();
    if (!response.ok || result?.success !== true || !result.data) throw new ApiError(typeof result?.code === "string" ? result.code : "REQUEST_FAILED", response.status);
    return result.data as T;
  } finally { clearTimeout(timer); parent?.removeEventListener("abort", abort); }
}
function valid(s: Session) { return s && /^[a-f0-9]{24}$/i.test(s.id) && s.status === "active" && Date.parse(s.expiresAt) > Date.now(); }
function Viewer({ session, onClose }: { session: Session; onClose: () => void }) {
  const video = useRef<HTMLVideoElement>(null);
  const [status, setStatus] = useState("Authorizing viewer");
  const [playing, setPlaying] = useState(false);
  const [error, setError] = useState(false);
  const [retry, setRetry] = useState(0);
  const releasePending = useRef<Promise<unknown>>(Promise.resolve());
  const id = session.id;
  useEffect(() => {
    const abort = new AbortController();
    let stopped = false, claimed = false, busy = false, connected = false;
    let peer: RTCPeerConnection | null = null;
    let generation = "", deadline = 0, lease = 0, expiry = Date.parse(session.expiresAt);
    let timer: number | undefined;
    let disconnectedAt = 0;
    let failures = 0;
    const seen = new Set<string>();
    const pending: RTCIceCandidateInit[] = [];
    const admin = <T,>(action: string) => request<T>(API, { action, sessionId: id }, abort.signal);
    const signal = <T,>(action: string, extra: object = {}) => request<T>(SIGNAL, { action, role: "admin", sessionId: id, ...extra }, abort.signal);
    const release = () => { releasePending.current = request(API, { action: "release", sessionId: id }).catch(() => undefined); };
    const stop = (message: string, failed = false) => {
      if (stopped) return;
      stopped = true; abort.abort(); clearInterval(timer);
      if (peer) { peer.ontrack = null; peer.onicecandidate = null; peer.onconnectionstatechange = null; peer.oniceconnectionstatechange = null; peer.getReceivers().forEach(r => r.track.stop()); peer.close(); }
      if (video.current) video.current.srcObject = null;
      if (claimed) release();
      setPlaying(false); setStatus(message); setError(failed);
    };
    const send = async (value: object) => {
      for (let i = 0; i < 3; i++) {
        try { await signal("send", { generation, signal: value }); return; }
        catch (e) { if (!(e instanceof ApiError) || e.code !== "SIGNAL_CONFLICT" || i === 2) throw e; }
      }
    };
    const tick = async () => {
      if (stopped || busy || !peer) return;
      busy = true;
      try {
        if (Date.now() - lease >= 10000) {
          const result = await admin<{ session: Session }>("renew");
          if (stopped) return;
          if (!valid(result.session) || result.session.id !== id || !result.session.viewerAssigned) throw new Error("Lease unavailable");
          lease = Date.now(); expiry = Date.parse(result.session.expiresAt);
        }
        if (disconnectedAt && Date.now() - disconnectedAt > 8000) throw new Error("Connection lost");
        if (Date.now() >= deadline) { if (!connected) throw new Error("Negotiation expired"); failures = 0; return; }
        const poll = await signal<Poll>("poll");
        if (stopped) return;
        if (poll.generation !== generation || !Array.isArray(poll.signals)) throw new Error("Negotiation changed");
        for (const entry of poll.signals) {
          if (seen.has(entry.id)) continue;
          if (entry.signal.type === "offer" && !peer.remoteDescription) {
            await peer.setRemoteDescription({ type: "offer", sdp: entry.signal.sdp });
            const transceivers = peer.getTransceivers();
            if (transceivers.length !== 1 || transceivers[0].receiver.track.kind !== "video") throw new Error("Unexpected media");
            transceivers[0].direction = "recvonly";
            await peer.setLocalDescription(await peer.createAnswer());
            await send({ type: "answer", sdp: peer.localDescription?.sdp });
          } else if (entry.signal.type === "candidate") {
            if (!peer.remoteDescription) continue;
            if (!/\btyp relay\b/.test(entry.signal.candidate ?? "")) throw new Error("Invalid candidate");
            await peer.addIceCandidate(entry.signal);
          }
          seen.add(entry.id);
        }
        while (!stopped && pending.length && peer.localDescription && Date.now() < deadline) { const candidate = pending.shift(); if (candidate) await send({ type: "candidate", ...candidate }); }
        failures = 0;
      } catch (e) { if (!stopped && (++failures >= 3 || (e instanceof ApiError && [401, 403, 409].includes(e.status)) || Date.now() >= deadline)) stop("Connection interrupted. Retry the secure viewer.", true); }
      finally { busy = false; }
    };
    const start = async () => {
      try {
        await releasePending.current;
        if (stopped) return;
        setError(false); setPlaying(false); setStatus("Authorizing viewer");
        if (!window.isSecureContext || !window.RTCPeerConnection || !valid(session)) throw new Error("Unavailable");
        const result = await admin<{ session: Session }>("claim");
        claimed = true;
        if (stopped) { release(); return; }
        if (!valid(result.session) || result.session.id !== id || !result.session.viewerAssigned) throw new Error("Unauthorized");
        lease = Date.now(); expiry = Date.parse(result.session.expiresAt);
        const { iceConfiguration } = await admin<{ iceConfiguration: RTCConfiguration & { expiresAt: string } }>("ice");
        if (stopped) return;
        if (iceConfiguration.iceTransportPolicy !== "relay" || !iceConfiguration.iceServers?.length || Date.parse(iceConfiguration.expiresAt) <= Date.now()) throw new Error("Relay unavailable");
        const pc = new RTCPeerConnection({ iceServers: iceConfiguration.iceServers, iceTransportPolicy: "relay", bundlePolicy: "max-bundle" }); peer = pc;
        pc.ontrack = e => { if (stopped || e.track.kind !== "video") { e.track.stop(); return; } if (video.current) { video.current.srcObject = new MediaStream([e.track]); void video.current.play().catch(() => setStatus("Press play to view video")); } e.track.onended = () => stop("Student video ended"); };
        pc.onicecandidate = e => { if (!stopped && e.candidate?.type === "relay" && pending.length < 64) pending.push(e.candidate.toJSON()); };
        pc.onconnectionstatechange = () => { if (stopped) return; connected = pc.connectionState === "connected"; setStatus(connected ? "Connected · Waiting for video" : "Connecting"); if (!connected) setPlaying(false); if (pc.connectionState === "disconnected") disconnectedAt ||= Date.now(); else disconnectedAt = 0; if (["failed", "closed"].includes(pc.connectionState)) stop("Video connection closed", true); };
        let negotiation: { generation: string | null; expiresAt: string | null };
        try { negotiation = await signal("begin"); } catch (e) { if (!(e instanceof ApiError) || e.code !== "NEGOTIATION_EXISTS") throw e; throw new Error("Previous negotiation still active; retry after 30 seconds"); }
        if (stopped) return;
        if (!negotiation.generation || !/^[a-f0-9-]{36}$/.test(negotiation.generation) || !negotiation.expiresAt || !(Date.parse(negotiation.expiresAt) > Date.now())) throw new Error("Invalid negotiation");
        generation = negotiation.generation; deadline = Date.parse(negotiation.expiresAt);
        setStatus("Waiting for student video");
        timer = window.setInterval(() => { if (Date.now() >= expiry || Date.now() - lease > 22000) stop("Viewer authorization expired", true); else void tick(); }, 1000);
        void tick();
      } catch { if (!stopped) stop("Unable to authorize or establish secure video. Try again after the current negotiation expires.", true); }
    };
    const leave = () => stop("Viewer closed");
    window.addEventListener("pagehide", leave);
    void start();
    return () => { window.removeEventListener("pagehide", leave); stop("Viewer closed"); };
  }, [id, session, retry]);
  return <section className="rounded-2xl bg-slate-950 p-4 text-white"><div className="flex flex-wrap items-center justify-between gap-3"><h2 className="font-semibold">Student camera {playing && !error && <span className="ml-2 text-red-400">● LIVE</span>}</h2><button type="button" onClick={onClose} className="rounded-lg bg-white px-4 py-2 text-sm font-semibold text-slate-900">Close viewer</button></div><video ref={video} autoPlay muted playsInline controls onPlaying={() => setPlaying(true)} onWaiting={() => setPlaying(false)} onPause={() => setPlaying(false)} onEnded={() => setPlaying(false)} className="mt-4 aspect-video w-full rounded-xl bg-black object-contain"/><p role={error ? "alert" : "status"} className="mt-3 text-sm">{playing && !error ? "Live video playing" : status}</p>{error && <button type="button" onClick={() => setRetry(v => v + 1)} className="mt-3 rounded-lg bg-white px-4 py-2 text-sm font-semibold text-slate-900">Retry connection</button>}<p className="mt-2 break-all text-xs text-slate-400">Student reference: {session.studentId}</p></section>;
}

export default function AdminLiveMonitor() {
  const [sessions, setSessions] = useState<Session[]>([]);
  const [selected, setSelected] = useState<Session | null>(null);
  const [error, setError] = useState("");
  const [loading, setLoading] = useState(true);
  const [truncated, setTruncated] = useState(false);
  const [refresh, setRefresh] = useState(0);
  useEffect(() => {
    const controller = new AbortController(); let busy = false;
    const load = async () => {
      if (busy || controller.signal.aborted) return; busy = true;
      try {
        const data = await request<{ sessions: Session[]; possiblyTruncated: boolean }>(`${API}?limit=100`, undefined, controller.signal);
        if (controller.signal.aborted) return;
        if (!Array.isArray(data.sessions)) throw new Error("Invalid response");
        const rows = data.sessions.filter(valid); setSessions(rows); setTruncated(data.possiblyTruncated === true); setError("");
        setSelected(current => current && rows.some(s => s.id === current.id && s.live && s.cameraStatus === "granted") ? current : null);
      } catch (e) { if (!controller.signal.aborted) { setSessions([]); setSelected(null); setError(e instanceof ApiError && [401,403].includes(e.status) ? "Authorized Main Admin access required." : "Monitoring sessions unavailable."); } }
      finally { busy = false; if (!controller.signal.aborted) setLoading(false); }
    };
    void load(); const timer = window.setInterval(() => { if (document.visibilityState === "visible") void load(); }, 5000);
    return () => { controller.abort(); clearInterval(timer); };
  }, [refresh]);
  return <main className="mx-auto max-w-7xl space-y-6 p-4 sm:p-6"><header className="flex flex-wrap items-center justify-between gap-4"><div><p className="text-xs font-semibold uppercase tracking-widest text-blue-700">Main Admin</p><h1 className="mt-1 text-3xl font-bold text-slate-950">Live assessment monitoring</h1><p className="mt-2 text-sm text-slate-600">Consent-based video only. No recording or audio. Monitoring does not determine assessment results.</p></div><button type="button" onClick={() => setRefresh(v => v + 1)} className="rounded-xl border border-slate-300 bg-white px-4 py-2 text-sm font-semibold">Refresh</button></header>{error && <p role="alert" className="rounded-xl bg-red-50 p-4 text-red-800">{error}</p>}{selected && <Viewer key={selected.id} session={selected} onClose={() => setSelected(null)}/>}<section aria-label="Active sessions" className="grid gap-4 sm:grid-cols-2 xl:grid-cols-3">{sessions.map(s => <article key={s.id} className="rounded-2xl border border-slate-200 bg-white p-5 shadow-sm"><p className="text-sm font-semibold text-slate-900">{s.live && s.cameraStatus === "granted" ? "Camera available" : "Camera unavailable"}</p><p className="mt-2 break-all text-xs text-slate-600">Student: {s.studentId}</p><p className="mt-1 break-all text-xs text-slate-600">Attempt: {s.attemptId}</p><p className="mt-2 text-xs text-slate-600">Ends: {new Date(s.expiresAt).toLocaleString()}</p><button type="button" disabled={!!selected || !s.live || s.cameraStatus !== "granted" || s.viewerAssigned} onClick={() => setSelected(s)} className="mt-4 w-full rounded-lg bg-slate-900 px-4 py-2 text-sm font-semibold text-white disabled:opacity-50">{s.viewerAssigned ? "Viewer assigned" : "Open live viewer"}</button></article>)}</section>{loading && <p role="status">Loading sessions…</p>}{!loading && !error && !sessions.length && <p className="rounded-xl border p-6 text-slate-600">No active monitoring sessions.</p>}{truncated && <p className="text-sm text-slate-600">Showing up to 100 sessions.</p>}</main>;
}
