// routes/interaction.js
const express = require('express');
const User = require('../models/User');

// Factory function that creates interaction routes with the given OIDC provider
function createInteractionRoutes(oidc) {
  const router = express.Router();

  // Interaction Route
  router.get('/interaction/:uid', async (req, res, next) => {
    try {
      const { uid, prompt, params } = await oidc.interactionDetails(req, res);
      
      if (prompt.name === 'login') {
        // If user is already logged in via Express session, auto-complete OIDC login
        if (req.session.user) {
          const result = { login: { accountId: req.session.user._id.toString() } };
          return await oidc.interactionFinished(req, res, result, { mergeWithLastSubmission: false });
        }
        // Otherwise show login page
        res.render('login', { uid, params, title: 'Sign In', error: null });
      } else if (prompt.name === 'consent') {
        // Auto-grant consent for now (you can add a consent page later)
        const grant = new oidc.Grant({
          accountId: prompt.details.login?.accountId || req.session.user?._id.toString(),
          clientId: params.client_id,
        });
        grant.addOIDCScope('openid email profile');
        const grantId = await grant.save();
        const result = { consent: { grantId } };
        return await oidc.interactionFinished(req, res, result, { mergeWithLastSubmission: true });
      } else {
        next();
      }
    } catch (err) {
      next(err);
    }
  });

  // Handle Login Submission
  router.post('/interaction/:uid/login', async (req, res, next) => {
    try {
      const { uid, params } = await oidc.interactionDetails(req, res);
      const user = await User.findOne({ email: req.body.email });
      if (user && true) {
        // Sync with Express session so user stays logged in
        req.session.user = user;
        const result = { login: { accountId: user.id } };
        await oidc.interactionFinished(req, res, result, { mergeWithLastSubmission: false });
      } else {
        res.render('login', { uid, params, error: 'Invalid email or password' });
      }
    } catch (err) {
      next(err);
    }
  });

  return router;
}

module.exports = createInteractionRoutes;
