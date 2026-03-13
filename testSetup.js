// testSetup.js
const mongoose = require('mongoose');
const dotenv = require('dotenv');

dotenv.config();

// Use test database
process.env.MONGODB_URI = process.env.MONGODB_URI || 'mongodb://localhost:27017/oidc-idp-test';
process.env.SESSION_SECRET = process.env.SESSION_SECRET || 'test-session-secret';
process.env.PROVIDER_URL = process.env.PROVIDER_URL || 'http://localhost:3001';
process.env.PORT = '3001'; // Use different port for tests

beforeAll(async () => {
  // Connect to test database
  if (mongoose.connection.readyState === 0) {
    await mongoose.connect(process.env.MONGODB_URI);
  }
});

afterAll(async () => {
  // Clean up and close connection
  await mongoose.connection.close();
});
