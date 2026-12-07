"use client";

import { useCallback, useEffect, useRef, useState, type ReactNode } from "react";
import { usePathname, useRouter } from "next/navigation";

const SESSION_API = "/api/admin/dashboard";
const PUBLIC_PATHS = new Set(["/admin/login", "/admin/setup"]);
const CHECK_INTERVAL = 30_000;
const REQUEST_TIMEOUT = 25_000;

type Access = { path: string; status: "checking" | "allowed" | "denied" | "unavailable" };

function normalizePath(path: string): string {
  return path.replace(/\/+$/, "") || "/";
}

function requiresSuperAdmin(path: string): boolean {
  return path === "/admin/student-admin" || path.startsWith("/admin/student-admin/");
}

function ProtectedWorkspace({ children, path }: { children: ReactNode; path: string }) {
  const router = useRouter();
  const [access, setAccess] = useState<Access>({ path, status: "checking" });
  const [attempt, setAttempt] = useState(0);
  const activeRequest = useRef<AbortController | null>(null);
  const retry = useCallback(() => {
    setAccess({ path, status: "checking" });
    setAttempt(value => value + 1);
  }, [path]);

  useEffect(() => {
    let disposed = false;
    const privileged = requiresSuperAdmin(path);

    async function verify() {
      if (disposed || activeRequest.current) return;
      const controller = new AbortController();
      activeRequest.current = controller;
      const timeout = window.setTimeout(() => controller.abort(), REQUEST_TIMEOUT);
      try {
        const response = await fetch(SESSION_API, {
          method: privileged ? "GET" : "HEAD",
          credentials: "same-origin",
          cache: "no-store",
          redirect: "error",
          headers: { Accept: "application/json" },
          signal: controller.signal,
        });
        if (disposed) return;
        if (response.status === 401) {
          setAccess({ path, status: "denied" });
          router.replace("/admin/login");
          return;
        }
        if (response.status === 403) {
          setAccess({ path, status: "denied" });
          return;
        }
        if (response.status !== 200) throw new Error("Session verification unavailable");
        if (privileged) {
          const result: unknown = await response.json();
          if (disposed) return;
          if (!result || typeof result !== "object") throw new Error("Invalid session response");
          const data = result as { success?: unknown; admin?: { role?: unknown; capabilities?: { manageStudentAdmins?: unknown } }; capabilities?: { manageStudentAdmins?: unknown }; meta?: { authenticated?: unknown } };
          if (data.success !== true || data.meta?.authenticated !== true) throw new Error("Invalid session response");
          if (data.admin?.role !== "Super Admin" || data.admin.capabilities?.manageStudentAdmins !== true || data.capabilities?.manageStudentAdmins !== true) {
            setAccess({ path, status: "denied" });
            return;
          }
        }
        if (!disposed && !controller.signal.aborted) setAccess({ path, status: "allowed" });
        else if (!disposed) setAccess({ path, status: "unavailable" });
      } catch {
        if (!disposed) setAccess({ path, status: "unavailable" });
      } finally {
        window.clearTimeout(timeout);
        if (activeRequest.current === controller) activeRequest.current = null;
      }
    }

    const initial = window.setTimeout(() => void verify(), 0);
    const interval = window.setInterval(() => {
      if (document.visibilityState === "visible") void verify();
    }, CHECK_INTERVAL);
    const onVisible = () => {
      if (document.visibilityState === "visible") void verify();
    };
    const onOffline = () => {
      activeRequest.current?.abort();
      setAccess({ path, status: "unavailable" });
    };
    document.addEventListener("visibilitychange", onVisible);
    window.addEventListener("online", onVisible);
    window.addEventListener("offline", onOffline);
    return () => {
      disposed = true;
      window.clearTimeout(initial);
      window.clearInterval(interval);
      document.removeEventListener("visibilitychange", onVisible);
      window.removeEventListener("online", onVisible);
      window.removeEventListener("offline", onOffline);
      activeRequest.current?.abort();
      activeRequest.current = null;
    };
  }, [path, attempt, router]);

  if (access.path === path && access.status === "allowed") return <>{children}</>;

  const status = access.path === path ? access.status : "checking";
  const checking = status === "checking";
  return (
    <main className="grid min-h-screen place-items-center bg-slate-100 px-4 py-10 text-slate-950">
      <section className="w-full max-w-md rounded-3xl border border-slate-200 bg-white p-8 text-center shadow-sm" aria-busy={checking}>
        <div className="mx-auto grid h-14 w-14 place-items-center rounded-2xl bg-blue-600 text-xl font-black text-white" aria-hidden="true">CN</div>
        <p className="mt-5 text-xs font-bold uppercase tracking-widest text-blue-700">CyberNet Careers</p>
        <h1 className="mt-2 text-2xl font-bold">Main Admin workspace</h1>
        <p className="mt-3 text-sm leading-6 text-slate-600" role={checking ? "status" : "alert"}>
          {checking ? "Verifying your administrator session…" : status === "denied" ? "Your session does not have the required access." : "Session verification is temporarily unavailable. Please retry."}
        </p>
        {checking ? <div className="mx-auto mt-6 h-6 w-6 animate-spin rounded-full border-2 border-blue-200 border-t-blue-700" aria-hidden="true" /> : (
          <div className="mt-6 flex flex-wrap justify-center gap-3">
            <button type="button" onClick={retry} className="rounded-xl bg-blue-700 px-5 py-3 text-sm font-semibold text-white focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-blue-700">Retry verification</button>
            <button type="button" onClick={() => router.replace("/admin/login")} className="rounded-xl border border-slate-200 px-5 py-3 text-sm font-semibold text-slate-700">Admin login</button>
          </div>
        )}
      </section>
    </main>
  );
}

export default function AdminLayout({ children }: { children: ReactNode }) {
  const pathname = usePathname();
  const path = normalizePath(pathname || "/admin");
  if (PUBLIC_PATHS.has(path)) return <>{children}</>;
  return <ProtectedWorkspace key={path} path={path}>{children}</ProtectedWorkspace>;
}
