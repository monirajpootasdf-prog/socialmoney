'use strict';

const { MongoClient } = require('mongodb');

const names = [
  'users', 'sessions', 'registration_keys', 'tasks', 'submissions', 'ledger',
  'withdrawals', 'webinars', 'webinar_requests', 'advertisers',
  'advertiser_campaigns', 'advertiser_transactions', 'password_reset_requests',
  'chat_threads', 'chat_messages', 'site_settings', 'customer_reviews', 'payout_proofs',
  'coin_keys', 'coin_transactions', 'coin_price_history', 'jobs', 'job_applications',
  'advertiser_registration_keys', 'advertiser_balance_keys', 'withdrawal_complaints',
  'submission_screenshots'
];

function normalizeMongoUri(value) {
  const uri = String(value).trim().replace(/^(['"])(.*)\1$/, '$2');
  const scheme = uri.match(/^mongodb(?:\+srv)?:\/\//i);
  if (!scheme) throw new Error('MONGODB_URI must start with mongodb:// or mongodb+srv://.');
  const remainder = uri.slice(scheme[0].length);
  const separator = remainder.lastIndexOf('@');
  if (separator < 1) throw new Error('MONGODB_URI must include database username, password, and host.');
  const credentials = remainder.slice(0, separator);
  const hostAndPath = remainder.slice(separator + 1);
  const colon = credentials.indexOf(':');
  if (colon < 1 || !hostAndPath) throw new Error('MONGODB_URI must include database username, password, and host.');
  const encodeCredential = credential => {
    try {
      return encodeURIComponent(decodeURIComponent(credential));
    } catch {
      return encodeURIComponent(credential);
    }
  };
  const username = encodeCredential(credentials.slice(0, colon));
  const password = encodeCredential(credentials.slice(colon + 1));
  return `${scheme[0].toLowerCase()}${username}:${password}@${hostAndPath}`;
}

function createMemoryStore() {
  let state = Object.fromEntries(names.map(name => [name, []]));
  let counters = Object.fromEntries(names.map(name => [name, 0]));

  function matches(document, filter = {}) {
    return Object.entries(filter).every(([key, expected]) => {
      if (key === '$or') return expected.some(item => matches(document, item));
      if (key === '$and') return expected.every(item => matches(document, item));
      const actual = document[key];
      if (expected && typeof expected === 'object' && !Array.isArray(expected)) {
        return Object.entries(expected).every(([operator, value]) => {
          if (operator === '$ne') return actual !== value;
          if (operator === '$in') return value.includes(actual);
          if (operator === '$gt') return actual > value;
          if (operator === '$gte') return actual >= value;
          if (operator === '$lt') return actual < value;
          if (operator === '$lte') return actual <= value;
          if (operator === '$exists') return value ? actual !== undefined : actual === undefined;
          return false;
        });
      }
      return actual === expected;
    });
  }

  function view() {
    return {
      async findOne(name, filter = {}, options = {}) {
        const row = state[name].find(item => matches(item, filter));
        return row ? { ...row } : null;
      },
      async find(name, filter = {}, options = {}) {
        let rows = state[name].filter(item => matches(item, filter)).map(item => ({ ...item }));
        if (options.sort) {
          const [[field, direction]] = Object.entries(options.sort);
          rows.sort((a, b) => (a[field] > b[field] ? 1 : a[field] < b[field] ? -1 : 0) * direction);
        }
        return options.limit === undefined ? rows : rows.slice(0, options.limit);
      },
      async insert(name, document) {
        const row = { ...document, id: document.id === undefined ? ++counters[name] : document.id };
        counters[name] = Math.max(counters[name], row.id);
        state[name].push(row);
        return { ...row };
      },
      async updateOne(name, filter, update) {
        const row = state[name].find(item => matches(item, filter));
        if (!row) return { matchedCount: 0, modifiedCount: 0 };
        Object.assign(row, update.$set || {});
        for (const [key, value] of Object.entries(update.$inc || {})) row[key] = (row[key] || 0) + value;
        for (const key of update.$unset || []) delete row[key];
        return { matchedCount: 1, modifiedCount: 1 };
      },
      async deleteOne(name, filter) {
        const index = state[name].findIndex(item => matches(item, filter));
        if (index < 0) return { deletedCount: 0 };
        state[name].splice(index, 1);
        return { deletedCount: 1 };
      },
      async deleteMany(name, filter = {}) {
        const oldLength = state[name].length;
        state[name] = state[name].filter(item => !matches(item, filter));
        return { deletedCount: oldLength - state[name].length };
      },
      async count(name, filter = {}) {
        return state[name].filter(item => matches(item, filter)).length;
      },
      async transaction(callback) {
        const previousState = state;
        const previousCounters = counters;
        state = Object.fromEntries(names.map(name => [name, previousState[name].map(row => ({ ...row }))]));
        counters = { ...previousCounters };
        try {
          return await callback(view());
        } catch (error) {
          state = previousState;
          counters = previousCounters;
          throw error;
        }
      },
      async close() {}
    };
  }

  return view();
}

async function createMongoStore(uri, databaseName = 'worknest') {
  if (!uri) throw new Error('MONGODB_URI is required.');
  const client = new MongoClient(normalizeMongoUri(uri), { serverSelectionTimeoutMS: 10000 });
  await client.connect();
  const database = client.db(databaseName);
  try {
    const existingCollections = new Set((await database.listCollections({}, { nameOnly: true }).toArray()).map(collection => collection.name));
    for (const name of [...names, 'counters']) {
      if (!existingCollections.has(name)) await database.createCollection(name);
    }
  } catch (error) {
    await client.close();
    throw new Error(`MongoDB collection initialization failed: ${error.message}`);
  }
  const indexes = [
    ['users', { mobile: 1 }, { unique: true, partialFilterExpression: { mobile: { $type: 'string' } } }],
    ['users', { referral_code: 1 }, { unique: true, sparse: true }],
    ['sessions', { token: 1 }, { unique: true }],
    ['registration_keys', { key_hash: 1 }, { unique: true }],
    ['submissions', { task_id: 1, user_id: 1 }, { unique: true }],
    ['advertisers', { email: 1 }, { unique: true }],
    ['withdrawals', { transaction_id_hash: 1 }, { unique: true, sparse: true }],
    ['customer_reviews', { withdrawal_id: 1 }, { unique: true }],
    ['payout_proofs', { withdrawal_id: 1 }, { unique: true }],
    ['payout_proofs', { transaction_id_hash: 1 }, { unique: true }],
    ['coin_keys', { key_hash: 1 }, { unique: true }],
    ['advertiser_registration_keys', { key_hash: 1 }, { unique: true }],
    ['advertiser_balance_keys', { key_hash: 1 }, { unique: true }],
    ['coin_price_history', { date: 1, id: -1 }, {}],
    ['job_applications', { job_id: 1, user_id: 1 }, { unique: true }],
    ['job_applications', { user_id: 1, id: -1 }, {}],
    ['withdrawal_complaints', { withdrawal_id: 1 }, { unique: true }],
    ['submission_screenshots', { file: 1 }, { unique: true }]
  ];
  try {
    await Promise.all(indexes.map(([name, key, options]) => database.collection(name).createIndex(key, options)));
  } catch (error) {
    await client.close();
    throw new Error(`MongoDB index initialization failed: ${error.message}`);
  }

  function view(session) {
    const options = session ? { session } : {};
    return {
      async findOne(name, filter = {}) {
        return database.collection(name).findOne(filter, options);
      },
      async find(name, filter = {}, queryOptions = {}) {
        let cursor = database.collection(name).find(filter, options);
        if (queryOptions.sort) cursor = cursor.sort(queryOptions.sort);
        if (queryOptions.limit !== undefined) cursor = cursor.limit(queryOptions.limit);
        return cursor.toArray();
      },
      async insert(name, document) {
        const row = { ...document };
        if (row.id === undefined) {
          const counter = await database.collection('counters').findOneAndUpdate(
            { _id: name },
            { $inc: { value: 1 } },
            { ...options, upsert: true, returnDocument: 'after' }
          );
          const counterDocument = counter?.value && typeof counter.value === 'object' ? counter.value : counter;
          row.id = counterDocument.value;
        }
        await database.collection(name).insertOne(row, options);
        return row;
      },
      async updateOne(name, filter, update) {
        const result = await database.collection(name).updateOne(filter, update, options);
        return { matchedCount: result.matchedCount, modifiedCount: result.modifiedCount };
      },
      async deleteOne(name, filter) {
        const result = await database.collection(name).deleteOne(filter, options);
        return { deletedCount: result.deletedCount };
      },
      async deleteMany(name, filter = {}) {
        const result = await database.collection(name).deleteMany(filter, options);
        return { deletedCount: result.deletedCount };
      },
      async count(name, filter = {}) {
        return database.collection(name).countDocuments(filter, options);
      },
      async transaction(callback) {
        if (session) return callback(this);
        const transactionSession = client.startSession();
        try {
          let result;
          await transactionSession.withTransaction(async () => {
            result = await callback(view(transactionSession));
          });
          return result;
        } finally {
          await transactionSession.endSession();
        }
      },
      async close() {
        if (!session) await client.close();
      }
    };
  }

  return view(null);
}

module.exports = { createMemoryStore, createMongoStore, normalizeMongoUri };
