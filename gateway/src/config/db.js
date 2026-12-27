/**
 * ============================================================
 * MongoDB Connection Module
 * ============================================================
 * Establishes and manages the Mongoose connection to MongoDB.
 * Includes retry logic for containerized environments where
 * MongoDB may not be immediately available on startup.
 *
 * Collections used:
 *   - request_logs   : Every request's metadata (FR-1.2)
 *   - blacklist      : Blocked IP addresses (FR-1.4)
 *   - whitelist      : Trusted IP addresses (FR-1.4)
 *   - api_keys       : Static API key records (FR-1.1)
 * ============================================================
 */

const mongoose = require('mongoose');
const config = require('./index');

/**
 * Connect to MongoDB with automatic retry.
 * In Docker Compose, MongoDB may take a few seconds to become
 * ready even after its healthcheck passes — retries handle this.
 *
 * @param {number} retries - Number of connection attempts remaining
 * @param {number} delay   - Milliseconds to wait between retries
 */
const connectMongoDB = async (retries = 5, delay = 3000) => {
  for (let attempt = 1; attempt <= retries; attempt++) {
    try {
      await mongoose.connect(config.mongo.uri, {
        dbName: config.mongo.dbName,
      });
      console.log(`✅ MongoDB connected successfully (attempt ${attempt})`);
      return;
    } catch (err) {
      console.error(`❌ MongoDB connection attempt ${attempt}/${retries} failed:`, err.message);
      if (attempt === retries) {
        console.error('💀 Could not connect to MongoDB after all retries. Exiting.');
        process.exit(1);
      }
      // Wait before retrying
      await new Promise((resolve) => setTimeout(resolve, delay));
    }
  }
};

/**
 * Ensure critical indexes are aligned with the current schema/env config.
 * Specifically upgrades an existing non-TTL { timestamp: 1 } index on
 * request_logs (from Phase 1/2) or updates expireAfterSeconds if
 * LOG_RETENTION_DAYS changed, avoiding MongoDB IndexOptionsConflict errors.
 */
const ensureIndexes = async () => {
  try {
    const RequestLog = require('../models/RequestLog');
    const SecurityAlert = require('../models/SecurityAlert');

    const expectedTtlSeconds = config.logRetentionDays * 24 * 60 * 60;
    const hasCollection = await mongoose.connection.db
      .listCollections({ name: 'request_logs' })
      .hasNext();

    if (hasCollection) {
      const collection = mongoose.connection.collection('request_logs');
      const indexes = await collection.indexes();
      const timestampIdx = indexes.find(
        (idx) => idx.key && Object.keys(idx.key).length === 1 && idx.key.timestamp === 1
      );

      if (timestampIdx && timestampIdx.expireAfterSeconds !== expectedTtlSeconds) {
        await collection.dropIndex(timestampIdx.name);
        console.log(
          `🔄 Dropped legacy index "${timestampIdx.name}" on request_logs to apply TTL=${expectedTtlSeconds}s (${config.logRetentionDays}d)`
        );
      }
    }

    await Promise.all([
      RequestLog.createIndexes(),
      SecurityAlert.createIndexes(),
    ]);
    console.log(`✅ MongoDB indexes ensured (request_logs TTL: ${config.logRetentionDays} days)`);
  } catch (err) {
    console.error('⚠️  Failed to ensure MongoDB indexes:', err.message);
  }
};

module.exports = connectMongoDB;
module.exports.ensureIndexes = ensureIndexes;
