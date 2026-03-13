const express = require('express');
const session = require('express-session');
const request = require('request');
const crypto = require('crypto');
const app = express();

// Configuration for the client app
const CLIENT_ID = 'client-id';
const CLIENT_SECRET = 'client-secret';
const PROVIDER_URL = 'https://everywhere-key-cardiff-related.trycloudflare.com'; //'http://prov.local:3000';
const REDIRECT_URI = 'http://client.local:4000/callback';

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
  
  // Log after body is available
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

// Session middleware
app.use(session({
  secret: 'client-session-secret',
  resave: false,
  saveUninitialized: false,
}));

// Request/Response logging
app.use(requestLogger);

// Homepage - show different content based on login state
app.get('/', (req, res) => {
  // If logged in, show user dashboard
  if (req.session.user) {
    return res.send(`
      <!DOCTYPE html>
      <html>
      <head>
        <title>OIDC Client - Home</title>
        <style>
          body { font-family: Arial, sans-serif; max-width: 600px; margin: 50px auto; padding: 20px; }
          h1 { color: #333; }
          .user-info { background: #f5f5f5; padding: 15px; border-radius: 5px; margin: 20px 0; }
          .token { word-break: break-all; font-family: monospace; font-size: 12px; background: #eee; padding: 10px; border-radius: 3px; }
          a { display: inline-block; padding: 10px 20px; background: #007bff; color: white; text-decoration: none; border-radius: 5px; margin: 10px 5px 10px 0; }
          a:hover { background: #0056b3; }
          .logout { background: #dc3545; }
          .logout:hover { background: #c82333; }
        </style>
      </head>
      <body>
        <h1>Welcome!</h1>
        <p>You are logged in.</p>
        <div class="user-info">
          <strong>Email:</strong> ${req.session.user.email || 'N/A'}<br>
          <strong>Subject:</strong> ${req.session.user.sub || 'N/A'}
        </div>
        <h3>Access Token:</h3>
        <div class="token">${req.session.tokens?.access_token || 'N/A'}</div>
        <br><br>
        <a href="/logout" class="logout">Logout</a>
      </body>
      </html>
    `);
  }
  
  // If not logged in, show landing page with login button
  res.send(`
    <!DOCTYPE html>
    <html>
    <head>
      <title>OIDC Client App</title>
      <style>
        body { font-family: Arial, sans-serif; max-width: 600px; margin: 50px auto; padding: 20px; }
        h1 { color: #333; }
        p { color: #666; }
        a { display: inline-block; padding: 10px 20px; background: #007bff; color: white; text-decoration: none; border-radius: 5px; margin: 10px 5px 10px 0; }
        a:hover { background: #0056b3; }
      </style>
    </head>
    <body>
      <h1>OIDC Client Application</h1>
      <p>This is a sample OIDC client that authenticates against the Identity Provider.</p>
      <a href="/login">Login with OIDC</a>
    </body>
    </html>
  `);
});

// Login - redirect to home if already logged in
app.get('/login', (req, res) => {
  if (req.session.user) {
    return res.redirect('/');
  }
  
  const state = Math.random().toString(36).substring(7);
  req.session.state = state;
  
  const authUrl = `${PROVIDER_URL}/auth?client_id=${CLIENT_ID}&redirect_uri=${encodeURIComponent(
    REDIRECT_URI
  )}&response_type=code&scope=openid%20email&state=${state}`;
  res.redirect(authUrl);
});

// Handle the callback from the OIDC provider
app.get('/callback', (req, res) => {
  const code = req.query.code;
  const state = req.query.state;
  
  if (!code) {
    return res.send('No authorization code received.');
  }
  
  // Verify state to prevent CSRF
  if (state !== req.session.state) {
    return res.send('State mismatch. Possible CSRF attack.');
  }

  // Exchange the authorization code for tokens
  const tokenUrl = `${PROVIDER_URL}/token`;
  console.log(`[OUT] [${req.traceId}] POST ${tokenUrl} (token exchange)`);
  
  request.post(
    {
      url: tokenUrl,
      form: {
        grant_type: 'authorization_code',
        code: code,
        redirect_uri: REDIRECT_URI,
        client_id: CLIENT_ID,
        client_secret: CLIENT_SECRET,
      },
    },
    (err, response, body) => {
      console.log(`[IN] [${req.traceId}] POST ${tokenUrl}`, {
        status: response?.statusCode || 'ERR',
        body: summarizeBody(body),
      });
      if (err) return res.send('Error exchanging code for tokens');
      
      try {
        const tokens = JSON.parse(body);
        
        if (tokens.error) {
          return res.send(`Error: ${tokens.error} - ${tokens.error_description}`);
        }
        
        // Store tokens in session
        req.session.tokens = tokens;
        
        // Fetch user info from userinfo endpoint to get email
        const userinfoUrl = `${PROVIDER_URL}/me`;
        console.log(`[OUT] [${req.traceId}] GET ${userinfoUrl} (userinfo)`);
        
        request.get(
          {
            url: userinfoUrl,
            headers: {
              'Authorization': `Bearer ${tokens.access_token}`
            }
          },
          (userErr, userResponse, userBody) => {
            console.log(`[IN] [${req.traceId}] GET ${userinfoUrl}`, {
              status: userResponse?.statusCode || 'ERR',
              body: summarizeBody(userBody),
            });
            if (userErr) {
              console.log('Error fetching userinfo:', userErr);
              // Fallback to ID token
              if (tokens.id_token) {
                const payload = tokens.id_token.split('.')[1];
                req.session.user = JSON.parse(Buffer.from(payload, 'base64url').toString());
              } else {
                req.session.user = { sub: 'unknown' };
              }
            } else {
              try {
                const userInfo = JSON.parse(userBody);
                console.log('Userinfo Response:', userInfo);
                req.session.user = userInfo;
              } catch (e) {
                console.log('Error parsing userinfo:', e);
                req.session.user = { sub: 'unknown' };
              }
            }
            
            // Redirect to home
            res.redirect('/');
          }
        );
      } catch (e) {
        res.send('Error parsing token response: ' + e.message);
      }
    }
  );
});

// Logout - destroy client session, redirect to home (not login to avoid auto-auth)
app.get('/logout', (req, res) => {
  req.session.destroy((err) => {
    res.redirect('/');
  });
});

// 404 Handler for unknown routes
app.use((req, res) => {
  res.status(404).send(`
    <!DOCTYPE html>
    <html>
    <head>
      <title>404 - Page Not Found</title>
      <style>
        body { font-family: Arial, sans-serif; max-width: 600px; margin: 50px auto; padding: 20px; text-align: center; }
        h1 { color: #999; font-size: 72px; margin: 0; }
        h2 { color: #333; }
        p { color: #666; }
        a { display: inline-block; padding: 10px 20px; background: #007bff; color: white; text-decoration: none; border-radius: 5px; margin: 10px 5px; }
        a:hover { background: #0056b3; }
      </style>
    </head>
    <body>
      <h1>404</h1>
      <h2>Page Not Found</h2>
      <p>The page you're looking for doesn't exist.</p>
      <a href="/">Go Home</a>
      <a href="/login">Login</a>
    </body>
    </html>
  `);
});

// Start the client server
app.listen(4000, () => {
  console.log('Client app listening on http://localhost:4000');
});
