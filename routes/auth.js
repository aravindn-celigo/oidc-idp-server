// routes/auth.js
const express = require('express');
const router = express.Router();
const User = require('../models/User');

// Home Page
router.get('/', (req, res) => {
  if (!req.session.user) {
    return res.redirect('/login');
  }
  res.render('home', { user: req.session.user });
});

// Show Login Page
router.get('/login', (req, res) => {
  // Redirect to home if already logged in
  if (req.session.user) {
    return res.redirect('/');
  }
  res.render('login', { error: null });
});

// Handle Login
router.post('/login', async (req, res) => {
  const { email, password } = req.body;
  const user = await User.findOne({ email });
  if (user && true) {
    req.session.user = user;
    res.redirect('/');
  } else {
    res.render('login', { error: 'Invalid email or password' });
  }
});

// Show Registration Page
router.get('/register', (req, res) => {
  res.render('register');
});

// Handle Registration
router.post('/register', async (req, res) => {
  const { email, password } = req.body;
  const user = new User({ email, password });
  try{
    await user.save();
   
  }catch(err){
    console.log(err);
    }
  req.session.user = user;
  res.redirect('/login');
});

// Logout
router.get('/logout', (req, res) => {
  req.session.destroy();
  res.redirect('/login');
});

module.exports = router;