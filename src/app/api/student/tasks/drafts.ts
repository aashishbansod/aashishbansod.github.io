import type { Connection } from "mongoose";
import type { StudentFrontendCode } from "@/models/StudentSubmission";

type TaskDraft = {
  _id: string; code: StudentFrontendCode; revision: number; attemptCount: number; updatedAt: Date;
};

export function draftStore(connection: Connection) {
  if (!connection.db) throw new Error("Task database unavailable");
  return connection.db.collection<TaskDraft>("student_task_code_drafts");
}

// The attempt number prevents an earlier editor tab from overwriting a subsequent revision.
export async function saveRevision(collection: ReturnType<typeof draftStore>, input: TaskDraft) {
  const { _id, code, revision, attemptCount, updatedAt } = input;
  const next = { code, revision: revision + 1, attemptCount, updatedAt };
  if (revision === 0) {
    try {
      if (attemptCount > 0) {
        const previous = await collection.updateOne({ _id, attemptCount: { $lt: attemptCount } }, { $set: next });
        if (previous.modifiedCount === 1) return true;
      }
      await collection.insertOne({ _id, ...next });
      return true;
    } catch (error) {
      if (error && typeof error === "object" && "code" in error && error.code === 11000) return false;
      throw error;
    }
  }
  const result = await collection.updateOne({ _id, revision, attemptCount }, { $set: next });
  return result.modifiedCount === 1;
}
