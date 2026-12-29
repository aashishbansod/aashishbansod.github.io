import mongoose from "mongoose";
import { aggregate } from "mingo";
import sift from "sift";

// Driver double for route tests on hosts without mongod. No transaction or index guarantees.
export function installMemoryStore() {
  const collections = new Map();
  const { serialize, deserialize } = mongoose.mongo.BSON;
  const clone = value => deserialize(serialize(value));
  // mingo has no BSON ObjectId conversion for $toString.
  function plain(value) {
    if (value instanceof mongoose.Types.ObjectId) return String(value);
    if (Array.isArray(value)) return value.map(plain);
    if (value && Object.getPrototypeOf(value) === Object.prototype)
      return Object.fromEntries(Object.entries(value).map(([k,v]) => [k, plain(v)]));
    return value;
  }
  function collection(name) {
    if (collections.has(name)) return collections.get(name);
    const rows = [];
    const api = {
      rows,
      aggregate(pipeline) {
        return { toArray: async () => aggregate(rows.map(plain), pipeline, { collectionResolver: key => collection(key).rows.map(plain) }) };
      },
      async insertOne(value) {
        const row = clone(value);
        row._id ??= new mongoose.Types.ObjectId();
        rows.push(row);
        return { acknowledged: true, insertedId: row._id };
      },
      async insertMany(values) {
        for (const value of values) await api.insertOne(value);
        return { acknowledged: true, insertedCount: values.length };
      },
      async countDocuments(filter) { return rows.filter(sift(filter)).length; },
      find(filter, opts = {}) {
        let matches = rows.filter(sift(filter));
        if (opts.limit) matches = matches.slice(0, opts.limit);
        let offset = 0;
        return {
          async next() { return (await this.toArray())[offset++] ?? null; },
          async close() { offset = matches.length; },
          async toArray() {
          return matches.map(row => {
            const copy = clone(row);
            const fields = opts.projection ?? {};
            const inclusion = Object.values(fields).includes(1);
            for (const key of Object.keys(copy)) {
              if (fields[key] === 0 || (inclusion && key !== "_id" && !(key in fields) && !Object.keys(fields).some(field => field.startsWith(key + ".")))) delete copy[key];
            }
            return copy;
          });
        } };
      },
      async findOne(filter, opts) { return (await api.find(filter, opts).toArray())[0] ?? null; },
      async deleteOne(filter) {
        const index = rows.findIndex(sift(filter));
        if (index >= 0) rows.splice(index, 1);
        return { acknowledged: true, deletedCount: index >= 0 ? 1 : 0 };
      },
      async findOneAndUpdate(filter, update, opts) {
        const row = rows.find(sift(filter));
        if (!row) return null;
        await api.updateOne(filter, update);
        return api.findOne({ _id: row._id }, opts);
      },
      async updateOne(filter, update, opts = {}) {
        let row = rows.find(sift(filter));
        if (!row && opts.upsert) {
          row = { _id: new mongoose.Types.ObjectId(), ...clone(filter), ...clone(update.$setOnInsert ?? {}) };
          rows.push(row);
        }
        if (!row) return { acknowledged: true, matchedCount: 0, modifiedCount: 0 };
        for (const [op, changes] of Object.entries(clone(update))) {
          for (const [key, value] of Object.entries(changes)) {
            if (op === "$set") row[key] = value;
            else if (op === "$inc") row[key] = (row[key] ?? 0) + value;
            else if (op === "$unset") delete row[key];
            else if (op === "$push") {
              (row[key] ??= []).push(...(value.$each ?? [value]));
              if (value.$slice !== undefined) row[key] = value.$slice < 0
                ? row[key].slice(value.$slice) : row[key].slice(0, value.$slice);
            }
            else if (op !== "$setOnInsert") throw new Error("Unsupported mock update " + op);
          }
        }
        return { acknowledged: true, matchedCount: 1, modifiedCount: 1, upsertedCount: 0 };
      },
    };
    collections.set(name, api);
    return api;
  }
  mongoose.set("autoIndex", false);
  mongoose.set("autoCreate", false);
  mongoose.connection.db = { databaseName: "careers_test", collection };
  mongoose.connection.name = "careers_test";
  mongoose.connection.readyState = 1;
  const operations = mongoose.createConnection();
  operations.db = { databaseName: "operations_test", collection };
  operations.readyState = 1;
  globalThis.studentMongooseConnection = { conn: operations, promise: null };
  class Session {
    inTransaction() { return true; }
    async withTransaction(fn) { return fn(); }
    async endSession() {}
  }
  mongoose.connection.startSession = async () => new Session();
}
