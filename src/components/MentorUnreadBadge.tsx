"use client";

import { useEffect, useState } from "react";

export default function MentorUnreadBadge({ endpoint }: { endpoint: string }) {
  const [unread, setUnread] = useState(0);
  useEffect(() => {
    let stopped = false;
    let timer: ReturnType<typeof setTimeout>;
    let active = false;
    const load = async () => {
      if (stopped || active || document.hidden) return;
      active = true;
      try {
        const response = await fetch(`${endpoint}?view=summary`, { cache: "no-store", headers: { Accept: "application/json" } });
        const payload = await response.json() as { success?: boolean; data?: { unread?: unknown } };
        if (!stopped) setUnread(response.ok && payload.success === true && typeof payload.data?.unread === "number" && Number.isSafeInteger(payload.data.unread) && payload.data.unread > 0 ? payload.data.unread : 0);
      } catch {
        if (!stopped) setUnread(0);
      } finally {
        active = false;
        if (!stopped) timer = setTimeout(() => void load(), 45000);
      }
    };
    const visible = () => { if (!document.hidden) { clearTimeout(timer); void load(); } };
    timer = setTimeout(() => void load(), 500);
    document.addEventListener("visibilitychange", visible);
    return () => { stopped = true; clearTimeout(timer); document.removeEventListener("visibilitychange", visible); };
  }, [endpoint]);
  if (unread < 1) return null;
  return <span className="ml-auto inline-flex min-w-5 items-center justify-center rounded-full bg-blue-100 px-1.5 py-0.5 text-[10px] font-bold tabular-nums text-blue-800" aria-label={`${unread} unread mentor messages`} title={`${unread} unread mentor messages`}>{unread > 99 ? "99+" : unread}</span>;
}
