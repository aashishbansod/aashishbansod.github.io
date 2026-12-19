import mongoose, { type Connection } from "mongoose";

export const runtime = "nodejs";

const CONNECTION_OPTIONS = {
  bufferCommands: false,
  maxPoolSize: 10,
  minPoolSize: 0,
  maxIdleTimeMS: 60000,
  serverSelectionTimeoutMS: 10000,
  connectTimeoutMS: 10000,
  socketTimeoutMS: 45000,
  autoIndex: process.env.NODE_ENV !== "production",
  family: 4 as const,
};

type ConnectionState<T> = {
  conn: T | null;
  promise: Promise<T> | null;
  closing: Promise<void> | null;
};

type DatabaseCache = {
  main: ConnectionState<typeof mongoose>;
  student: ConnectionState<Connection>;
};

declare global {
  var __cyberNetDatabaseCache: DatabaseCache | undefined;
}

const cache = (globalThis.__cyberNetDatabaseCache ??= {
  main: { conn: null, promise: null, closing: null },
  student: { conn: null, promise: null, closing: null },
});

function validateMongoUri(value: string | undefined, name: string): string {
  const uri = value?.trim();
  if (!uri || !/^mongodb(?:\+srv)?:\/\/[^\s]+$/.test(uri)) {
    throw new Error(`Missing or invalid ${name}. Check server configuration.`);
  }
  return uri;
}

function validateDatabaseName(value: string): string {
  const name = value.trim();
  if (!name || Buffer.byteLength(name, "utf8") > 63 || /[\s/\\.$"\x00]/.test(name)) {
    throw new Error("Invalid MongoDB database name.");
  }
  return name;
}

function mainDatabaseName(): string {
  return validateDatabaseName(process.env.ADMIN_MONGODB_DATABASE || process.env.MONGODB_DATABASE || "cybernet_careers");
}

function studentDatabaseName(): string {
  return validateDatabaseName(process.env.STUDENT_MONGODB_DATABASE || "cybernet_student");
}

export async function connectMainDB(): Promise<typeof mongoose> {
  const state = cache.main;
  if (state.closing) await state.closing;
  if (state.promise) return state.promise;
  const dbName = mainDatabaseName();
  if (mongoose.connection.readyState === 1) {
    if (mongoose.connection.name !== dbName) throw new Error("Main database connection name mismatch.");
    state.conn = mongoose;
    return mongoose;
  }
  const uri = validateMongoUri(process.env.MONGODB_URI, "MONGODB_URI");
  const pending = (async () => {
    try {
      if (mongoose.connection.readyState === 2) {
        await mongoose.connection.asPromise();
      } else {
        await mongoose.connect(uri, { ...CONNECTION_OPTIONS, dbName });
      }
      if (mongoose.connection.readyState !== 1 || mongoose.connection.name !== dbName) {
        throw new Error("Main database connection mismatch.");
      }
      state.conn = mongoose;
      return mongoose;
    } catch {
      state.conn = null;
      throw new Error("Unable to connect to the Main Admin database. Check server configuration and network access.");
    }
  })();
  state.promise = pending;
  try {
    return await pending;
  } finally {
    if (state.promise === pending) state.promise = null;
  }
}

export async function connectStudentDB(): Promise<Connection> {
  const state = cache.student;
  if (state.closing) await state.closing;
  if (state.promise) return state.promise;
  const dbName = studentDatabaseName();
  if (state.conn?.readyState === 1) {
    if (state.conn.name !== dbName) throw new Error("Student database connection name mismatch.");
    return state.conn;
  }
  const uri = validateMongoUri(process.env.STUDENT_MONGODB_URI, "STUDENT_MONGODB_URI");
  const pending = (async () => {
    let connection = state.conn;
    try {
      if (connection) {
        await connection.destroy();
        state.conn = null;
      }
      connection = mongoose.createConnection(uri, { ...CONNECTION_OPTIONS, dbName });
      await connection.asPromise();
      if (connection.readyState !== 1 || connection.name !== dbName) throw new Error("Student database connection mismatch.");
      state.conn = connection;
      return connection;
    } catch {
      state.conn = null;
      if (connection) await connection.destroy().catch(() => undefined);
      throw new Error("Unable to connect to the Student Operations database. Check server configuration and network access.");
    }
  })();
  state.promise = pending;
  try {
    return await pending;
  } finally {
    if (state.promise === pending) state.promise = null;
  }
}

export default connectMainDB;

export function isMainDBConnected(): boolean {
  return mongoose.connection.readyState === 1;
}

export function isStudentDBConnected(): boolean {
  return cache.student.conn?.readyState === 1;
}

export function getMainDBState(): number {
  return mongoose.connection.readyState;
}

export function getStudentDBState(): number {
  return cache.student.conn?.readyState ?? (cache.student.promise ? 2 : 0);
}

export async function disconnectMainDB(): Promise<void> {
  const state = cache.main;
  if (state.closing) return state.closing;
  const closing = (async () => {
    await state.promise?.catch(() => undefined);
    await mongoose.connection.close();
    state.conn = null;
    state.promise = null;
  })();
  state.closing = closing;
  try {
    await closing;
  } finally {
    if (state.closing === closing) state.closing = null;
  }
}

export async function disconnectStudentDB(): Promise<void> {
  const state = cache.student;
  if (state.closing) return state.closing;
  const closing = (async () => {
    await state.promise?.catch(() => undefined);
    if (state.conn) await state.conn.destroy();
    state.conn = null;
    state.promise = null;
  })();
  state.closing = closing;
  try {
    await closing;
  } finally {
    if (state.closing === closing) state.closing = null;
  }
}

export async function disconnectDB(): Promise<void> {
  await Promise.all([disconnectMainDB(), disconnectStudentDB()]);
}
