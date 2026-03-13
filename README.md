# OIDC IdP Server

A lightweight OpenID Connect Identity Provider built with [oidc-provider](https://github.com/panva/node-oidc-provider), Express, and MongoDB. Includes a standalone OIDC client for testing the full authorization code flow.

## Prerequisites

- Node.js 18+
- MongoDB (local or containerized)
- [Tailscale](https://tailscale.com/) (for public HTTPS access)

## Quick Start

### 1. Install dependencies

```bash
npm install
```

### 2. Configure environment

Create a `.env` file (see `.env` reference below):

```env
PORT=3000
MONGODB_URI=mongodb://localhost:27017/oidc-idp
SESSION_SECRET=your-secret-key
PROVIDER_URL=http://localhost:3000
FORCE_HTTPS=false
```

### 3. Start the IdP server

```bash
node app.js
```

The server seeds test users on startup (see [Seed Users](#seed-users)). Visit `http://localhost:3000` to see the login page.

### 4. Start the client app

In a separate terminal:

```bash
node client.js
```

The client runs on `http://localhost:4000`. Click "Login with OIDC" to initiate the authorization code flow against the IdP.

---

## Exposing the IdP over HTTPS with Tailscale Funnel

[Tailscale Funnel](https://tailscale.com/kb/1223/funnel) lets you expose your local IdP over a public HTTPS URL without port forwarding or certificates.

### Setup

1. Install Tailscale and log in:

```bash
# macOS
brew install tailscale

tailscale up
```

2. Enable Funnel for your machine (one-time, via Tailscale admin console or CLI):

```bash
tailscale funnel --bg 3000
```

This gives you a public URL like `https://<machine-name>.<tailnet>.ts.net`.

3. Start the IdP with the Tailscale URL:

```bash
PROVIDER_URL=https://<machine-name>.<tailnet>.ts.net FORCE_HTTPS=true node app.js
```

4. Update the client to point to the tunnel:

Edit the constants at the top of `client.js`:

```js
const PROVIDER_URL = 'https://<machine-name>.<tailnet>.ts.net';
const REDIRECT_URI = 'http://localhost:4000/callback';
```

Then start the client:

```bash
node client.js
```

5. Open `http://localhost:4000` and click "Login with OIDC". The browser redirects to the IdP over HTTPS, you log in, and get redirected back to the client with tokens.

### Verify the IdP is reachable

```bash
curl https://<machine-name>.<tailnet>.ts.net/.well-known/openid-configuration
```

You should see the OIDC discovery document with all endpoints using `https://`.

---

## Architecture

```
┌──────────────────┐        ┌────────────────────────────────────┐
│   Client App     │        │         IdP Server                 │
│   (port 4000)    │        │         (port 3000)                │
│                  │        │                                    │
│  /login ─────────┼──1──►  │  /auth  (authorization endpoint)  │
│                  │        │     │                              │
│                  │        │     ▼                              │
│                  │        │  /interaction/:uid  (login form)   │
│                  │        │     │                              │
│  /callback ◄─────┼──2───  │     │  (redirect with code)       │
│     │            │        │                                    │
│     ▼            │        │                                    │
│  POST /token ────┼──3──►  │  /token  (exchange code)          │
│     │            │        │                                    │
│     ▼            │        │                                    │
│  GET /me ────────┼──4──►  │  /me  (userinfo endpoint)         │
│     │            │        │                                    │
│     ▼            │        └────────────────────────────────────┘
│  Show user info  │
└──────────────────┘
```

1. Client redirects browser to IdP `/auth` with client_id, redirect_uri, scope
2. User logs in at the IdP; IdP redirects back to client `/callback` with an authorization code
3. Client exchanges the code for tokens via back-channel POST to `/token`
4. Client fetches user info from `/me` using the access token

---

## OIDC Client Configuration

The IdP ships with a pre-registered client:

| Field | Value |
|---|---|
| client_id | `client-id` |
| client_secret | `client-secret` |
| grant_types | `authorization_code` |
| token_endpoint_auth_method | `client_secret_basic` |

Redirect URIs are configured in `oidcProvider.js`. Add your own as needed.

---

## Seed Users

On startup the server creates these test accounts (if they don't already exist):

| Email | Password |
|---|---|
| admin@example.com | admin123 |
| user1@example.com | password1 |
| user2@example.com | password2 |
| test@example.com | test123 |

Add more users by editing `seeds/users.js` or using the `/register` page.

---

## OIDC Endpoints

All standard endpoints are served by `oidc-provider`:

| Endpoint | Path |
|---|---|
| Discovery | `/.well-known/openid-configuration` |
| Authorization | `/auth` |
| Token | `/token` |
| UserInfo | `/me` |
| JWKS | `/jwks` |
| Introspection | `/introspection` |
| Revocation | `/revocation` |

---

## IdP Web UI

The IdP has its own UI for direct user management:

- `/login` -- Login form
- `/register` -- Create a new account
- `/logout` -- Destroy session
- `/` -- Home (shows logged-in user)

---

## Environment Variables

| Variable | Default | Description |
|---|---|---|
| `PORT` | `3000` | Server port |
| `MONGODB_URI` | `mongodb://localhost:27017/oidc-idp` | MongoDB connection string |
| `SESSION_SECRET` | `your-secret-key` | Express session + cookie signing key |
| `PROVIDER_URL` | `http://localhost:3000` | The issuer URL. Set to your tunnel URL for external access |
| `FORCE_HTTPS` | `false` | Rewrite issuer to HTTPS when behind an SSL-terminating proxy |

---

## Testing

```bash
npm test                # run tests
npm run test:coverage   # run with coverage
npm run test:watch      # watch mode
```

---

## Project Structure

```
├── app.js              # Entry point
├── server.js           # Express app factory + DB connection
├── oidcProvider.js      # oidc-provider configuration
├── client.js           # Standalone OIDC client (port 4000)
├── models/
│   └── User.js         # Mongoose user model
├── routes/
│   ├── auth.js         # Login/register/logout routes
│   └── interaction.js  # OIDC interaction (consent/login) routes
├── seeds/
│   └── users.js        # Bootstrap test users
├── views/              # EJS templates
│   ├── layout.ejs
│   ├── login.ejs
│   ├── register.ejs
│   ├── home.ejs
│   └── 404.ejs
├── public/css/          # Static assets
└── __tests__/           # Jest tests
```
