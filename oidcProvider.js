// oidcProvider.js
const Provider = require('oidc-provider');
const User = require('./models/User');

const configuration = {
    clients: [
      {
        client_id: 'client-id',
        client_secret: 'client-secret',
        redirect_uris: ['http://client.local:4000/callback', 'https://oidcdebugger.com/debug','https://qa.staging.integrator.io/sso/sandeepowner4/callback',
          'http://localhost.io:54000/sso/sandeep11/callback','https://qa.staging.integrator.io/sso/abc123/callback', 'https://example-suggestions-reservoir-tissue.trycloudflare.com',
          'http://localhost.io:5000/sso/sandeepowner4/callback', 'http://localhost.io:5000/sso/abc123/callback',
          'http://localhost.io/sso/sandeepowner4/callback', 'http://localhost.io/sso/abc123/callback',
          'http://localhost.io:5000/sso/localsso/callback', 'http://localhost.io/sso/localsso/callback',
          'http://localhost:5050/sso/localsso/callback',
          'http://localhost.io:54000/sso/localsso/callback'],
        grant_types: ['authorization_code'],
        response_types: ['code'],
        token_endpoint_auth_method: 'client_secret_basic',
      },
    ],
    // Cookie signing keys - required for secure cookies
    cookies: {
      keys: [process.env.SESSION_SECRET || 'some-secret-key'],
    },
    // Disable dev interactions to use our custom ones
    features: {
      devInteractions: { enabled: false },
    },
    // Disable PKCE requirement for simpler testing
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
        // Auto-create a new grant with default scopes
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
    // Claims configuration
    claims: {
      openid: ['sub'],
      email: ['email', 'email_verified'],
      profile: ['name', 'nickname'],
    },
    findAccount: async (ctx, id) => {
      const user = await User.findById(id);
      if (!user) return undefined;
      return {
        accountId: id,
        async claims(use, scope, claims, rejected) {
          // Debug logging
          console.log('Claims called with:', { use, scope, claims, userId: id, userEmail: user?.email });
          
          // Always include sub and email for simplicity
          // In production, you'd check the scope properly
          return {
            sub: id,
            email: user.email,
            email_verified: true,
            name: user.email.split('@')[0],
          };
        },
      };
    },
    // TTL settings
    ttl: {
      AccessToken: 3600,
      AuthorizationCode: 600,
      IdToken: 3600,
      RefreshToken: 86400,
      Interaction: 3600,
      Session: 86400,
      Grant: 86400,
    },
  };

// Compute issuer URL - force HTTPS if FORCE_HTTPS=true
let issuerUrl = process.env.PROVIDER_URL;
if (process.env.FORCE_HTTPS === 'true' && issuerUrl.startsWith('http://')) {
  issuerUrl = issuerUrl.replace('http://', 'https://');
}

console.log("PROVIDER_URL:", process.env.PROVIDER_URL);
console.log("Issuer URL:", issuerUrl);
console.log("FORCE_HTTPS:", process.env.FORCE_HTTPS);

const oidc = new Provider(issuerUrl, configuration);

// Trust reverse proxy headers (X-Forwarded-Proto, X-Forwarded-Host, etc.)
// This makes oidc-provider generate HTTPS URLs when behind a proxy like Cloudflare Tunnel
oidc.proxy = true;

module.exports = oidc;