const { Pool } = require('pg');
const crypto = require('crypto');

const pool = global.__pool || (global.__pool = new Pool({
  connectionString: process.env.DATABASE_URL, ssl: { rejectUnauthorized: false }, max: 3 }));
const SECRET = process.env.ADMIN_SECRET || process.env.ADMIN_CODE || '';
const sign = v => crypto.createHmac('sha256', SECRET).update(v).digest('hex');
const eq = (a, b) => { const x = Buffer.from(String(a)), y = Buffer.from(String(b));
  return x.length === y.length && crypto.timingSafeEqual(x, y); };
const isAdmin = req => {
  const m = (req.headers.cookie || '').match(/adm=(\d+)\.([a-f0-9]+)/);
  return !!SECRET && !!m && +m[1] > Date.now() && eq(m[2], sign(m[1]));
};
const COLLS = ['students', 'opps', 'requests', 'regs', 'feedback'];
const TRACKS = ['ذكاء اصطناعي', 'هندسة برمجيات', 'شبكات وأمن المعلومات', 'نظم المعلومات', 'علوم البيانات'];
const str = (v, n = 500) => String(v ?? '').slice(0, n);
const SCHEMA = `CREATE TABLE IF NOT EXISTS docs (coll text NOT NULL, id text NOT NULL, data jsonb NOT NULL, created_at timestamptz NOT NULL DEFAULT now(), PRIMARY KEY (coll, id));
CREATE INDEX IF NOT EXISTS docs_email_idx ON docs ((data->>'email')) WHERE coll = 'students';`;
class HttpError extends Error { constructor(c, m) { super(m); this.code = c; } }
const deny = () => { throw new HttpError(403, 'غير مصرح'); };

module.exports = async (req, res) => {
  try {
    const u = new URL(req.url, 'http://x'), raw = u.searchParams.get('p');
    const p = (raw !== null ? raw : u.pathname.replace(/^\/api\/?/, '')).split('/').filter(Boolean);
    const body = req.body && typeof req.body === 'object' ? req.body : {};
    const adm = isAdmin(req), sid = req.headers['x-sid'] || '';
    const M = req.method, ok = o => res.status(200).json(o);

    // ---- auth ----
    if (p[0] === 'login' && M === 'POST') {
      const email = str(body.email).trim().toLowerCase();
      const r = await pool.query("SELECT id,data FROM docs WHERE coll='students' AND data->>'email'=$1", [email]);
      if (!r.rows[0]) throw new HttpError(404, 'البريد غير مسجل ضمن الطلاب المؤهلين');
      return ok({ id: r.rows[0].id, ...r.rows[0].data });
    }
    if (p[0] === 'admin-login' && M === 'POST') {
      if (!process.env.ADMIN_CODE || !eq(str(body.code), process.env.ADMIN_CODE)) throw new HttpError(401, 'رمز غير صحيح');
      const exp = String(Date.now() + 8 * 3600e3);
      res.setHeader('Set-Cookie', `adm=${exp}.${sign(exp)}; Path=/; HttpOnly; Secure; SameSite=Strict; Max-Age=28800`);
      return ok({ ok: true });
    }
    if (p[0] === 'logout') {
      res.setHeader('Set-Cookie', 'adm=; Path=/; HttpOnly; Secure; SameSite=Strict; Max-Age=0');
      return ok({ ok: true });
    }

    // ---- one-click schema + sample data (admin only, never overwrites existing rows) ----
    if (p[0] === 'seed' && M === 'POST') {
      if (!adm) deny();
      await pool.query(SCHEMA);
      const seed = require('../data/seed.json'); let n = 0;
      for (const [coll, rows] of Object.entries(seed)) for (const r of rows) {
        const x = await pool.query('INSERT INTO docs(coll,id,data) VALUES($1,$2,$3) ON CONFLICT (coll,id) DO NOTHING', [coll, r.id, r.data]); n += x.rowCount; }
      return ok({ ok: true, inserted: n });
    }

    // ---- registration: atomic first-come-first-served ----
    if (p[0] === 'apply' && M === 'POST') {
      const { oid } = body, phone = str(body.phone), s = str(body.sid);
      if (!/^01\d{9}$/.test(phone)) throw new HttpError(400, 'رقم هاتف غير صحيح');
      const c = await pool.connect();
      try {
        await c.query('BEGIN');
        const st = (await c.query("SELECT data FROM docs WHERE coll='students' AND id=$1", [s])).rows[0];
        if (!st) throw new HttpError(403, 'طالب غير مؤهل');
        if ((await c.query("SELECT 1 FROM docs WHERE coll='regs' AND id=$1", [s])).rowCount)
          throw new HttpError(409, 'أنت مسجل بالفعل في فرصة');
        const o = (await c.query("SELECT data FROM docs WHERE coll='opps' AND id=$1 FOR UPDATE", [oid])).rows[0];
        if (!o || o.data.status !== 'published') throw new HttpError(404, 'الفرصة غير متاحة');
        if (o.data.taken >= o.data.cap) throw new HttpError(409, 'اكتملت المقاعد');
        await c.query("UPDATE docs SET data=jsonb_set(data,'{taken}',to_jsonb($2::int)) WHERE coll='opps' AND id=$1", [oid, o.data.taken + 1]);
        await c.query("INSERT INTO docs(coll,id,data) VALUES('regs',$1,$2)", [s, {
          sid: s, name: st.data.name, track: st.data.track, oid, company: o.data.company,
          title: o.data.title, phone, status: 'registered', at: Date.now() }]);
        await c.query('COMMIT');
      } catch (e) { await c.query('ROLLBACK'); throw e; } finally { c.release(); }
      return ok({ ok: true });
    }

    // ---- generic collections ----
    if (p[0] !== 'c' || !COLLS.includes(p[1])) throw new HttpError(404, 'غير موجود');
    const coll = p[1], id = p[2];

    if (M === 'GET' && !id) {
      const open = coll === 'opps', own = coll === 'regs' || coll === 'feedback';
      if (!adm && !open && !own) deny();
      let q = 'SELECT id,data FROM docs WHERE coll=$1', a = [coll];
      if (!adm && own) { q += ' AND id=$2'; a.push(sid); }
      return ok((await pool.query(q + ' ORDER BY created_at', a)).rows);
    }
    if (M === 'GET' && id) {
      if (!adm && !(coll === 'opps' || (['regs', 'feedback'].includes(coll) && id === sid))) deny();
      const r = await pool.query('SELECT data FROM docs WHERE coll=$1 AND id=$2', [coll, id]);
      if (!r.rows[0]) throw new HttpError(404, 'غير موجود');
      return ok(r.rows[0].data);
    }
    if (M === 'POST' && !id) {
      if (coll === 'requests') {           // public company form
        const d = { company: str(body.company, 120), email: str(body.email, 120), title: str(body.title, 160),
          track: str(body.track, 60), cap: Math.max(1, Math.min(200, +body.cap | 0)), loc: str(body.loc, 160),
          desc: str(body.desc, 1500), status: 'pending', at: Date.now() };
        if (!d.company || !/^\S+@\S+\.\S+$/.test(d.email) || !d.title || !TRACKS.includes(d.track)) throw new HttpError(400, 'بيانات ناقصة');
        const nid = 'q' + crypto.randomBytes(5).toString('hex');
        await pool.query("INSERT INTO docs(coll,id,data) VALUES('requests',$1,$2)", [nid, d]);
        return ok({ id: nid });
      }
      if (!adm) deny();
      const nid = coll[0] + crypto.randomBytes(5).toString('hex');
      await pool.query('INSERT INTO docs(coll,id,data) VALUES($1,$2,$3)', [coll, nid, body]);
      return ok({ id: nid });
    }
    if (M === 'PUT' && id) {
      if (coll === 'feedback' && id === sid) {          // student feedback, only after verified completion
        const reg = (await pool.query("SELECT data FROM docs WHERE coll='regs' AND id=$1", [sid])).rows[0];
        if (!reg || reg.data.status !== 'completed') deny();
        const d = { name: reg.data.name, rating: Math.max(1, Math.min(5, +body.rating | 0)), text: str(body.text, 1000) };
        await pool.query('INSERT INTO docs(coll,id,data) VALUES($1,$2,$3) ON CONFLICT (coll,id) DO UPDATE SET data=EXCLUDED.data', [coll, id, d]);
        return ok({ ok: true });
      }
      if (!adm) deny();
      await pool.query('INSERT INTO docs(coll,id,data) VALUES($1,$2,$3) ON CONFLICT (coll,id) DO UPDATE SET data=EXCLUDED.data', [coll, id, body]);
      return ok({ ok: true });
    }
    if (M === 'PATCH' && id) {
      let patch = body;
      if (!adm) {                                        // student may only submit proof for own registration
        if (coll !== 'regs' || id !== sid || Object.keys(body).join() !== 'proof') deny();
        const h = +body.proof?.hours;
        if (!(h > 0 && h < 2000) || !/\.(pdf|jpe?g|png)$/i.test(str(body.proof?.file, 200))) throw new HttpError(400, 'بيانات الإثبات غير صحيحة');
        patch = { proof: { file: str(body.proof.file, 200), hours: h, status: 'pending' } };
      }
      const r = await pool.query('UPDATE docs SET data=data||$3::jsonb WHERE coll=$1 AND id=$2', [coll, id, JSON.stringify(patch)]);
      if (!r.rowCount) throw new HttpError(404, 'غير موجود');
      return ok({ ok: true });
    }
    if (M === 'DELETE' && id) { if (!adm) deny(); await pool.query('DELETE FROM docs WHERE coll=$1 AND id=$2', [coll, id]); return ok({ ok: true }); }
    throw new HttpError(405, 'طريقة غير مدعومة');
  } catch (e) {
    if (!e.code || typeof e.code !== 'number') console.error(e);
    res.status(typeof e.code === 'number' ? e.code : 500).json({ error: typeof e.code === 'number' ? e.message : 'خطأ في الخادم' });
  }
};
