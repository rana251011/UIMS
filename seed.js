const { Pool } = require('pg');
const fs = require('fs'), path = require('path');
(async () => {
  const pool = new Pool({ connectionString: process.env.DATABASE_URL, ssl: { rejectUnauthorized: false } });
  await pool.query(fs.readFileSync(path.join(__dirname, '../db/schema.sql'), 'utf8'));
  const seed = JSON.parse(fs.readFileSync(path.join(__dirname, '../data/seed.json'), 'utf8'));
  let n = 0;
  for (const [coll, rows] of Object.entries(seed))
    for (const r of rows) {
      await pool.query(
        'INSERT INTO docs(coll,id,data) VALUES($1,$2,$3) ON CONFLICT (coll,id) DO UPDATE SET data=EXCLUDED.data',
        [coll, r.id, r.data]); n++;
    }
  console.log('Seeded', n, 'records'); await pool.end();
})().catch(e => { console.error(e); process.exit(1); });
