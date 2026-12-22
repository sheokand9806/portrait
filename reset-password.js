// Usage:  node reset-password.js "NewStrongPassword" [username]
const bcrypt = require('bcryptjs');
const db = require('./db');

const [pass, user = 'admin'] = process.argv.slice(2);
if (!pass || pass.length < 8) {
  console.error('Usage: node reset-password.js "NewPassword(min 8 chars)" [username]');
  process.exit(1);
}
const hash = bcrypt.hashSync(pass, 10);
const exists = db.prepare('SELECT 1 FROM admins WHERE username = ?').get(user);
if (exists) db.prepare('UPDATE admins SET password_hash = ? WHERE username = ?').run(hash, user);
else db.prepare('INSERT INTO admins (username, password_hash) VALUES (?, ?)').run(user, hash);
console.log(`Password for "${user}" has been set. You can now log in at /admin.`);
