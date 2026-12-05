"use client";

import { useCallback, useEffect, useRef, useState } from "react";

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
  const [cameraState, setCameraState] = useState<{ attemptId: string; active: boolean; preauthorized: boolean; preparedStream?: MediaStream | null; enabled: boolean; consent: boolean } | null>(null);
  const stateMatchesProps = cameraState?.attemptId === attemptId && cameraState.active === active && cameraState.preauthorized === preauthorized && cameraState.preparedStream === preparedStream;
  const consent = stateMatchesProps ? cameraState.consent : preauthorized;
  const enabled = stateMatchesProps ? cameraState.enabled : active && preauthorized && Boolean(preparedStream);
  const updateCameraState = useCallback((update: { enabled?: boolean; consent?: boolean }) => {
    setCameraState(previous => {
      const matches = previous?.attemptId === attemptId && previous.active === active && previous.preauthorized === preauthorized && previous.preparedStream === preparedStream;
      const base = matches ? previous : { attemptId, active, preauthorized, preparedStream, enabled: active && preauthorized && Boolean(preparedStream), consent: preauthorized };
      return { ...base, ...update };
    });
  }, [attemptId, active, preauthorized, preparedStream]);
  const [status, setStatus] = useState("Camera off");
  const [error, setError] = useState("");
  const video = useRef<HTMLVideoElement>(null);
  const stopRef = useRef<(() => void) | null>(null);
  const callback = useRef(onStatusChange);
  useEffect(() => { callback.current = onStatusChange; }, [onStatusChange]);
  useEffect(() => {
    if (!enabled || !active || !consent) return;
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
    const closePeer = () => { if (peer) { peer.onicecandidate = null; peer.onconnectionstatechange = null; peer.close(); } peer = null; connected = false; pending = []; };
    const stop = (message = "Camera stopped", failed = false) => {
      if (stopped) return;
      stopped = true; abort.abort(); clearInterval(timer); closePeer();
      stream?.getTracks().forEach(track => track.stop());
      if (video.current) video.current.srcObject = null;
      if (session) void post(SESSION, { action: "end", sessionId: session.id }).catch(() => undefined);
      setStatus(message); updateCameraState({ enabled: false }); if (failed) setError(message);
      callback.current?.(failed ? "error" : "stopped");
    };
    stopRef.current = stop;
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
          if (!viewer) { closePeer(); generation = null; setStatus("Camera on · Waiting for authorized reviewer"); }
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
          pc.onconnectionstatechange = () => { if (peer !== pc || stopped) return; connected = pc.connectionState === "connected"; setStatus(connected ? "Live video · Authorized reviewer connected" : "Camera on · Connecting reviewer"); if (pc.connectionState === "failed" || pc.connectionState === "closed") closePeer(); };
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
        if (e instanceof ApiError && e.code === "VIEWER_UNAVAILABLE") { closePeer(); generation = null; viewer = false; setStatus("Camera on · Waiting for authorized reviewer"); }
        else stop("Monitoring interrupted. Camera stopped for privacy.", true);
      } finally { busy = false; }
    };
    const watchdog = () => { if (session && (Date.now() >= Date.parse(session.expiresAt) || (peer && Date.now() - leaseCheckedAt > 12000))) stop("Monitoring authorization expired", true); else void tick(); };
    const start = async () => {
      try {
        if (!/^[a-f0-9]{24}$/i.test(attemptId) || !window.isSecureContext || !navigator.mediaDevices?.getUserMedia || !window.RTCPeerConnection) throw new Error("Camera requires a supported secure browser and active assessment.");
        setError(""); setStatus("Requesting camera permission");
        const media = preparedStream?.getVideoTracks().some(t => t.readyState === "live" && t.enabled) ? preparedStream : await navigator.mediaDevices.getUserMedia({ audio: false, video: { width: { ideal: 640 }, height: { ideal: 480 }, frameRate: { ideal: 15, max: 24 }, facingMode: "user" } });
        if (stopped) { media.getTracks().forEach(t => t.stop()); return; }
        stream = media;
        stream.getVideoTracks().forEach(t => t.addEventListener("ended", () => stop("Camera permission or device lost", true), { once: true }));
        if (video.current) video.current.srcObject = stream;
        const result = await post<{ session: Session }>(SESSION, { action: "start", attemptId, consent: true, consentVersion: "live-proctoring-v1" }, abort.signal);
        if (stopped) { if (result.session?.id) void post(SESSION, { action: "end", sessionId: result.session.id }).catch(() => undefined); return; }
        if (!validSession(result.session, attemptId)) throw new Error("Invalid monitoring session");
        session = result.session; heartbeatAt = Date.now() - 2500;
        setStatus("Camera on · Waiting for authorized reviewer"); callback.current?.("monitoring");
        timer = window.setInterval(watchdog, 1000);
      } catch { if (!stopped) stop("Camera or monitoring unavailable. Check permissions and contact support.", true); }
    };
    const leave = () => stop();
    window.addEventListener("pagehide", leave);
    queueMicrotask(() => { if (!stopped) void start(); });
    return () => { window.removeEventListener("pagehide", leave); stop(); stopRef.current = null; };
  }, [enabled, active, consent, attemptId, preparedStream, updateCameraState]);
  return <section className="rounded-2xl border border-slate-200 bg-white p-4 shadow-sm" aria-label="Assessment camera monitoring">
    <h2 className="font-semibold text-slate-900">Assessment camera</h2>
    <p className="mt-1 text-sm text-slate-600">Video only. Authorized assessment reviewers may view your live camera during this assessment. You can stop sharing at any time. No recording is performed by this component.</p>
    <video ref={video} autoPlay muted playsInline className="mt-3 aspect-video w-full rounded-xl bg-slate-950 object-contain" />
    <p role="status" className="mt-2 text-sm font-medium">{status}</p>
    {error && <p role="alert" className="mt-2 text-sm text-red-700">{error}</p>}
    <label className="mt-3 flex items-start gap-2 text-sm"><input type="checkbox" checked={consent} disabled={enabled || !active} onChange={e => updateCameraState({ consent: e.target.checked })} />I consent to live video monitoring for this assessment.</label>
    <button type="button" disabled={!enabled && (!consent || !active)} onClick={() => enabled ? stopRef.current?.() : updateCameraState({ enabled: true })} className="mt-3 rounded-lg bg-slate-900 px-4 py-2 text-sm font-semibold text-white disabled:opacity-50">{enabled ? "Stop camera" : "Enable camera"}</button>
  </section>;
}
