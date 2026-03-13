// seeds/users.js
const User = require('../models/User');

// List of users to bootstrap
const seedUsers = [
  { email: 'admin@example.com', password: 'admin123' },
  { email: 'user1@example.com', password: 'password1' },
  { email: 'user2@example.com', password: 'password2' },
  { email: 'test@example.com', password: 'test123' },
  {email: 'sandeepkumar@celigo.com', password: 'password123'},
  {email: 'sandeepkumar+cs1@celigo.com', password: 'password123'},
  {email: 'sandeepkumar+honda@celigo.com', password: 'password123'},
  {email: 'sandeepkumar+owner@celigo.com', password: 'password123'},
  {email: 'sandeepkumar+testcompany@celigo.com', password: 'password123'},
  {email: 'sandeepkumar+testcompany@celigo.com', password: 'password123'},
  {email: 'sandeepkumar+owner4@celigo.com', password: 'password123'},
];

async function seedDatabase() {
  console.log('Seeding users...');
  
  for (const userData of seedUsers) {
    try {
      const existingUser = await User.findOne({ email: userData.email });
      if (!existingUser) {
        const user = new User(userData);
        await user.save();
        console.log(`Created user: ${userData.email}`);
      } else {
        console.log(`User already exists: ${userData.email}`);
      }
    } catch (err) {
      console.error(`Error creating user ${userData.email}:`, err.message);
    }
  }
  
  console.log('User seeding complete.');
}

module.exports = seedDatabase;
