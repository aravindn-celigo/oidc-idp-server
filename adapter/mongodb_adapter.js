// adapter/mongodb_adapter.js
// import { MongoClient } from 'mongodb';
const { MongoClient } = require('mongodb');

class MongoAdapter {
  constructor(name) {
    this.name = name;
    // Initialize MongoDB connection
  }

  async upsert(id, payload, expiresIn) {
    // Implement upsert logic
  }

  async find(id) {
    // Implement find logic
  }

  async findByUserCode(userCode) {
    // Implement findByUserCode logic
  }

  async destroy(id) {
    // Implement destroy logic
  }

  async revokeByGrantId(grantId) {
    // Implement revokeByGrantId logic
  }
}
module.exports = MongoAdapter;