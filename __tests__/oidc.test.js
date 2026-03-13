// __tests__/oidc.test.js
const request = require('supertest');
const mongoose = require('mongoose');
const User = require('../models/User');

describe('OIDC Provider', () => {
  let app;
  let agent;
  let oidc;
  let server;

  const TEST_PORT = 3001;
  const PROVIDER_URL = `http://localhost:${TEST_PORT}`;
  const CLIENT_ID = 'client-id';
  const CLIENT_SECRET = 'client-secret';
  const REDIRECT_URI = 'https://oidcdebugger.com/debug';

  // Test user credentials
  const TEST_USER = {
    email: 'test@example.com',
    password: 'test123'
  };

  // Cookie management helpers
  const cookies = {};
  const syncCookie = (response) => {
    if (response.headers['set-cookie']) {
      response.headers['set-cookie']
        .map(cookie => cookie.split(';')[0])
        .forEach(cookie => {
          const [key, value] = cookie.split('=');
          cookies[key] = value;
        });
    }
  };
  const getCookies = () => Object.entries(cookies).map(([key, value]) => `${key}=${value}`).join('; ');
  const clearCookies = () => Object.keys(cookies).forEach(key => delete cookies[key]);

  beforeAll(async () => {
    // Set test environment
    process.env.PORT = TEST_PORT;
    process.env.PROVIDER_URL = PROVIDER_URL;
    process.env.MONGODB_URI = process.env.MONGODB_URI || 'mongodb://localhost:27017/oidc-idp-test';
    process.env.SESSION_SECRET = 'test-session-secret';

    // Connect to database
    if (mongoose.connection.readyState === 0) {
      await mongoose.connect(process.env.MONGODB_URI);
    }

    // Ensure test user exists
    const existingUser = await User.findOne({ email: TEST_USER.email });
    if (!existingUser) {
      const user = new User(TEST_USER);
      await user.save();
    }

    // Create OIDC provider for tests
    const Provider = require('oidc-provider');
    oidc = new Provider(PROVIDER_URL, {
      clients: [
        {
          client_id: CLIENT_ID,
          client_secret: CLIENT_SECRET,
          redirect_uris: ['http://localhost:4000/callback', REDIRECT_URI],
          grant_types: ['authorization_code'],
          response_types: ['code'],
          token_endpoint_auth_method: 'client_secret_basic',
        },
      ],
      cookies: {
        keys: ['test-cookie-key'],
      },
      features: {
        devInteractions: { enabled: false },
      },
      // Disable PKCE requirement for testing
      pkce: {
        required: () => false,
      },
      // Auto-create grant with scopes when none exists
      loadExistingGrant: async (ctx) => {
        const grantId = (ctx.oidc.result &&
          ctx.oidc.result.consent &&
          ctx.oidc.result.consent.grantId) || ctx.oidc.session.grantIdFor(ctx.oidc.client.clientId);
        
        if (grantId) {
          const grant = await ctx.oidc.provider.Grant.find(grantId);
          if (ctx.oidc.account && grant.exp < ctx.oidc.session.exp) {
            grant.exp = ctx.oidc.session.exp;
            await grant.save();
          }
          return grant;
        } else {
          const grant = new ctx.oidc.provider.Grant({
            clientId: ctx.oidc.client.clientId,
            accountId: ctx.oidc.session.accountId,
          });
          grant.addOIDCScope('openid email profile');
          await grant.save();
          return grant;
        }
      },
      interactions: {
        url(ctx, interaction) {
          return `/interaction/${interaction.uid}`;
        },
      },
      claims: {
        openid: ['sub'],
        email: ['email', 'email_verified'],
        profile: ['name'],
      },
      findAccount: async (ctx, id) => {
        const user = await User.findById(id);
        if (!user) return undefined;
        return {
          accountId: id,
          async claims(use, scope) {
            return { sub: id, email: user.email };
          },
        };
      },
      ttl: {
        AccessToken: 3600,
        AuthorizationCode: 600,
        IdToken: 3600,
        Interaction: 3600,
        Session: 86400,
        Grant: 86400,
      },
    });

    // Create app
    const { createApp } = require('../server');
    app = createApp(oidc);

    // Start server
    server = app.listen(TEST_PORT);
    agent = request.agent(app);
  });

  afterAll(async () => {
    if (server) {
      server.close();
    }
    await mongoose.connection.close();
  });

  beforeEach(() => {
    clearCookies();
  });

  describe('OpenID Configuration Discovery', () => {
    test('should retrieve OpenID configuration from /.well-known/openid-configuration', async () => {
      const response = await request(app)
        .get('/.well-known/openid-configuration')
        .expect('Content-Type', /json/)
        .expect(200);

      expect(response.body).toHaveProperty('issuer', PROVIDER_URL);
      expect(response.body).toHaveProperty('authorization_endpoint');
      expect(response.body).toHaveProperty('token_endpoint');
      expect(response.body).toHaveProperty('userinfo_endpoint');
      expect(response.body).toHaveProperty('jwks_uri');
      expect(response.body.grant_types_supported).toContain('authorization_code');
      expect(response.body.response_types_supported).toContain('code');
    });

    test('should retrieve JWKS', async () => {
      const response = await request(app)
        .get('/jwks')
        .expect('Content-Type', /json/)
        .expect(200);

      expect(response.body).toHaveProperty('keys');
      expect(Array.isArray(response.body.keys)).toBe(true);
      expect(response.body.keys.length).toBeGreaterThan(0);
    });
  });

  describe('Authorization Endpoint', () => {
    test('should redirect to interaction endpoint on auth request', async () => {
      const state = 'teststate' + Math.random().toString(36).substring(7);
      
      const response = await request(app)
        .get('/auth')
        .query({
          client_id: CLIENT_ID,
          redirect_uri: REDIRECT_URI,
          response_type: 'code',
          scope: 'openid email',
          state
        })
        .expect(303);

      expect(response.headers.location).toMatch(/\/interaction\/.+/);
      expect(response.headers['set-cookie']).toBeDefined();
    });

    test('should return error for invalid client_id', async () => {
      const response = await request(app)
        .get('/auth')
        .query({
          client_id: 'invalid-client',
          redirect_uri: REDIRECT_URI,
          response_type: 'code',
          scope: 'openid',
          state: 'test'
        })
        .expect(400);

      expect(response.text).toContain('invalid_client');
    });

    test('should return error for invalid redirect_uri', async () => {
      const response = await request(app)
        .get('/auth')
        .query({
          client_id: CLIENT_ID,
          redirect_uri: 'http://malicious.com/callback',
          response_type: 'code',
          scope: 'openid',
          state: 'test'
        })
        .expect(400);

      expect(response.text).toContain('redirect_uri');
    });
  });

  describe('Login Flow', () => {
    test('should show login page at /login', async () => {
      const response = await request(app)
        .get('/login')
        .expect(200);

      expect(response.text).toContain('Login');
      expect(response.text).toContain('email');
      expect(response.text).toContain('password');
    });

    test('should login successfully with valid credentials', async () => {
      const response = await agent
        .post('/login')
        .send({
          email: TEST_USER.email,
          password: TEST_USER.password
        })
        .expect(302);

      expect(response.headers.location).toBe('/');
    });

    test('should show error for invalid credentials', async () => {
      const response = await request(app)
        .post('/login')
        .send({
          email: TEST_USER.email,
          password: 'wrongpassword'
        })
        .expect(200);

      expect(response.text).toContain('Invalid email or password');
    });

    test('should redirect logged-in user from /login to /', async () => {
      // First login
      const loginAgent = request.agent(app);
      await loginAgent
        .post('/login')
        .send({
          email: TEST_USER.email,
          password: TEST_USER.password
        });

      // Try to access login page while logged in
      const response = await loginAgent
        .get('/login')
        .expect(302);

      expect(response.headers.location).toBe('/');
    });
  });

  describe('Home Page', () => {
    test('should redirect to /login if not logged in', async () => {
      const response = await request(app)
        .get('/')
        .expect(302);

      expect(response.headers.location).toBe('/login');
    });

    test('should show home page when logged in', async () => {
      const homeAgent = request.agent(app);
      
      // Login first
      await homeAgent
        .post('/login')
        .send({
          email: TEST_USER.email,
          password: TEST_USER.password
        });

      // Access home page
      const response = await homeAgent
        .get('/')
        .expect(200);

      expect(response.text).toContain('Welcome');
      expect(response.text).toContain(TEST_USER.email);
    });
  });

  describe('Logout', () => {
    test('should logout and redirect to /login', async () => {
      const logoutAgent = request.agent(app);
      
      // Login first
      await logoutAgent
        .post('/login')
        .send({
          email: TEST_USER.email,
          password: TEST_USER.password
        });

      // Logout
      const response = await logoutAgent
        .get('/logout')
        .expect(302);

      expect(response.headers.location).toBe('/login');

      // Verify logged out - should redirect to login
      const homeResponse = await logoutAgent
        .get('/')
        .expect(302);

      expect(homeResponse.headers.location).toBe('/login');
    });
  });

  describe('Full OIDC Authorization Code Flow', () => {
    test('should complete full auth flow: auth -> login -> token -> userinfo', async () => {
      const flowAgent = request.agent(app);
      const state = 'teststate' + Math.random().toString(36).substring(7);
      const nonce = 'testnonce' + Math.random().toString(36).substring(7);

      // Step 1: Start authorization request
      const authResponse = await flowAgent
        .get('/auth')
        .query({
          client_id: CLIENT_ID,
          redirect_uri: REDIRECT_URI,
          response_type: 'code',
          scope: 'openid email',
          state,
          nonce
        })
        .expect(303);

      expect(authResponse.headers.location).toMatch(/\/interaction\/.+/);
      syncCookie(authResponse);
      
      // Extract interaction UID
      const interactionPath = authResponse.headers.location;
      const uid = interactionPath.split('/interaction/')[1];
      expect(uid).toBeDefined();

      // Step 2: Get interaction page (should show login)
      const interactionResponse = await flowAgent
        .get(interactionPath)
        .set('Cookie', getCookies())
        .expect(200);

      syncCookie(interactionResponse);
      expect(interactionResponse.text).toContain('Login');

      // Step 3: Submit login via interaction
      const loginResponse = await flowAgent
        .post(`/interaction/${uid}/login`)
        .set('Cookie', getCookies())
        .send({
          email: TEST_USER.email,
          password: TEST_USER.password
        })
        .expect(303);

      syncCookie(loginResponse);
      
      // After login, OIDC provider redirects to /auth/:uid to continue the flow
      let nextLocation = loginResponse.headers.location;
      let finalResponse = loginResponse;
      
      // Follow redirect chain until we reach the callback URL
      while (nextLocation && !nextLocation.includes('oidcdebugger.com')) {
        // Handle both absolute and relative URLs
        let path = nextLocation;
        if (nextLocation.startsWith('http')) {
          path = new URL(nextLocation).pathname + new URL(nextLocation).search;
        }
        finalResponse = await flowAgent
          .get(path)
          .set('Cookie', getCookies())
          .expect(303);
        syncCookie(finalResponse);
        nextLocation = finalResponse.headers.location;
      }
      
      // Should redirect to callback with code
      const callbackUrl = new URL(finalResponse.headers.location);
      expect(callbackUrl.origin).toBe('https://oidcdebugger.com');
      expect(callbackUrl.pathname).toBe('/debug');
      expect(callbackUrl.searchParams.get('state')).toBe(state);
      
      const code = callbackUrl.searchParams.get('code');
      expect(code).toBeDefined();

      // Step 4: Exchange code for token
      const tokenResponse = await request(app)
        .post('/token')
        .auth(CLIENT_ID, CLIENT_SECRET)
        .type('form')
        .send({
          grant_type: 'authorization_code',
          code,
          redirect_uri: REDIRECT_URI
        })
        .expect(200);

      expect(tokenResponse.body).toHaveProperty('access_token');
      expect(tokenResponse.body).toHaveProperty('id_token');
      expect(tokenResponse.body).toHaveProperty('token_type', 'Bearer');
      expect(tokenResponse.body).toHaveProperty('expires_in');

      const { access_token, id_token } = tokenResponse.body;

      // Step 5: Verify ID token contains sub (email is in userinfo, not ID token by default)
      const idTokenPayload = id_token.split('.')[1];
      const decodedIdToken = JSON.parse(Buffer.from(idTokenPayload, 'base64url').toString());
      console.log('Decoded ID Token:', decodedIdToken);
      
      expect(decodedIdToken).toHaveProperty('sub');

      // Step 6: Get userinfo - this is where email should be
      const userinfoResponse = await request(app)
        .get('/me')
        .set('Authorization', `Bearer ${access_token}`)
        .expect(200);

      console.log('Userinfo Response:', userinfoResponse.body);
      expect(userinfoResponse.body).toHaveProperty('sub');
      expect(userinfoResponse.body).toHaveProperty('email', TEST_USER.email);
    });

    test('should auto-complete OIDC login if already logged in via Express session', async () => {
      const sessionAgent = request.agent(app);
      const state = 'teststate' + Math.random().toString(36).substring(7);

      // First, login via regular login route
      await sessionAgent
        .post('/login')
        .send({
          email: TEST_USER.email,
          password: TEST_USER.password
        })
        .expect(302);

      // Now start OIDC auth - should auto-complete without showing login page
      const authResponse = await sessionAgent
        .get('/auth')
        .query({
          client_id: CLIENT_ID,
          redirect_uri: REDIRECT_URI,
          response_type: 'code',
          scope: 'openid email',
          state
        })
        .expect(303);

      // Follow redirect to interaction
      const interactionPath = authResponse.headers.location;
      syncCookie(authResponse);
      
      let currentResponse = await sessionAgent
        .get(interactionPath)
        .set('Cookie', getCookies())
        .expect(303);
      syncCookie(currentResponse);

      // Follow redirect chain until we reach the callback URL
      let nextLocation = currentResponse.headers.location;
      while (nextLocation && !nextLocation.includes('oidcdebugger.com')) {
        // Handle both absolute and relative URLs
        let path = nextLocation;
        if (nextLocation.startsWith('http')) {
          path = new URL(nextLocation).pathname + new URL(nextLocation).search;
        }
        currentResponse = await sessionAgent
          .get(path)
          .set('Cookie', getCookies())
          .expect(303);
        syncCookie(currentResponse);
        nextLocation = currentResponse.headers.location;
      }

      // Should redirect to callback with code
      expect(currentResponse.headers.location).toMatch(/oidcdebugger\.com\/debug\?code=/);
      
      const callbackUrl = new URL(currentResponse.headers.location);
      expect(callbackUrl.searchParams.get('code')).toBeDefined();
      expect(callbackUrl.searchParams.get('state')).toBe(state);
    });
  });

  describe('Token Endpoint', () => {
    test('should return error for invalid grant_type', async () => {
      const response = await request(app)
        .post('/token')
        .auth(CLIENT_ID, CLIENT_SECRET)
        .type('form')
        .send({
          grant_type: 'invalid_grant'
        })
        .expect(400);

      expect(response.body.error).toBe('unsupported_grant_type');
    });

    test('should return error for invalid code', async () => {
      const response = await request(app)
        .post('/token')
        .auth(CLIENT_ID, CLIENT_SECRET)
        .type('form')
        .send({
          grant_type: 'authorization_code',
          code: 'invalid-code',
          redirect_uri: REDIRECT_URI
        })
        .expect(400);

      expect(response.body.error).toBe('invalid_grant');
    });

    test('should return error for invalid client credentials', async () => {
      const response = await request(app)
        .post('/token')
        .auth('wrong-client', 'wrong-secret')
        .type('form')
        .send({
          grant_type: 'authorization_code',
          code: 'some-code',
          redirect_uri: REDIRECT_URI
        })
        .expect(401);

      expect(response.body.error).toBe('invalid_client');
    });
  });

  describe('Userinfo Endpoint', () => {
    test('should return error without authorization header', async () => {
      const response = await request(app)
        .get('/me')
        .expect(400);

      expect(response.body.error).toBeDefined();
    });

    test('should return error with invalid token', async () => {
      const response = await request(app)
        .get('/me')
        .set('Authorization', 'Bearer invalid-token')
        .expect(401);

      expect(response.body.error).toBe('invalid_token');
    });
  });

  describe('Registration Flow', () => {
    test('should show registration page', async () => {
      const response = await request(app)
        .get('/register')
        .expect(200);

      expect(response.text).toContain('Register');
    });

    test('should register a new user', async () => {
      const newUser = {
        email: `newuser${Date.now()}@example.com`,
        password: 'newpassword123'
      };

      const response = await request(app)
        .post('/register')
        .send(newUser)
        .expect(302);

      expect(response.headers.location).toBe('/login');

      // Verify user was created
      const user = await User.findOne({ email: newUser.email });
      expect(user).toBeDefined();
      expect(user.email).toBe(newUser.email);

      // Clean up
      await User.deleteOne({ email: newUser.email });
    });
  });

  describe('404 Page', () => {
    test('should return error for unknown routes (OIDC provider handles these)', async () => {
      const response = await request(app)
        .get('/unknown-route-that-does-not-exist')
        .expect(404);

      // OIDC provider returns its own error format for unrecognized routes
      expect(response.body.error).toBe('invalid_request');
      expect(response.body.error_description).toContain('unrecognized route');
    });
  });

  describe('Session Persistence', () => {
    test('should maintain login state across requests', async () => {
      const persistAgent = request.agent(app);

      // Login
      await persistAgent
        .post('/login')
        .send({
          email: TEST_USER.email,
          password: TEST_USER.password
        })
        .expect(302);

      // Multiple requests should maintain session
      for (let i = 0; i < 3; i++) {
        const response = await persistAgent
          .get('/')
          .expect(200);
        
        expect(response.text).toContain('Welcome');
      }
    });
  });
});
