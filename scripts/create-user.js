// Create a user, or reset an existing user's password and role, from the server console.
// node --env-file=<settings file> scripts/create-user.js <username> <name> <admin|wh_manager|accountant> <password>
import { pool, migrate } from '../lib/db.js';
import { hashPassword, passwordProblem } from '../lib/auth.js';

const [username, name, role, password] = process.argv.slice(2);
if (!username || !role || !password) {
  console.error('Usage: node scripts/create-user.js <username> <name> <admin|wh_manager|accountant> <password>');
  process.exit(1);
}
if (!['admin', 'wh_manager', 'accountant'].includes(role)) { console.error('From the console use admin, wh_manager or accountant; set storekeepers and viewers from the users page.'); process.exit(1); }
const problem = passwordProblem(password);
if (problem) { console.error('Password must be at least 8 characters.'); process.exit(1); }
await migrate();
const u = username.trim().toLowerCase();
await pool.query(
  `INSERT INTO users (username, name, role, pass_hash) VALUES ($1,$2,$3,$4)
   ON CONFLICT (username) DO UPDATE SET name = EXCLUDED.name, role = EXCLUDED.role, pass_hash = EXCLUDED.pass_hash, active = true`,
  [u, name || u, role, await hashPassword(password)]);
await pool.query('DELETE FROM sessions WHERE user_id = (SELECT id FROM users WHERE username = $1)', [u]);
console.log(`User "${u}" is ready (${role}).`);
await pool.end();
