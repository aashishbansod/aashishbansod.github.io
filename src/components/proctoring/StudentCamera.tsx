"use client";

import { useEffect, useRef, useState } from "react";

type Props = { attemptId: string; active: boolean; preparedStream?: MediaStream | null; preauthorized?: boolean; onStatusChange?: (status: "idle" | "monitoring" | "stopped" | "error") => void };
type Session = { id: string; attemptId: string; status: string; expiresAt: string; viewerAssigned: boolean };
type Signal = { type: "answer"; sdp: string } | ({ type: "candidate" } & RTCIceCandidateInit);
type Poll = { generation: string | null; expiresAt: string | null; signals: { id: string; signal: Signal }[] };
class ApiError extends Error { constructor(public code: string, public status: number) { super(code); } }
async function post<T>(path: string, body: object, signal?: AbortSignal): Promise<T> {
  const controller = new AbortController();
  const abort = () => controller.abort();
  signal?.addEventListener("abort", abort, { once: true });
  if (signal?.aborted) abort();
  const timer = window.setTimeout(abort, 8000);
  try {
    const response = await fetch(path, { method: "POST", credentials: "same-origin", cache: "no-store", headers: { "Content-Type": "application/json" }, body: JSON.stringify(body), signal: controller.signal });
    const result = await response.json();
    if (!response.ok || result?.success !== true || !result.data) throw new ApiError(typeof result?.code === "string" ? result.code : "REQUEST_FAILED", response.status);
    return result.data as T;
  } finally { clearTimeout(timer); signal?.removeEventListener("abort", abort); }
}
const SESSION = "/api/proctoring/session";
const SIGNAL = "/api/proctoring/signal";
function validSession(s: Session, attemptId: string) { return s && /^[a-f0-9]{24}$/i.test(s.id) && s.attemptId === attemptId && s.status === "active" && Date.parse(s.expiresAt) > Date.now(); }

export default function StudentCamera({ attemptId, active, preparedStream, preauthorized = false, onStatusChange }: Props) {
  const [live, setLive] = useState(false);
  const video = useRef<HTMLVideoElement>(null);
  const callback = useRef(onStatusChange);
  useEffect(() => { callback.current = onStatusChange; }, [onStatusChange]);
  useEffect(() => {
    if (!active) return;
    if (!preauthorized || !preparedStream) {
      callback.current?.("error");
      return;
    }
    const abort = new AbortController();
    let stream: MediaStream | null = null;
    let session: Session | null = null;
    let peer: RTCPeerConnection | null = null;
    let generation: string | null = null;
    let seen = new Set<string>();
    let timer: number | undefined;
    let heartbeatAt = 0;
    let viewer = false;
    let leaseCheckedAt = 0;
    let connected = false;
    let negotiationDeadline = 0;
    let pending: RTCIceCandidateInit[] = [];
    let busy = false;
    let stopped = false;
    const closePeer = () => { if (peer) { peer.onicecandidate = null; peer.onconnectionstatechange = null; peer.close(); } peer = null; connected = false; pending = []; setLive(false); };
    const stop = (_message = "Camera stopped", failed = false) => {
      void _message;
      if (stopped) return;
      stopped = true; abort.abort(); clearInterval(timer); closePeer();
      if (failed) stream?.getTracks().forEach(track => track.stop());
      if (video.current) video.current.srcObject = null;
      if (session) void post(SESSION, { action: "end", sessionId: session.id }).catch(() => undefined);
      setLive(false);
      if (stream || failed) callback.current?.(failed ? "error" : "stopped");
    };

    const send = async (signal: object, current: string) => {
      if (!session || stopped || generation !== current) throw new Error("Negotiation closed");
      for (let i = 0; i < 3; i++) {
        try { await post(SIGNAL, { action: "send", role: "student", sessionId: session.id, generation: current, signal }, abort.signal); return; }
        catch (e) { if (!(e instanceof ApiError) || e.code !== "SIGNAL_CONFLICT" || i === 2) throw e; }
      }
    };
    const tick = async () => {
      if (busy || stopped || !session || !stream) return;
      busy = true;
      try {
        if (Date.parse(session.expiresAt) <= Date.now() || !stream.getVideoTracks().some(t => t.readyState === "live" && t.enabled)) { stop("Assessment ended or camera unavailable"); return; }
        if (Date.now() - heartbeatAt >= 5000) {
          const result = await post<{ session: Session }>(SESSION, { action: "heartbeat", sessionId: session.id, cameraStatus: "granted", connectionStatus: peer?.connectionState ?? "new" }, abort.signal);
          if (stopped) return;
          if (!validSession(result.session, attemptId)) throw new Error("Monitoring expired");
          session = result.session; heartbeatAt = Date.now(); viewer = session.viewerAssigned === true; leaseCheckedAt = Date.now();
          if (!viewer) { closePeer(); generation = null; setLive(false); }
        }
        if (!viewer) return;
        const poll = await post<Poll>(SIGNAL, { action: "poll", role: "student", sessionId: session.id }, abort.signal);
        if (stopped) return;
        if (!Array.isArray(poll.signals)) throw new Error("Invalid signaling response");
        if (poll.generation && poll.generation !== generation) {
          if (!/^[a-f0-9-]{36}$/.test(poll.generation) || !poll.expiresAt || Date.parse(poll.expiresAt) <= Date.now()) throw new Error("Invalid negotiation");
          closePeer(); generation = poll.generation; seen = new Set(); negotiationDeadline = Date.parse(poll.expiresAt);
          const current = generation;
          const { iceConfiguration } = await post<{ iceConfiguration: RTCConfiguration & { expiresAt: string } }>(SESSION, { action: "ice", sessionId: session.id }, abort.signal);
          if (stopped) return;
          if (iceConfiguration.iceTransportPolicy !== "relay" || !iceConfiguration.iceServers?.length || !(Date.parse(iceConfiguration.expiresAt) > Date.now())) throw new Error("Secure relay unavailable");
          const pc = new RTCPeerConnection({ iceServers: iceConfiguration.iceServers, iceTransportPolicy: "relay", bundlePolicy: "max-bundle" }); peer = pc;
          pc.addTransceiver(stream.getVideoTracks()[0], { direction: "sendonly", streams: [stream] });
          pc.onicecandidate = event => { if (event.candidate?.type === "relay" && peer === pc) pending.push(event.candidate.toJSON()); };
          pc.onconnectionstatechange = () => { if (peer !== pc || stopped) return; connected = pc.connectionState === "connected"; setLive(connected); if (pc.connectionState === "failed" || pc.connectionState === "closed") closePeer(); };
          await pc.setLocalDescription(await pc.createOffer());
          if (stopped || peer !== pc) return;
          await send({ type: "offer", sdp: pc.localDescription?.sdp }, current);
        }
        if (peer && generation && poll.generation === generation) {
          for (const entry of poll.signals) {
            if (seen.has(entry.id)) continue;
            if (entry.signal.type === "answer" && !peer.remoteDescription) await peer.setRemoteDescription({ type: "answer", sdp: entry.signal.sdp });
            else if (entry.signal.type === "candidate") { if (!peer.remoteDescription) continue; if (!/\btyp relay\b/.test(entry.signal.candidate ?? "")) throw new Error("Invalid relay candidate"); await peer.addIceCandidate(entry.signal); }
            seen.add(entry.id);
          }
          while (pending.length && Date.now() < negotiationDeadline) { const candidate = pending.shift(); if (candidate) await send({ type: "candidate", ...candidate }, generation); }
        }
        if (!connected && generation && Date.now() >= negotiationDeadline) { closePeer(); generation = null; }
      } catch (e) {
        if (stopped) return;
        if (e instanceof ApiError && e.code === "VIEWER_UNAVAILABLE") { closePeer(); generation = null; viewer = false; setLive(false); }
        else stop("Monitoring interrupted. Camera stopped for privacy.", true);
      } finally { busy = false; }
    };
    const watchdog = () => { if (session && (Date.now() >= Date.parse(session.expiresAt) || (peer && Date.now() - leaseCheckedAt > 12000))) stop("Monitoring authorization expired", true); else void tick(); };
    const start = async () => {
      try {
        if (!/^[a-f0-9]{24}$/i.test(attemptId) || !window.isSecureContext || !navigator.mediaDevices?.getUserMedia || !window.RTCPeerConnection) throw new Error("Camera requires a supported secure browser and active assessment.");
        const media = preparedStream;
        if (!media.getVideoTracks().some(t => t.readyState === "live" && t.enabled)) throw new Error("Prepared camera unavailable");
        if (stopped) return;
        stream = media;
        stream.getAudioTracks().forEach(track => track.stop());
        stream.getVideoTracks().forEach(t => t.addEventListener("ended", () => stop("Camera permission or device lost", true), { once: true }));
        if (video.current) video.current.srcObject = stream;
        const result = await post<{ session: Session }>(SESSION, { action: "start", attemptId, consent: true, consentVersion: "live-proctoring-v1" }, abort.signal);
        if (stopped) { if (result.session?.id) void post(SESSION, { action: "end", sessionId: result.session.id }).catch(() => undefined); return; }
        if (!validSession(result.session, attemptId)) throw new Error("Invalid monitoring session");
        session = result.session; heartbeatAt = Date.now() - 2500;
        setLive(false); callback.current?.("monitoring");
        timer = window.setInterval(watchdog, 1000);
      } catch { if (!stopped) stop("Camera or monitoring unavailable. Check permissions and contact support.", true); }
    };
    const leave = () => { stream?.getTracks().forEach(track => track.stop()); stop(); };
    window.addEventListener("pagehide", leave);
    queueMicrotask(() => { if (!stopped) void start(); });
    return () => { window.removeEventListener("pagehide", leave); stop(); };
  }, [active, preauthorized, attemptId, preparedStream]);
  return <section className="relative overflow-hidden rounded-xl bg-slate-950" aria-label="Assessment camera monitoring">
    <video ref={video} autoPlay muted playsInline className="aspect-video w-full object-contain" />
    {live && <span role="status" className="absolute right-2 top-2 flex items-center gap-1.5 rounded-md bg-black/70 px-2 py-1 text-xs font-bold text-red-400"><span className="h-2 w-2 rounded-full bg-red-500" />LIVE</span>}
  </section>;
}
