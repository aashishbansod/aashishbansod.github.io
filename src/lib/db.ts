import "server-only";
import mongoose, {
  type Connection,
  type ConnectOptions,
} from "mongoose";
const IS_PRODUCTION = process.env.NODE_ENV === "production";
const MAX_CONNECT_ATTEMPTS = 3;
const RETRY_BASE_DELAY_MS = 750;
const MAX_RETRY_DELAY_MS = 4000;
const CONNECTED_STATE = 1;
const CONNECTING_STATE = 2;
const DISCONNECTED_STATE = 0;
function boundedEnv(name: string, fallback: number, min: number, max: number): number {
  const raw = process.env[name]?.trim();
  if (!raw) return fallback;
  const value = Number(raw);
  if (!/^\d+$/.test(raw) || !Number.isSafeInteger(value) || value < min || value > max) {
    throw new Error(`Invalid ${name} configuration.`);
  }
  return value;
}
function connectionOptions(poolVariable: string): ConnectOptions {
  return {
  autoIndex: !IS_PRODUCTION,
  maxPoolSize: boundedEnv(poolVariable, IS_PRODUCTION ? 10 : 20, 2, 50),
  maxConnecting: 4,
  minPoolSize: 0,
  maxIdleTimeMS: 60_000,
  waitQueueTimeoutMS: boundedEnv("MONGODB_WAIT_QUEUE_TIMEOUT_MS", 15_000, 1000, 30_000),
  serverSelectionTimeoutMS: 10_000,
  connectTimeoutMS: 10_000,
  socketTimeoutMS: 45_000,
  bufferCommands: false,
  retryWrites: true,
  };
}
interface MainConnectionCache {
  conn: typeof mongoose | null;
  promise: Promise<typeof mongoose> | null;
}
interface StudentConnectionCache {
  conn: Connection | null;
  promise: Promise<Connection> | null;
}
interface MongoErrorDetails {
  name: string;
  code?: string;
  codeName?: string;
  message: string;
}
declare global {
  var mongoRecoveryIndexTasks: WeakMap<NonNullable<Connection["db"]>, Promise<void>> | undefined;
  var mongoObservedConnections: WeakSet<Connection> | undefined;
  var mongooseConnection: MainConnectionCache | undefined;
  var studentMongooseConnection: StudentConnectionCache | undefined;
}
const mainCache: MainConnectionCache =
  globalThis.mongooseConnection ?? {
    conn: null,
    promise: null,
  };
const studentCache: StudentConnectionCache =
  globalThis.studentMongooseConnection ?? {
    conn: null,
    promise: null,
  };
globalThis.mongooseConnection = mainCache;
globalThis.studentMongooseConnection = studentCache;
function readEnv(name: string): string {
  return process.env[name]?.trim() ?? "";
}
function readFirstEnv(...names: string[]): string {
  for (const name of names) {
    const value = readEnv(name);
    if (value) return value;
  }
  return "";
}
function requireMongoUri(
  uri: string,
  variableName: string,
): string {
  if (!uri) {
    throw new Error(
      `Missing ${variableName} in environment configuration.`,
    );
  }
  if (!/^mongodb(?:\+srv)?:\/\//i.test(uri)) {
    throw new Error(
      `${variableName} must start with mongodb:// or mongodb+srv://.`,
    );
  }
  return uri;
}
function requireDatabaseName(
  name: string,
  variableName: string,
): string {
  const normalized = name.trim();
  if (
    !normalized ||
    Buffer.byteLength(normalized, "utf8") > 63 ||
    /[./\\ "$*<>:|?\x00-\x1f\x7f]/.test(normalized)
  ) {
    throw new Error(
      `${variableName} contains an invalid MongoDB database name.`,
    );
  }
  return normalized;
}
function assertDatabaseIdentity(connection: Connection, expected: string): void {
  if (connection.db?.databaseName !== expected) {
    throw new Error("MongoDB connection database identity mismatch.");
  }
}
function isConnectionConnected(
  connection: Connection,
): boolean {
  return (
    connection.readyState === CONNECTED_STATE &&
    Boolean(connection.db)
  );
}
function isMainConnected(): boolean {
  return (
    mongoose.connection.readyState === CONNECTED_STATE &&
    Boolean(mongoose.connection.db)
  );
}
const observedConnections = globalThis.mongoObservedConnections ??= new WeakSet<Connection>();
function attachMainConnectionListeners(): void {
  if (observedConnections.has(mongoose.connection)) return;
  observedConnections.add(mongoose.connection);
  mongoose.connection.on("error", (error: unknown) => {
    logConnectionFailure("Main runtime", error);
  });
  mongoose.connection.on("disconnected", () => {
    console.error("[MongoDB:Main] Connection disconnected.");
  });
  mongoose.connection.on("reconnected", () => {
    console.info("[MongoDB:Main] Connection restored.");
  });
}
function getMongoErrorDetails(
  error: unknown,
): MongoErrorDetails {
  const value = error as
    | {
        name?: unknown;
        code?: unknown;
        codeName?: unknown;
        message?: unknown;
      }
    | null
    | undefined;
  const details: MongoErrorDetails = {
    name:
      typeof value?.name === "string"
        ? value.name
        : "ConnectionError",
    message:
      typeof value?.message === "string"
        ? value.message.slice(0, 500)
        : "Unknown MongoDB connection error.",
  };
  if (
    typeof value?.code === "string" ||
    typeof value?.code === "number"
  ) {
    details.code = String(value.code);
  }
  if (typeof value?.codeName === "string") {
    details.codeName = value.codeName;
  }
  return details;
}
function logConnectionFailure(
  label: string,
  error: unknown,
  attempt?: number,
): void {
  const details = getMongoErrorDetails(error);
  console.error(`[MongoDB:${label}] Connection failed`, {
    name: details.name,
    ...(details.code ? { code: details.code } : {}),
    ...(details.codeName
      ? { codeName: details.codeName }
      : {}),
    ...(attempt
      ? {
          attempt,
          maxAttempts: MAX_CONNECT_ATTEMPTS,
        }
      : {}),
  });
}
function delay(milliseconds: number): Promise<void> {
  return new Promise((resolve) => {
    setTimeout(resolve, milliseconds);
  });
}
function isAuthenticationError(error: unknown): boolean {
  const details = getMongoErrorDetails(error);
  const name = details.name.toLowerCase();
  const message = details.message.toLowerCase();
  const code = (details.code ?? "").toLowerCase();
  return (
    code === "18" ||
    code === "authenticationfailed" ||
    name.includes("authentication") ||
    name.includes("auth") ||
    message.includes("authentication failed") ||
    message.includes("bad auth")
  );
}
function isRetryableConnectionError(
  error: unknown,
): boolean {
  if (isAuthenticationError(error)) {
    return false;
  }
  const details = getMongoErrorDetails(error);
  const name = details.name.toLowerCase();
  const message = details.message.toLowerCase();
  const code = (details.code ?? "").toLowerCase();
  return (
    name.includes("serverselection") ||
    name.includes("network") ||
    name.includes("timeout") ||
    name.includes("topologyclosed") ||
    name.includes("mongonotconnected") ||
    name.includes("connection") ||
    code === "econnreset" ||
    code === "econnrefused" ||
    code === "ehostunreach" ||
    code === "enotfound" ||
    code === "etimedout" ||
    code === "eai_again" ||
    message.includes("server selection") ||
    message.includes("timed out") ||
    message.includes("connection closed") ||
    message.includes("connection reset") ||
    message.includes("network is unreachable")
  );
}
function createSafeConnectionError(
  label: string,
  error: unknown,
): Error {
  const details = getMongoErrorDetails(error);
  const wrapped = new Error(
    `Unable to connect to the ${label} database. Check its URI, credentials, Atlas Network Access, DNS, database name and cluster status. Cause: ${details.name}${details.code ? ` (${details.code})` : ""}.`,
  );
  wrapped.name = "MongoDBConnectionError";
  return wrapped;
}
function getRetryDelay(attempt: number): number {
  return Math.min(
    RETRY_BASE_DELAY_MS * 2 ** (attempt - 1) + Math.floor(Math.random() * 250),
    MAX_RETRY_DELAY_MS,
  );
}
async function closeMainConnection(): Promise<void> {
  const connection = mongoose.connection;
  if (connection.readyState === DISCONNECTED_STATE) {
    mainCache.conn = null;
    return;
  }
  try {
    await connection.close();
  } catch (error) {
    logConnectionFailure("Main cleanup", error);
    throw error;
  } finally {
    mainCache.conn = null;
  }
}
async function connectMainWithRetry(): Promise<typeof mongoose> {
  const uri = requireMongoUri(
    readEnv("MONGODB_URI"),
    "MONGODB_URI",
  );
  const databaseName = requireDatabaseName(
    readFirstEnv(
      "ADMIN_MONGODB_DATABASE",
      "MONGODB_DATABASE",
    ) || "cybernet_careers",
    "ADMIN_MONGODB_DATABASE/MONGODB_DATABASE",
  );
  let lastError: unknown;
  for (
    let attempt = 1;
    attempt <= MAX_CONNECT_ATTEMPTS;
    attempt += 1
  ) {
    try {
      if (isMainConnected()) {
        mainCache.conn = mongoose;
        return mongoose;
      }
      if (
        mongoose.connection.readyState === CONNECTING_STATE
      ) {
        try {
          await mongoose.connection.asPromise();
          if (isMainConnected()) {
            mainCache.conn = mongoose;
            return mongoose;
          }
        } catch (error) {
          lastError = error;
          if (!isRetryableConnectionError(error)) {
            throw error;
          }
        }
      }
      if (
        mongoose.connection.readyState !== DISCONNECTED_STATE
      ) {
        await closeMainConnection();
      }
      const connected = await mongoose.connect(uri, {
        ...connectionOptions("ADMIN_MONGODB_MAX_POOL_SIZE"),
        dbName: databaseName,
      });
      if (!isMainConnected()) {
        throw new Error(
          "Main MongoDB connection did not reach ready state.",
        );
      }
      mainCache.conn = connected;
      return connected;
    } catch (error) {
      lastError = error;
      mainCache.conn = null;
      logConnectionFailure("Main", error, attempt);
      if (
        attempt >= MAX_CONNECT_ATTEMPTS ||
        !isRetryableConnectionError(error)
      ) {
        break;
      }
      if (
        mongoose.connection.readyState !== DISCONNECTED_STATE
      ) {
        try {
          await closeMainConnection();
        } catch (cleanupError) {
          logConnectionFailure(
            "Main retry cleanup",
            cleanupError,
          );
        }
      }
      await delay(getRetryDelay(attempt));
    }
  }
  throw createSafeConnectionError("Main", lastError);
}
const recoveryIndexTasks = globalThis.mongoRecoveryIndexTasks ??= new WeakMap<NonNullable<Connection["db"]>, Promise<void>>();
export async function ensurePasswordRecoveryIndexes(connection: Connection = mongoose.connection): Promise<void> {
  const db = connection.db;
  if (!db || !isConnectionConnected(connection) || connection !== mongoose.connection) {
    throw new Error("PASSWORD_RECOVERY_DATABASE_UNAVAILABLE");
  }
  const existing = recoveryIndexTasks.get(db);
  if (existing) return existing;
  const pending = (async () => {
    const tokens = db.collection("password_recovery_tokens");
    const limits = db.collection("password_recovery_limits");
    await tokens.createIndex({ expiresAt: 1 }, { expireAfterSeconds: 0, name: "expiresAt_1" });
    await tokens.createIndex({ tokenHash: 1 }, { unique: true, name: "tokenHash_1" });
    await limits.createIndex({ expiresAt: 1 }, { expireAfterSeconds: 0, name: "expiresAt_1" });
  })();
  recoveryIndexTasks.set(db, pending);
  try {
    await pending;
  } catch (error) {
    if (recoveryIndexTasks.get(db) === pending) recoveryIndexTasks.delete(db);
    logConnectionFailure("Password recovery indexes", error);
    throw new Error("PASSWORD_RECOVERY_INDEXES_UNAVAILABLE");
  }
}
async function connectMainDatabase(): Promise<typeof mongoose> {
  attachMainConnectionListeners();
  if (isMainConnected()) {
    mainCache.conn = mongoose;
    return mongoose;
  }
  if (mainCache.promise) {
    return mainCache.promise;
  }
  const pending = connectMainWithRetry();
  mainCache.promise = pending;
  try {
    return await pending;
  } finally {
    if (mainCache.promise === pending) {
      mainCache.promise = null;
    }
  }
}
export async function connectDB(): Promise<typeof mongoose> {
  const connected = await connectMainDatabase();
  assertDatabaseIdentity(connected.connection, requireDatabaseName(
    readFirstEnv("ADMIN_MONGODB_DATABASE", "MONGODB_DATABASE") || "cybernet_careers",
    "ADMIN_MONGODB_DATABASE/MONGODB_DATABASE",
  ));
  if (process.env.PASSWORD_RECOVERY_ENABLED === "true") {
    await ensurePasswordRecoveryIndexes(connected.connection);
  }
  return connected;
}
async function closeStudentConnection(
  connection: Connection,
): Promise<void> {
  try {
    await connection.destroy();
  } catch (error) {
    logConnectionFailure(
      "Student Operations cleanup",
      error,
    );
    throw error;
  }
}
function attachStudentConnectionListeners(
  connection: Connection,
): void {
  if (observedConnections.has(connection)) return;
  observedConnections.add(connection);
  connection.on("error", (error: unknown) => {
    logConnectionFailure(
      "Student Operations runtime",
      error,
    );
  });
  connection.on("disconnected", () => {
    if (studentCache.conn === connection) {
      console.error(
        "[MongoDB:Student Operations] Connection disconnected.",
      );
    }
  });
  connection.on("reconnected", () => {
    if (studentCache.conn === connection) {
      console.info(
        "[MongoDB:Student Operations] Connection restored.",
      );
    }
  });
}
async function connectStudentWithRetry(): Promise<Connection> {
  const uri = requireMongoUri(
    readEnv("STUDENT_MONGODB_URI"),
    "STUDENT_MONGODB_URI",
  );
  const databaseName = requireDatabaseName(
    readEnv("STUDENT_MONGODB_DATABASE") ||
      "cybernet_student",
    "STUDENT_MONGODB_DATABASE",
  );
  const mainDatabaseName = requireDatabaseName(
    readFirstEnv("ADMIN_MONGODB_DATABASE", "MONGODB_DATABASE") || "cybernet_careers",
    "ADMIN_MONGODB_DATABASE/MONGODB_DATABASE",
  );
  if (databaseName.toLowerCase() === mainDatabaseName.toLowerCase()) {
    throw new Error("Main and Student Operations database names must be distinct.");
  }
  let lastError: unknown;
  for (
    let attempt = 1;
    attempt <= MAX_CONNECT_ATTEMPTS;
    attempt += 1
  ) {
    let connection: Connection | null = null;
    try {
      const existing = studentCache.conn;
      if (existing && isConnectionConnected(existing)) {
        return existing;
      }
      if (
        existing &&
        existing.readyState === CONNECTING_STATE
      ) {
        try {
          await existing.asPromise();
          if (isConnectionConnected(existing)) {
            return existing;
          }
        } catch (error) {
          lastError = error;
          if (!isRetryableConnectionError(error)) {
            throw error;
          }
        }
      }
      if (
        existing
      ) {
        await closeStudentConnection(existing);
      }
      if (studentCache.conn === existing) {
        studentCache.conn = null;
      }
      connection = mongoose.createConnection(uri, {
        ...connectionOptions("STUDENT_MONGODB_MAX_POOL_SIZE"),
        dbName: databaseName,
      });
      studentCache.conn = connection;
      attachStudentConnectionListeners(connection);
      const connected = await connection.asPromise();
      if (!isConnectionConnected(connected)) {
        throw new Error(
          "Student Operations MongoDB connection did not reach ready state.",
        );
      }
      studentCache.conn = connected;
      return connected;
    } catch (error) {
      lastError = error;
      if (connection) {
        if (studentCache.conn === connection) {
          studentCache.conn = null;
        }
        try {
          await closeStudentConnection(connection);
        } catch (cleanupError) {
          logConnectionFailure(
            "Student Operations retry cleanup",
            cleanupError,
          );
        }
      }
      logConnectionFailure(
        "Student Operations",
        error,
        attempt,
      );
      if (
        attempt >= MAX_CONNECT_ATTEMPTS ||
        !isRetryableConnectionError(error)
      ) {
        break;
      }
      await delay(getRetryDelay(attempt));
    }
  }
  throw createSafeConnectionError(
    "Student Operations",
    lastError,
  );
}
export async function connectStudentDB(): Promise<Connection> {
  const expected = requireDatabaseName(
    readEnv("STUDENT_MONGODB_DATABASE") || "cybernet_student",
    "STUDENT_MONGODB_DATABASE",
  );
  const main = requireDatabaseName(
    readFirstEnv("ADMIN_MONGODB_DATABASE", "MONGODB_DATABASE") || "cybernet_careers",
    "ADMIN_MONGODB_DATABASE/MONGODB_DATABASE",
  );
  if (expected.toLowerCase() === main.toLowerCase()) {
    throw new Error("Main and Student Operations database names must be distinct.");
  }
  const validate = (connection: Connection): Connection => {
    if (connection === mongoose.connection) {
      throw new Error("Student Operations requires an independent MongoDB connection.");
    }
    assertDatabaseIdentity(connection, expected);
    return connection;
  };
  const cached = studentCache.conn;
  if (cached && isConnectionConnected(cached)) {
    return validate(cached);
  }
  if (studentCache.promise) {
    return validate(await studentCache.promise);
  }
  const pending = connectStudentWithRetry();
  studentCache.promise = pending;
  try {
    return validate(await pending);
  } finally {
    if (studentCache.promise === pending) {
      studentCache.promise = null;
    }
  }
}
export function isDBConnected(): boolean {
  return isMainConnected();
}
export function isStudentDBConnected(): boolean {
  return Boolean(
    studentCache.conn &&
      isConnectionConnected(studentCache.conn),
  );
}
export function getDBState(): number {
  return mongoose.connection.readyState;
}
export function getStudentDBState(): number {
  return studentCache.conn?.readyState ?? DISCONNECTED_STATE;
}
export async function disconnectDB(): Promise<void> {
  const pendingConnections: Promise<unknown>[] = [];
  if (mainCache.promise) {
    pendingConnections.push(mainCache.promise);
  }
  if (studentCache.promise) {
    pendingConnections.push(studentCache.promise);
  }
  await Promise.allSettled(pendingConnections);
  const mainConnection = mongoose.connection;
  const studentConnection = studentCache.conn;
  const closeTasks: Promise<unknown>[] = [];
  if (
    mainConnection.readyState !== DISCONNECTED_STATE
  ) {
    closeTasks.push(mainConnection.close());
  }
  if (
    studentConnection &&
    studentConnection !== mainConnection
  ) {
    closeTasks.push(studentConnection.destroy());
  }
  const results = await Promise.allSettled(closeTasks);
  mainCache.conn = null;
  mainCache.promise = null;
  studentCache.conn = null;
  studentCache.promise = null;
  const failure = results.find(
    (
      result,
    ): result is PromiseRejectedResult =>
      result.status === "rejected",
  );
  if (failure) {
    throw failure.reason;
  }
}
export default connectDB;
