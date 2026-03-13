// server.js - Exports app for testing, starts server when run directly
const express = require('express');
const mongoose = require('mongoose');
const session = require('express-session');
const connectMongo = require('connect-mongo');
const path = require('path');
const bodyParser = require('body-parser');
const helmet = require('helmet');
const dotenv = require('dotenv');
const expressLayouts = require('express-ejs-layouts');
const crypto = require('crypto');

dotenv.config();

const { create } = connectMongo;

// Summarize response body for logging
function summarizeBody(body, maxLen = 200) {
  if (!body) return undefined;
  
  try {
    const parsed = typeof body === 'string' ? JSON.parse(body) : body;
    const str = JSON.stringify(parsed);
    
    if (str.length <= maxLen) {
      return parsed;
    }
    
    // For large JSON, show keys only (with type hints)
    if (typeof parsed === 'object' && parsed !== null) {
      const summary = {};
      for (const key of Object.keys(parsed)) {
        const val = parsed[key];
        if (typeof val === 'string' && val.length > 50) {
          summary[key] = `[string:${val.length}]`;
        } else if (Array.isArray(val)) {
          summary[key] = `[array:${val.length}]`;
        } else if (typeof val === 'object' && val !== null) {
          summary[key] = `[object:${Object.keys(val).length} keys]`;
        } else {
          summary[key] = val;
        }
      }
      return summary;
    }
    
    return `[${typeof parsed}:${str.length} chars]`;
  } catch {
    // Not JSON, truncate string
    const str = String(body);
    if (str.length <= maxLen) return str;
    return `${str.substring(0, maxLen)}... [${str.length} chars]`;
  }
}

// Request/Response logging middleware
function requestLogger(req, res, next) {
  // Generate unique trace ID
  const traceId = crypto.randomBytes(4).toString('hex');
  req.traceId = traceId;
  const startTime = Date.now();
  
  // Build full URL
  const protocol = req.protocol;
  const host = req.get('host');
  const fullUrl = `${protocol}://${host}${req.originalUrl}`;
  
  // Capture request body
  const reqChunks = [];
  const originalOn = req.on.bind(req);
  
  req.on = (event, listener) => {
    if (event === 'data') {
      return originalOn(event, (chunk) => {
        reqChunks.push(chunk);
        listener(chunk);
      });
    }
    return originalOn(event, listener);
  };
  
  // Log after body is available (on 'end' or immediately for GET/no-body)
  const logRequest = () => {
    const logData = {
      query: Object.keys(req.query).length > 0 ? req.query : undefined,
      headers: {
        'user-agent': req.get('user-agent'),
        'content-type': req.get('content-type'),
        'authorization': req.get('authorization') ? '[REDACTED]' : undefined,
      },
    };
    
    // Include request body if available
    if (req.body && Object.keys(req.body).length > 0) {
      logData.body = summarizeBody(req.body);
    } else if (reqChunks.length > 0) {
      const rawBody = Buffer.concat(reqChunks).toString('utf8');
      logData.body = summarizeBody(rawBody);
    }
    
    console.log(`[RR] [${traceId}] ${req.method} ${fullUrl}`, logData);
  };
  
  // For requests with body, wait a tick for body parser
  if (['POST', 'PUT', 'PATCH'].includes(req.method)) {
    setImmediate(logRequest);
  } else {
    logRequest();
  }
  
  // Capture response body
  const resChunks = [];
  const originalWrite = res.write.bind(res);
  const originalEnd = res.end.bind(res);
  
  res.write = (chunk, ...args) => {
    if (chunk) resChunks.push(Buffer.isBuffer(chunk) ? chunk : Buffer.from(chunk));
    return originalWrite(chunk, ...args);
  };
  
  res.end = (chunk, ...args) => {
    if (chunk) resChunks.push(Buffer.isBuffer(chunk) ? chunk : Buffer.from(chunk));
    
    const duration = Date.now() - startTime;
    const body = Buffer.concat(resChunks).toString('utf8');
    const contentType = res.get('content-type') || '';
    
    const logData = {
      status: res.statusCode,
      duration: `${duration}ms`,
    };
    
    // Only log body for JSON or text responses
    if (contentType.includes('json') || contentType.includes('text')) {
      logData.body = summarizeBody(body);
    }
    
    console.log(`[SH] [${traceId}] ${req.method} ${req.path}`, logData);
    
    return originalEnd(chunk, ...args);
  };
  
  next();
}

function createApp(oidcProvider) {
  const app = express();

  // Trust reverse proxy (bore.pub, ngrok, etc.) for correct HTTPS detection
  app.set('trust proxy', true);

  // View Engine Setup
  app.set('view engine', 'ejs');
  app.set('views', path.join(__dirname, 'views'));
  app.use(expressLayouts);
  app.set('layout', 'layout');

  // Security middleware - configure to work with OIDC
  app.use(helmet({
    contentSecurityPolicy: false,
  }));

  // Static files
  app.use(express.static(path.join(__dirname, 'public')));

  // Session Management
  app.use(
    session({
      secret: process.env.SESSION_SECRET || 'test-secret',
      resave: false,
      saveUninitialized: false,
      store: create({
        mongoUrl: process.env.MONGODB_URI,
      }),
    })
  );

  // Request/Response logging
  app.use(requestLogger);

  // Import routes
  const authRoutes = require('./routes/auth');
  const createInteractionRoutes = require('./routes/interaction');
  
  // Create interaction routes with the provided OIDC provider
  const interactionRoutes = createInteractionRoutes(oidcProvider);

  // Custom middleware to selectively apply body parser
  // Skip body parsing for OIDC endpoints
  const conditionalBodyParser = (req, res, next) => {
    const oidcPaths = ['/auth', '/token', '/.well-known', '/jwks', '/me', '/introspection', '/revocation', '/certs'];
    const isOidcPath = oidcPaths.some(p => req.path.startsWith(p));
    
    if (isOidcPath) {
      return next();
    }
    
    bodyParser.urlencoded({ extended: false })(req, res, (err) => {
      if (err) return next(err);
      bodyParser.json()(req, res, next);
    });
  };

  app.use(conditionalBodyParser);

  // Custom routes (defined paths only)
  app.use('/', authRoutes);
  app.use('/', interactionRoutes);

  // Mount OIDC provider at root - handles /auth, /token, /.well-known, /jwks, /me, etc.
  app.use(oidcProvider.callback());

  // 404 Handler - this won't be reached if OIDC provider handles all unmatched routes
  // OIDC provider returns its own error for unrecognized routes
  app.use((req, res, next) => {
    if (res.headersSent) return next();
    res.status(404).render('404');
  });

  return app;
}

async function connectDatabase() {
  if (mongoose.connection.readyState === 0) {
    await mongoose.connect(process.env.MONGODB_URI);
    console.log('MongoDB connected');
    
    // Seed users
    const seedDatabase = require('./seeds/users');
    await seedDatabase();
  }
}

// Start server if run directly
if (require.main === module) {
  const oidc = require('./oidcProvider');
  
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
}

module.exports = { createApp, connectDatabase };
