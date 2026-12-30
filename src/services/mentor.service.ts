import { NextRequest } from "next/server";
import { body, enrollment, ensure, respond } from "@/lib/training-request";
import { requireStudentAdminPermissions } from "@/lib/student-admin-auth";
import { mentorStore, postMessage, type Thread } from "@/models/Mentor";
import { getStudentOperationsModel, canStudentOperationsAccessTrainingModule } from "@/models/StudentOperations";
import Student from "@/models/Student";
import connectDB from "@/lib/db";

const OFFICIAL_MENTOR_NAME = "CyberNet Mentor";
const ADMIN_MESSAGE_PERMISSIONS = ["students", "internships", "manageMentorConnect"] as const;
const MAX_PAGE = 10000;

async function active(thread: Thread) {
  const now = Date.now();
  if (+thread.start > now || +thread.end <= now) return false;
  await connectDB();
  const operations = await (await getStudentOperationsModel()).findOne({ mainStudentId: thread.studentId }).lean();
  return Boolean(operations && canStudentOperationsAccessTrainingModule(operations, "mentor") && await Student.exists({
    _id: thread.studentId,
    enrollmentId: thread.enrollmentId,
    dashboardStudentId: thread.internId,
    dashboardStatus: "active",
    dashboardLoginEnabled: true,
    operationsSyncStatus: "synced",
    dashboardAccountLocked: false,
    internshipStartedAt: thread.start,
    internshipEndsAt: thread.end,
  }));
}

function safeAvatar(value: unknown): string | null {
  if (typeof value !== "string" || value.length > 2000) return null;
  try {
    const url = new URL(value);
    return url.protocol === "https:" ? url.toString() : null;
  } catch {
    return null;
  }
}

function publicThread(thread: Thread, recent?: { text?: string; sent?: Date; admin?: boolean }) {
  const currentDay = Math.min(thread.days, Math.max(1, 1 + Math.floor((Date.now() - +thread.start) / 86400000)));
  return {
    _id: thread._id,
    name: thread.name,
    avatar: safeAvatar(thread.avatar),
    internId: thread.internId,
    domain: thread.domain,
    plan: thread.plan,
    start: thread.start,
    end: thread.end,
    days: thread.days,
    currentDay,
    seq: thread.seq,
    adminUnread: thread.adminUnread ?? 0,
    studentUnread: thread.studentUnread ?? 0,
    resolved: thread.resolved === true,
    waiting: thread.waiting === true,
    updated: thread.updated,
    lastMessage: recent?.text ?? thread.lastMessage ?? "",
    lastMessageAt: recent?.sent ?? thread.lastMessageAt ?? thread.updated,
    lastMessageAdmin: recent?.admin ?? thread.lastMessageAdmin ?? false,
  };
}

function publicMessage(message: Record<string, unknown>) {
  return { seq: message.seq, admin: message.admin === true, author: message.author, text: message.text, sent: message.sent };
}

function assertQuery(request: NextRequest) {
  const allowed = new Set(["view", "id", "page", "q", "domain", "plan", "filter", "before"]);
  for (const key of request.nextUrl.searchParams.keys()) ensure(allowed.has(key) && request.nextUrl.searchParams.getAll(key).length === 1, "Unsupported or repeated query parameter.");
}

export function mentor(request: NextRequest, admin: boolean) {
  return respond(request, async () => {
    ensure(request.method === "GET" || request.method === "POST", "Method not allowed.", 405);
    assertQuery(request);
    const user = admin ? await requireStudentAdminPermissions(request, ADMIN_MESSAGE_PERMISSIONS) : null;
    const student = admin ? null : await enrollment(request, "mentor");
    const query = request.nextUrl.searchParams;
    const input = request.method === "POST" ? await body(request, 16000) : null;
    const requested = input?.id ?? query.get("id");
    const id = student?.enrollmentId ?? String(requested ?? "");
    ensure(!student || ((!requested || requested === id) && id.length > 0), "Conversation unavailable.", 403);
    const { threads, messages } = await mentorStore();

    if (query.get("view") === "summary" && !input) {
      if (student) {
        const thread = await threads.findOne({ _id: student.enrollmentId }, { projection: { studentUnread: 1 } });
        return { unread: thread?.studentUnread ?? 0 };
      }
      const [result] = await threads.aggregate([{ $group: { _id: null, unread: { $sum: { $ifNull: ["$adminUnread", 0] } }, conversations: { $sum: 1 } } }]).toArray();
      return { unread: result?.unread ?? 0, conversations: result?.conversations ?? 0 };
    }

    if (user && !id && !input) {
      const page = Number(query.get("page") || 1);
      ensure(Number.isInteger(page) && page >= 1 && page <= MAX_PAGE, "Invalid page.");
      const filterMode = query.get("filter") ?? "all";
      ensure(["all", "unread", "active"].includes(filterMode), "Invalid conversation filter.");
      const rawQuery = query.get("q")?.normalize("NFKC").trim().slice(0, 80) ?? "";
      const q = rawQuery.replace(/[^\p{L}\p{N} _-]/gu, "").trim();
      const domain = query.get("domain")?.trim().slice(0, 150) ?? "";
      const plan = query.get("plan")?.trim().slice(0, 20) ?? "";
      const now = new Date();
      const filter = {
        ...(filterMode === "unread" ? { adminUnread: { $gt: 0 } } : {}),
        ...(filterMode === "active" ? { resolved: { $ne: true }, start: { $lte: now }, end: { $gt: now } } : {}),
        ...(domain ? { domain } : {}),
        ...(plan ? { plan } : {}),
        ...(q ? { $or: ["name", "internId", "domain"].map(key => ({ [key]: new RegExp(q, "i") })) } : {}),
      };
      const [result] = await threads.aggregate([{ $facet: {
        domains: [{ $group: { _id: "$domain" } }, { $sort: { _id: 1 } }],
        plans: [{ $group: { _id: "$plan" } }, { $sort: { _id: 1 } }],
        rows: [{ $match: filter }, { $sort: { updated: -1, _id: 1 } }, { $skip: (page - 1) * 20 }, { $limit: 20 }],
        count: [{ $match: filter }, { $count: "n" }],
        stats: [{ $group: { _id: null, total: { $sum: 1 }, unread: { $sum: { $ifNull: ["$adminUnread", 0] } }, unreadConversations: { $sum: { $cond: [{ $gt: ["$adminUnread", 0] }, 1, 0] } }, active: { $sum: { $cond: [{ $and: [{ $ne: ["$resolved", true] }, { $lte: ["$start", now] }, { $gt: ["$end", now] }] }, 1, 0] } }, resolved: { $sum: { $cond: [{ $eq: ["$resolved", true] }, 1, 0] } } } }],
      } }]).toArray();
      const ids = result.rows.map((thread: Thread) => thread._id);
      type RecentMessage = { _id: string; text?: string; sent?: Date; admin?: boolean };
      const recent = (ids.length ? await messages.aggregate([{ $match: { enrollmentId: { $in: ids } } }, { $sort: { seq: -1 } }, { $group: { _id: "$enrollmentId", text: { $first: "$text" }, sent: { $first: "$sent" }, admin: { $first: "$admin" } } }]).toArray() : []) as unknown as RecentMessage[];
      const recentById = new Map<string, RecentMessage>(recent.map(message => [message._id, message]));
      return {
        rows: result.rows.map((thread: Thread) => publicThread(thread, recentById.get(thread._id))),
        domains: result.domains.map((item: { _id: string }) => item._id),
        plans: result.plans.map((item: { _id: string }) => item._id),
        count: result.count[0]?.n ?? 0,
        page,
        limit: 20,
        totalPages: Math.ceil((result.count[0]?.n ?? 0) / 20),
        stats: result.stats[0] ? { total: result.stats[0].total, unread: result.stats[0].unread, unreadConversations: result.stats[0].unreadConversations, active: result.stats[0].active, resolved: result.stats[0].resolved } : { total: 0, unread: 0, unreadConversations: 0, active: 0, resolved: 0 },
      };
    }

    ensure(/^[a-f\d]{24}$/i.test(id), "Invalid enrollment.", 403);
    const thread = await threads.findOne({ _id: id });
    ensure(student ? (!thread || (thread.studentId === student.studentId && thread.internId === student.internId)) : thread, "Conversation unavailable.", 404);
    if (input) {
      ensure(Object.keys(input).every(key => ["action", "id", "seq", "text", "clientId"].includes(key)), "Unsupported message field.");
      const action = input.action;
      if (action === "send") {
        if (!student) ensure(thread && await active(thread), "Enrollment unavailable.", 403);
        const profile = student ?? thread!;
        const { studentId, internId, enrollmentId, domain, plan, days, start, end, name, avatar } = profile;
        await postMessage({ studentId, internId, enrollmentId, domain, plan, days, start, end, name, avatar }, user?.adminId ?? "", user ? OFFICIAL_MENTOR_NAME : name, input);
      } else {
        ensure(action === "read" || action === "resolve" || action === "reopen", "Action unavailable.", 403);
        ensure(thread && Number.isSafeInteger(input.seq) && input.seq === thread.seq, "Refresh this conversation.", 409);
        ensure(action === "read" || Boolean(user), "Action unavailable.", 403);
        const update = action === "read" ? (admin ? { adminUnread: 0 } : { studentUnread: 0 }) : { resolved: action === "resolve", waiting: action !== "resolve" };
        const result = await threads.updateOne({ _id: id, seq: thread.seq }, { $set: update });
        ensure(result.matchedCount, "Refresh this conversation.", 409);
      }
      return { ok: true };
    }

    const before = Number(query.get("before") || Number.MAX_SAFE_INTEGER);
    ensure(Number.isSafeInteger(before) && before > 0, "Invalid cursor.");
    const rows = thread ? await messages.aggregate([{ $match: { enrollmentId: id, seq: { $lt: before, $lte: thread.seq } } }, { $sort: { seq: -1 } }, { $limit: 31 }]).toArray() : [];
    return {
      thread: thread ? publicThread(thread) : null,
      mentor: OFFICIAL_MENTOR_NAME,
      active: student ? true : thread ? await active(thread) : false,
      more: rows.length > 30,
      messages: rows.slice(0, 30).reverse().map(publicMessage),
    };
  });
}
