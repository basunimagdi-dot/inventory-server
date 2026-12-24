// PostgreSQL access: one generic documents table (collection + id + JSON data),
// plus users, sessions, uploaded pictures and an audit log.
import pg from 'pg';

function sslConfig() {
  const ca = process.env.DATABASE_CA_CERT;
  if (ca && ca.trim()) return { ca };
  const url = process.env.DATABASE_URL || '';
  if (/sslmode=(require|verify-ca|verify-full)/.test(url)) return { rejectUnauthorized: false };
  return undefined;
}

function connectionString() {
  // pg treats sslmode in the URL as its own setting; we pass ssl separately.
  return (process.env.DATABASE_URL || '').replace(/([?&])sslmode=[^&]*&?/, '$1').replace(/[?&]$/, '');
}

export const pool = new pg.Pool({ connectionString: connectionString(), ssl: sslConfig(), max: 10 });
// The database restarting must not take the app down with it: the next request opens a new connection.
pool.on('error', (e) => console.error('database connection lost:', e.message));
// The same for a connection in the middle of its work: that work fails with its own message.
pool.on('connect', (c) => c.on('error', () => {}));

export async function migrate() {
  await pool.query(`
    CREATE TABLE IF NOT EXISTS docs (
      collection text NOT NULL,
      id text NOT NULL,
      data jsonb NOT NULL,
      created_at timestamptz NOT NULL DEFAULT clock_timestamp(),
      updated_at timestamptz NOT NULL DEFAULT now(),
      updated_by text,
      PRIMARY KEY (collection, id)
    );
    ALTER TABLE docs ADD COLUMN IF NOT EXISTS created_at timestamptz NOT NULL DEFAULT clock_timestamp();
    CREATE TABLE IF NOT EXISTS users (
      id serial PRIMARY KEY,
      username text UNIQUE NOT NULL,
      name text NOT NULL DEFAULT '',
      role text NOT NULL,
      pass_hash text NOT NULL,
      active boolean NOT NULL DEFAULT true,
      created_at timestamptz NOT NULL DEFAULT now()
    );
    ALTER TABLE users ADD COLUMN IF NOT EXISTS scope jsonb NOT NULL DEFAULT '{}'::jsonb;
    ALTER TABLE users DROP CONSTRAINT IF EXISTS users_role_check;
    ALTER TABLE users ADD CONSTRAINT users_role_check CHECK (role IN ('admin','wh_manager','keeper','accountant','viewer'));
    CREATE TABLE IF NOT EXISTS sessions (
      token text PRIMARY KEY,
      user_id int NOT NULL REFERENCES users(id) ON DELETE CASCADE,
      expires_at timestamptz NOT NULL
    );
    ALTER TABLE sessions ADD COLUMN IF NOT EXISTS preview jsonb;
    CREATE TABLE IF NOT EXISTS assets (
      id text PRIMARY KEY,
      mime text NOT NULL,
      bytes bytea NOT NULL,
      created_at timestamptz NOT NULL DEFAULT now(),
      created_by text
    );
    ALTER TABLE assets ADD COLUMN IF NOT EXISTS name text;
    CREATE TABLE IF NOT EXISTS upload_links (
      id text PRIMARY KEY,
      token text UNIQUE NOT NULL,
      label text NOT NULL DEFAULT '',
      whs jsonb NOT NULL DEFAULT '[]'::jsonb,
      active boolean NOT NULL DEFAULT true,
      created_at timestamptz NOT NULL DEFAULT now(),
      created_by text,
      last_used timestamptz
    );
    CREATE TABLE IF NOT EXISTS audit (
      id bigserial PRIMARY KEY,
      at timestamptz NOT NULL DEFAULT now(),
      username text,
      collection text,
      doc_id text,
      op text
    );
    ALTER TABLE audit ADD COLUMN IF NOT EXISTS label text;
    ALTER TABLE audit ADD COLUMN IF NOT EXISTS changes jsonb;
    ALTER TABLE audit ADD COLUMN IF NOT EXISTS op_id text;
    CREATE TABLE IF NOT EXISTS login_tries (
      key text PRIMARY KEY,
      n int NOT NULL DEFAULT 1,
      since timestamptz NOT NULL DEFAULT now()
    );
    CREATE TABLE IF NOT EXISTS login_known (
      username text NOT NULL,
      who text NOT NULL,
      at timestamptz NOT NULL DEFAULT now(),
      PRIMARY KEY (username, who)
    );
    CREATE TABLE IF NOT EXISTS ops (
      id text PRIMARY KEY,
      at timestamptz NOT NULL DEFAULT now(),
      username text NOT NULL,
      name text NOT NULL,
      hash text NOT NULL,
      result jsonb NOT NULL
    );
    CREATE INDEX IF NOT EXISTS docs_move_item ON docs ((data->>'itemId')) WHERE collection = 'moves';
    CREATE INDEX IF NOT EXISTS docs_move_date ON docs ((data->>'date')) WHERE collection = 'moves';
    CREATE INDEX IF NOT EXISTS docs_by_doc ON docs (collection, (data->>'docId')) WHERE collection IN ('moves', 'payments');
    CREATE INDEX IF NOT EXISTS docs_item_photo ON docs ((data->>'photo')) WHERE collection = 'items' AND data->>'photo' <> '';
    CREATE INDEX IF NOT EXISTS docs_count_photos ON docs USING gin ((data->'photos')) WHERE collection = 'counts';
    CREATE INDEX IF NOT EXISTS docs_inbox_files ON docs USING gin ((data->'files') jsonb_path_ops) WHERE collection = 'inbox';
    DELETE FROM ops WHERE at < now() - interval '60 days';
  `);
}
