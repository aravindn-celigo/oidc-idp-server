// app.js - Main entry point for the OIDC IDP Server
// This file uses server.js for the app setup and starts the server

const dotenv = require('dotenv');
dotenv.config();

const { createApp, connectDatabase } = require('./server');
const oidc = require('./oidcProvider');

// PROVIDER_URL=https://everywhere-key-cardiff-related.trycloudflare.com FORCE_HTTPS=true node app.js

// Start the server
connectDatabase().then(() => {
  const app = createApp(oidc);
  const PORT = process.env.PORT || 3000;
  app.listen(PORT, () => {
    console.log(`Server is running on ${process.env.PROVIDER_URL}`);
  });
}).catch(err => {
  console.error('Failed to start server:', err);
  process.exit(1);
});
