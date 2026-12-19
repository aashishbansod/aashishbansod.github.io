/* eslint-disable @typescript-eslint/no-require-imports */

const { loadEnvConfig } = require("@next/env");
const mongoose = require("mongoose");
const { randomBytes, scryptSync } = require("node:crypto");
const readline = require("node:readline/promises");
const { stdin, stdout } = require("node:process");

loadEnvConfig(process.cwd());

const DATABASE_NAME = "cybernet_student";
const COLLECTION_NAME = "studentadmins";
const TARGET_ADMIN_ID = "CN-OPS-ADMIN-0001";
const EXPECTED_ROLE = "Student Operations Admin";

const PERMISSION_DEFAULTS = Object.freeze({
  dashboard: true,
  students: true,
  applications: true,
  internships: true,
  payments: true,
  certificates: true,
  reports: true,
  settings: false,
  reviewVerifiedPayments: false,
  approveInternships: false,
  rejectInternships: false,
  generateDashboardCredentials: false,
  activateStudentDashboard: false,
  suspendStudentDashboard: false,
  manageInternshipTasks: false,
  manageInternshipProjects: false,
  reviewCertificates: false,
  viewAuditHistory: false,
});

const APPROVAL_STATUSES = new Set([
  "pending",
  "approved",
  "rejected",
  "revoked",
]);

function generatePassword() {
  return `Cn!9${randomBytes(24).toString("base64url")}`;
}

function hashPassword(password) {
  if (
    typeof password !== "string" ||
    password.length < 10 ||
    password.length > 128
  ) {
    throw new Error("Invalid password length.");
  }

  const salt = randomBytes(32);

  const derivedKey = scryptSync(password, salt, 64, {
    N: 16384,
    r: 8,
    p: 1,
    maxmem: 64 * 1024 * 1024,
  });

  return [
    "scrypt",
    "16384",
    "8",
    "1",
    salt.toString("base64url"),
    derivedKey.toString("base64url"),
  ].join("$");
}

function normalizeUsername(value) {
  const username = value.trim().normalize("NFKC").toLowerCase();

  if (
    username.length < 3 ||
    username.length > 30 ||
    !/^[a-z0-9](?:[a-z0-9._-]*[a-z0-9])$/.test(username)
  ) {
    throw new Error("Invalid username.");
  }

  return username;
}

function validDate(value) {
  return (
    value instanceof Date &&
    Number.isFinite(value.getTime()) &&
    value.getTime() <= Date.now()
  );
}

function validVersion(value, fallback) {
  if (value === undefined || value === null) {
    return fallback;
  }

  if (
    !Number.isSafeInteger(value) ||
    value < 0 ||
    value >= Number.MAX_SAFE_INTEGER
  ) {
    throw new Error("Invalid existing account version.");
  }

  return value;
}

function exactField(document, path) {
  const value = path
    .split(".")
    .reduce((current, key) => current?.[key], document);

  return value === undefined
    ? { $exists: false }
    : value;
}

function buildPermissions(account, approvalStatus) {
  const permissions = {};

  for (const [key, defaultValue] of Object.entries(
    PERMISSION_DEFAULTS,
  )) {
    permissions[key] =
      typeof account.permissions?.[key] === "boolean"
        ? account.permissions[key]
        : defaultValue;
  }

  if (approvalStatus !== "approved") {
    for (const key of Object.keys(permissions)) {
      if (PERMISSION_DEFAULTS[key] === false) {
        permissions[key] = false;
      }
    }
  }

  if (
    approvalStatus === "rejected" ||
    approvalStatus === "revoked"
  ) {
    for (const key of Object.keys(permissions)) {
      permissions[key] = false;
    }
  }

  return permissions;
}

async function main() {
  const terminal = readline.createInterface({
    input: stdin,
    output: stdout,
  });

  let connection;

  try {
    const uri = process.env.STUDENT_MONGODB_URI?.trim();

    if (!uri) {
      throw new Error(
        "STUDENT_MONGODB_URI is missing from .env.local.",
      );
    }

    const configuredDatabase =
      process.env.STUDENT_MONGODB_DATABASE?.trim();

    if (
      configuredDatabase &&
      configuredDatabase !== DATABASE_NAME
    ) {
      throw new Error(
        "Configured Student database does not match the target.",
      );
    }

    connection = await mongoose
      .createConnection(uri, {
        dbName: DATABASE_NAME,
        serverSelectionTimeoutMS: 15000,
        connectTimeoutMS: 15000,
        socketTimeoutMS: 20000,
        maxPoolSize: 2,
        autoIndex: false,
        autoCreate: false,
      })
      .asPromise();

    if (
      connection.readyState !== 1 ||
      !connection.db ||
      connection.db.databaseName !== DATABASE_NAME
    ) {
      throw new Error("Student database connection failed.");
    }

    const collection =
      connection.db.collection(COLLECTION_NAME);

    const accounts = await collection
      .find({
        adminId: TARGET_ADMIN_ID,
        role: EXPECTED_ROLE,
      })
      .limit(2)
      .toArray();

    if (accounts.length !== 1) {
      throw new Error(
        "Expected exactly one matching Student Admin account.",
      );
    }

    const account = accounts[0];

    if (
      account.isActive !== true ||
      account.isEmailVerified !== true ||
      account.registrationStatus !== "active" ||
      !validDate(account.emailVerifiedAt) ||
      !validDate(account.registrationCompletedAt)
    ) {
      throw new Error(
        "Account is not an active, verified registration.",
      );
    }

    if (
      typeof account.password !== "string" ||
      !account.password
    ) {
      throw new Error("Existing password hash is missing.");
    }

    const approvalStatus =
      account.mainAdminApprovalStatus ?? "pending";

    if (!APPROVAL_STATUSES.has(approvalStatus)) {
      throw new Error(
        "Existing Main Admin approval status is invalid.",
      );
    }

    if (
      approvalStatus === "rejected" ||
      approvalStatus === "revoked"
    ) {
      throw new Error(
        "Account access was denied by Main Admin. Repair aborted.",
      );
    }

    if (
      approvalStatus === "approved" &&
      (
        !validDate(account.mainAdminApprovedAt) ||
        typeof account.mainAdminApprovedBy !== "string" ||
        !account.mainAdminApprovedBy.trim() ||
        account.mainAdminApprovedBy.trim().toUpperCase() ===
          TARGET_ADMIN_ID
      )
    ) {
      throw new Error(
        "Existing Main Admin approval evidence is invalid.",
      );
    }

    const currentUsername = normalizeUsername(
      account.username,
    );

    console.log("");
    console.log("CYBERNET STUDENT ADMIN ACCOUNT REPAIR");
    console.log("-------------------------------------");
    console.log("Database:", DATABASE_NAME);
    console.log("Admin ID:", TARGET_ADMIN_ID);
    console.log("Username:", currentUsername);
    console.log("Approval:", approvalStatus);
    console.log("");

    const usernameInput = await terminal.question(
      `New username [${currentUsername}]: `,
    );

    const username = normalizeUsername(
      usernameInput.trim() || currentUsername,
    );

    const duplicate = await collection.findOne(
      {
        _id: { $ne: account._id },
        username,
      },
      {
        projection: { _id: 1 },
      },
    );

    if (duplicate) {
      throw new Error("Username is already in use.");
    }

    const confirmation = await terminal.question(
      `Type ${TARGET_ADMIN_ID} to confirm account repair: `,
    );

    if (confirmation.trim() !== TARGET_ADMIN_ID) {
      console.log("Repair cancelled. No changes made.");
      return;
    }

    const now = new Date();
    const password = generatePassword();
    const passwordHash = hashPassword(password);

    const permissionsVersion = validVersion(
      account.permissionsVersion,
      1,
    );

    const sessionVersion = validVersion(
      account.security?.sessionVersion,
      0,
    );

    const permissions = buildPermissions(
      account,
      approvalStatus,
    );

    const actor = "local-account-repair";

    const reason =
      "One-time legacy account migration and password reset.";

    const fields = {
      username,
      password: passwordHash,
      mainAdminApprovalStatus: approvalStatus,
      permissions,
      permissionsVersion: permissionsVersion + 1,
      permissionsUpdatedAt: now,
      permissionsUpdatedBy: actor,
      permissionsUpdateReason: reason,
      emailOtpHash: null,
      emailOtpExpiresAt: null,
      emailOtpAttempts: 0,
      emailOtpResendCount: 0,
      "security.loginAttempts": 0,
      "security.accountLocked": false,
      "security.lockedUntil": null,
      "security.lastFailedLoginAt": null,
      "security.passwordChangedAt": now,
      "security.lastPasswordResetAt": now,
      "security.sessionVersion": sessionVersion + 1,
      "security.sessionsRevokedAt": now,
      "security.requiresPasswordChange": false,
      updatedAt: now,
      updatedBy: actor,
    };

    const nullableFields = [
      "mainAdminApprovedAt",
      "mainAdminReviewedAt",
      "mainAdminRejectedAt",
      "mainAdminRevokedAt",
      "suspendedAt",
      "security.lastSecurityReviewAt",
      "security.lastSuccessfulLoginAt",
    ];

    const stringFields = [
      "mainAdminApprovedBy",
      "mainAdminReviewedBy",
      "mainAdminApprovalReason",
      "mainAdminRejectedBy",
      "mainAdminRevokedBy",
      "mainAdminRevocationReason",
      "suspendedBy",
      "suspensionReason",
      "security.lastSecurityReviewBy",
    ];

    for (const path of nullableFields) {
      if (exactField(account, path)?.$exists === false) {
        fields[path] = null;
      }
    }

    for (const path of stringFields) {
      if (exactField(account, path)?.$exists === false) {
        fields[path] = "";
      }
    }

    const auditEntry = {
      action: "LEGACY_ACCOUNT_REPAIRED",
      performedBy: actor,
      performedByRole: "Local Maintenance",
      reason,
      targetStudentId: "",
      targetApplicationId: "",
      referenceId: TARGET_ADMIN_ID,
      createdAt: now,
    };

    const result = await collection.updateOne(
      {
        _id: account._id,
        adminId: TARGET_ADMIN_ID,
        role: EXPECTED_ROLE,
        username: account.username,
        password: account.password,
        isActive: true,
        isEmailVerified: true,
        registrationStatus: "active",
        mainAdminApprovalStatus: exactField(
          account,
          "mainAdminApprovalStatus",
        ),
        permissionsVersion: exactField(
          account,
          "permissionsVersion",
        ),
        "security.sessionVersion": exactField(
          account,
          "security.sessionVersion",
        ),
        updatedAt: exactField(account, "updatedAt"),
      },
      {
        $set: fields,
        $push: {
          auditHistory: {
            $each: [auditEntry],
            $slice: -200,
          },
        },
      },
      {
        upsert: false,
        writeConcern: { w: "majority" },
      },
    );

    if (
      result.matchedCount !== 1 ||
      result.modifiedCount !== 1
    ) {
      throw new Error(
        "Account changed concurrently. Repair not confirmed.",
      );
    }

    console.log("");
    console.log("ACCOUNT REPAIR COMPLETED");
    console.log("------------------------");
    console.log("Admin ID:", TARGET_ADMIN_ID);
    console.log("Username:", username);
    console.log("New password:", password);
    console.log("Main Admin approval:", approvalStatus);
    console.log(
      "Permissions version:",
      permissionsVersion + 1,
    );
    console.log("Previous sessions revoked.");
    console.log("");
    console.log(
      "Save the new password securely. Do not share it.",
    );

    if (approvalStatus === "pending") {
      console.log("");
      console.log(
        "Main Admin approval is required for operational access.",
      );
      console.log(
        "Open Main Admin > Settings > Student Operations Admins.",
      );
    }
  } catch (error) {
    const message =
      error instanceof Error
        ? error.message
        : "Unknown account repair error.";

    console.error(
      "ACCOUNT REPAIR FAILED:",
      message.replace(
        /mongodb(?:\+srv)?:\/\/[^\s]+/gi,
        "[REDACTED DATABASE URI]",
      ),
    );

    process.exitCode = 1;
  } finally {
    terminal.close();

    if (connection) {
      await connection.close();
    }
  }
}

main().catch(() => {
  console.error("Account repair could not be completed.");
  process.exitCode = 1;
});