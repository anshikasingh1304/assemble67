const express = require('express');
const path = require('path');
const crypto = require('crypto');
const bcrypt = require('bcryptjs');
const jwt = require('jsonwebtoken');
const Database = require('better-sqlite3');

const app = express();
const PORT = process.env.PORT || 3000;
const JWT_SECRET = process.env.JWT_SECRET || 'assemble-demo-secret-change-me';
// Set ADMIN_EMAIL in the environment to the one account that may access moderation.
const ADMIN_EMAIL = String(process.env.ADMIN_EMAIL || 'admin@skillswap.local').trim().toLowerCase();
const db = new Database(path.join(__dirname, 'skillswap.db'));
db.pragma('foreign_keys = ON');

db.exec(`
CREATE TABLE IF NOT EXISTS users (
 id INTEGER PRIMARY KEY AUTOINCREMENT,
 name TEXT NOT NULL,
 email TEXT NOT NULL UNIQUE,
 password_hash TEXT NOT NULL,
 college TEXT NOT NULL,
 college_domain TEXT NOT NULL,
 college_verified INTEGER NOT NULL DEFAULT 0,
 age18 INTEGER NOT NULL DEFAULT 0,
 open_mode_agreed INTEGER NOT NULL DEFAULT 0,
 region TEXT DEFAULT '',
 city TEXT DEFAULT '',
 bio TEXT DEFAULT '',
 avatar TEXT DEFAULT '',
 phone TEXT DEFAULT '',
 moderation_status TEXT NOT NULL DEFAULT 'active' CHECK(moderation_status IN ('active','warned','suspended','banned')),
 credits INTEGER NOT NULL DEFAULT 0,
 created_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP
);
CREATE TABLE IF NOT EXISTS skills (
 id INTEGER PRIMARY KEY AUTOINCREMENT,
 user_id INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
 name TEXT NOT NULL,
 type TEXT NOT NULL CHECK(type IN ('teach','learn'))
);
CREATE TABLE IF NOT EXISTS availability (
 id INTEGER PRIMARY KEY AUTOINCREMENT,
 user_id INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
 day TEXT NOT NULL,
 start_time TEXT NOT NULL,
 end_time TEXT NOT NULL
);
CREATE TABLE IF NOT EXISTS requests (
 id INTEGER PRIMARY KEY AUTOINCREMENT,
 sender_id INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
 receiver_id INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
 sender_skill TEXT NOT NULL,
 receiver_skill TEXT NOT NULL,
 preferred_day TEXT NOT NULL,
 preferred_time TEXT NOT NULL,
 message TEXT DEFAULT '',
 status TEXT NOT NULL DEFAULT 'pending' CHECK(status IN ('pending','accepted','rejected','cancelled')),
 created_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP
);
CREATE TABLE IF NOT EXISTS swaps (
 id INTEGER PRIMARY KEY AUTOINCREMENT,
 request_id INTEGER NOT NULL UNIQUE REFERENCES requests(id) ON DELETE CASCADE,
 user1_confirmed INTEGER NOT NULL DEFAULT 0,
 user2_confirmed INTEGER NOT NULL DEFAULT 0,
 completed INTEGER NOT NULL DEFAULT 0,
 completed_at TEXT
);
CREATE TABLE IF NOT EXISTS ratings (
 id INTEGER PRIMARY KEY AUTOINCREMENT,
 swap_id INTEGER NOT NULL REFERENCES swaps(id) ON DELETE CASCADE,
 rater_id INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
 rated_user_id INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
 rating INTEGER NOT NULL CHECK(rating BETWEEN 1 AND 5),
 comment TEXT DEFAULT '',
 UNIQUE(swap_id, rater_id)
);
CREATE TABLE IF NOT EXISTS credit_ledger (
 id INTEGER PRIMARY KEY AUTOINCREMENT,
 user_id INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
 amount INTEGER NOT NULL,
 reason TEXT NOT NULL,
 swap_id INTEGER REFERENCES swaps(id),
 created_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP
);
CREATE TABLE IF NOT EXISTS reports (
 id INTEGER PRIMARY KEY AUTOINCREMENT,
 reporter_id INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
 reported_id INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
 reason TEXT NOT NULL,
 status TEXT NOT NULL DEFAULT 'open' CHECK(status IN ('open','dismissed','actioned')),
 admin_note TEXT DEFAULT '',
 reviewed_at TEXT,
 created_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP
);
CREATE TABLE IF NOT EXISTS verification_codes (
 email TEXT PRIMARY KEY,
 code TEXT NOT NULL,
 expires_at INTEGER NOT NULL
);
CREATE TABLE IF NOT EXISTS blocks (
 id INTEGER PRIMARY KEY AUTOINCREMENT,
 blocker_id INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
 blocked_id INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
 created_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP,
 UNIQUE(blocker_id, blocked_id)
);
CREATE TABLE IF NOT EXISTS notifications (
 id INTEGER PRIMARY KEY AUTOINCREMENT,
 user_id INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
 type TEXT NOT NULL,
 title TEXT NOT NULL,
 body TEXT NOT NULL,
 request_id INTEGER REFERENCES requests(id) ON DELETE CASCADE,
 read_at TEXT,
 created_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP
);
CREATE TABLE IF NOT EXISTS password_reset_codes (
 email TEXT PRIMARY KEY,
 code TEXT NOT NULL,
 expires_at INTEGER NOT NULL
);
`);

// Lightweight migrations for databases created by earlier MVP versions.
for (const statement of [
  "ALTER TABLE users ADD COLUMN phone TEXT DEFAULT ''",
  "ALTER TABLE users ADD COLUMN region TEXT DEFAULT ''",
  "ALTER TABLE users ADD COLUMN city TEXT DEFAULT ''",
  "ALTER TABLE users ADD COLUMN moderation_status TEXT NOT NULL DEFAULT 'active'",
  "ALTER TABLE reports ADD COLUMN status TEXT NOT NULL DEFAULT 'open'",
  "ALTER TABLE reports ADD COLUMN admin_note TEXT DEFAULT ''",
  "ALTER TABLE reports ADD COLUMN reviewed_at TEXT"
]) { try { db.exec(statement); } catch {} }

const colleges = [
 {name:'IIIT Bhagalpur', domain:'iiitbh.ac.in'},
 {name:'IIIT Allahabad', domain:'iiita.ac.in'},
 {name:'IIIT Delhi', domain:'iiitd.ac.in'},
 {name:'IIIT Hyderabad', domain:'iiit.ac.in'},
 {name:'IIIT Guwahati', domain:'iiitg.ac.in'},
 {name:'IIIT Sri City', domain:'iiits.in'},
 {name:'IIIT Kalyani', domain:'iiitkalyani.ac.in'},
 {name:'IIIT Pune', domain:'iiitp.ac.in'},
 {name:'IIIT Ranchi', domain:'iiitranchi.ac.in'},
 {name:'IIIT Dharwad', domain:'iiitdwd.ac.in'},
 {name:'IIIT Kottayam', domain:'iiitkottayam.ac.in'},
 {name:'IIIT Kota', domain:'iiitkota.ac.in'},
 {name:'NIT Trichy', domain:'nitt.edu'},
 {name:'BITS Pilani', domain:'pilani.bits-pilani.ac.in'},
 {name:'Delhi University', domain:'du.ac.in'},
 {name:'Christ University', domain:'christuniversity.in'},
 {name:'IIT Guwahati', domain:'iitg.ac.in'},
 {name:'IIT Patna', domain:'iitp.ac.in'}
];
const dayOrder = ['Monday','Tuesday','Wednesday','Thursday','Friday','Saturday','Sunday'];

function auth(req,res,next){
 const h=req.headers.authorization||'';
 if(!h.startsWith('Bearer ')) return res.status(401).json({error:'Login required'});
 try { req.user=jwt.verify(h.slice(7),JWT_SECRET); const u=db.prepare('SELECT moderation_status FROM users WHERE id=?').get(req.user.id); if(!u) return res.status(401).json({error:'Account not found'}); if(u.moderation_status==='banned') return res.status(403).json({error:'This account has been restricted by Assemble moderation.'}); if(u.moderation_status==='suspended') return res.status(403).json({error:'This account is temporarily restricted. Please contact Assemble moderation.'}); next(); }
 catch { return res.status(401).json({error:'Session expired'}); }
}
function canViewContact(viewerId,id){
 if(!viewerId) return false;
 if(Number(viewerId)===Number(id)) return true;
 return !!db.prepare(`SELECT id FROM requests WHERE status='accepted' AND ((sender_id=? AND receiver_id=?) OR (sender_id=? AND receiver_id=?)) LIMIT 1`).get(viewerId,id,id,viewerId);
}
function publicUser(id,viewerId=null){
 const u=db.prepare(`SELECT id,name,email,college,college_verified,age18,open_mode_agreed,region,city,bio,avatar,phone,moderation_status,credits,created_at FROM users WHERE id=?`).get(id);
 if(!u) return null;
 const skills=db.prepare('SELECT id,name,type FROM skills WHERE user_id=? ORDER BY id').all(id);
 const availability=db.prepare('SELECT id,day,start_time,end_time FROM availability WHERE user_id=?').all(id).sort((a,b)=>dayOrder.indexOf(a.day)-dayOrder.indexOf(b.day));
 const rating=db.prepare('SELECT AVG(rating) avg, COUNT(*) count FROM ratings WHERE rated_user_id=?').get(id);
 const swaps=db.prepare(`SELECT COUNT(*) count FROM swaps s JOIN requests r ON r.id=s.request_id WHERE s.completed=1 AND (r.sender_id=? OR r.receiver_id=?)`).get(id,id).count;
 const contactVisible=canViewContact(viewerId,id);
 return {...u,email:contactVisible?u.email:null,phone:contactVisible?(u.phone||''):null,contact_visible:contactVisible,skills,availability,rating: rating.count ? Number(rating.avg.toFixed(1)) : null,rating_count:rating.count,successful_swaps:swaps};
}
function addNotification(userId,type,title,body,requestId=null){
 db.prepare('INSERT INTO notifications(user_id,type,title,body,request_id) VALUES(?,?,?,?,?)').run(userId,type,title,body,requestId);
}
function isBlocked(a,b){
 return !!db.prepare('SELECT id FROM blocks WHERE blocker_id=? AND blocked_id=?').get(a,b);
}
function eitherBlocked(a,b){ return isBlocked(a,b) || isBlocked(b,a); }
function parseTime(value){
 const raw=String(value||'').trim().toUpperCase();
 if(!raw) return null;
 let m=raw.match(/^(\d{1,2})(?::(\d{2}))?\s*(AM|PM)?$/);
 if(!m) return null;
 let h=Number(m[1]), min=Number(m[2]||0), ap=m[3];
 if(min>59) return null;
 if(ap){ if(h<1||h>12) return null; if(ap==='AM'&&h===12) h=0; if(ap==='PM'&&h!==12) h+=12; }
 else if(h>23) return null;
 return h*60+min;
}
function availabilityOverlap(me, other){
 let best=0;
 for(const a of me.availability){
  for(const b of other.availability){
   if(a.day!==b.day) continue;
   const as=parseTime(a.start_time), ae=parseTime(a.end_time), bs=parseTime(b.start_time), be=parseTime(b.end_time);
   if([as,ae,bs,be].some(v=>v===null) || ae<=as || be<=bs) continue;
   best=Math.max(best,Math.max(0,Math.min(ae,be)-Math.max(as,bs)));
  }
 }
 return best;
}
function matchScore(me, other){
 const teach=new Set(me.skills.filter(s=>s.type==='teach').map(s=>s.name.trim().toLowerCase()));
 const learn=new Set(me.skills.filter(s=>s.type==='learn').map(s=>s.name.trim().toLowerCase()));
 const ot=new Set(other.skills.filter(s=>s.type==='teach').map(s=>s.name.trim().toLowerCase()));
 const ol=new Set(other.skills.filter(s=>s.type==='learn').map(s=>s.name.trim().toLowerCase()));
 const a=[...learn].some(x=>ot.has(x));
 const b=[...ol].some(x=>teach.has(x));
 const overlap=availabilityOverlap(me,other);
 // A reciprocal skill exchange + real time overlap is a genuinely perfect match.
 if(a && b && overlap>0) return 100;
 let score=0;
 if(a) score+=40;
 if(b) score+=40;
 if(overlap>0) score+=15;
 if(other.rating) score+=Math.min(5,other.rating);
 return Math.min(99,Math.round(score));
}

app.use(express.json());
app.use(express.static(path.join(__dirname,'public')));

app.get('/api/colleges',(req,res)=>res.json(colleges));

app.post('/api/auth/send-code',(req,res)=>{
 const {email,college}=req.body||{};
 const c=colleges.find(x=>x.name===college);
 if(!c) return res.status(400).json({error:'Choose a supported college'});
 const clean=String(email||'').trim().toLowerCase();
 if(!clean.endsWith('@'+c.domain)) return res.status(400).json({error:`Use your ${c.name} email ending in @${c.domain}`});
 const code=String(Math.floor(100000+Math.random()*900000));
 db.prepare('INSERT OR REPLACE INTO verification_codes(email,code,expires_at) VALUES(?,?,?)').run(clean,code,Date.now()+30*60*1000);
 console.log(`[Assemble demo OTP] ${clean}: ${code}`);
 res.json({ok:true,message:'Verification code generated',expires_in:1800});
});

app.get('/api/auth/demo-code', (req,res)=>{
 const email=String(req.query.email||'').trim().toLowerCase();
 const v=db.prepare('SELECT code,expires_at FROM verification_codes WHERE email=?').get(email);
 if(!v) return res.status(404).json({error:'No verification code found. Please request a new code.'});
 if(v.expires_at<Date.now()) return res.status(400).json({error:'That verification code has expired. Please request a new one.'});
 res.json({demo_code:v.code,expires_at:v.expires_at});
});

app.post('/api/auth/signup',async(req,res)=>{
 const {name,email,password,college,code,age18=false,openMode=false}=req.body||{};
 const c=colleges.find(x=>x.name===college);
 if(!c||!name||!email||!password||!code) return res.status(400).json({error:'Please complete all required fields'});
 const clean=String(email).trim().toLowerCase();
 if(!clean.endsWith('@'+c.domain)) return res.status(400).json({error:'College email does not match selected college'});
 const v=db.prepare('SELECT * FROM verification_codes WHERE email=?').get(clean);
 if(!v) return res.status(400).json({error:'No verification code found. Please request a new code.'});
 if(v.expires_at<Date.now()) return res.status(400).json({error:'That verification code has expired. Please request a new one.'});
 if(v.code!==String(code).trim()) return res.status(400).json({error:'That verification code is incorrect. Please check the 6 digits and try again.'});
 if(db.prepare('SELECT id FROM users WHERE email=?').get(clean)) return res.status(409).json({error:'An account already exists for this email'});
 if(openMode&&!age18) return res.status(400).json({error:'Open Mode requires 18+ confirmation'});
 const hash=await bcrypt.hash(password,12);
 const info=db.prepare(`INSERT INTO users(name,email,password_hash,college,college_domain,college_verified,age18,open_mode_agreed,region,city) VALUES(?,?,?,?,?,1,?,?,?,?)`).run(name.trim(),clean,hash,c.name,c.domain,age18?1:0,openMode?1:0,'','');
 db.prepare('DELETE FROM verification_codes WHERE email=?').run(clean);
 const token=jwt.sign({id:info.lastInsertRowid},JWT_SECRET,{expiresIn:'7d'});
 res.json({token,user:publicUser(info.lastInsertRowid,info.lastInsertRowid)});
});

app.post('/api/auth/login',async(req,res)=>{
 const {email,password}=req.body||{};
 const u=db.prepare('SELECT * FROM users WHERE email=?').get(String(email||'').trim().toLowerCase());
 if(!u||!(await bcrypt.compare(password||'',u.password_hash))) return res.status(401).json({error:'Invalid email or password'});
 if(u.moderation_status==='banned') return res.status(403).json({error:'This account has been restricted by Assemble moderation.'});
 if(u.moderation_status==='suspended') return res.status(403).json({error:'This account is temporarily restricted. Please contact Assemble moderation.'});
 const token=jwt.sign({id:u.id},JWT_SECRET,{expiresIn:'7d'});
 res.json({token,user:publicUser(u.id)});
});

app.get('/api/me',auth,(req,res)=>res.json(publicUser(req.user.id,req.user.id)));
app.put('/api/me',auth,(req,res)=>{
 const {name,bio,phone,age18,openMode,region,city}=req.body||{};
 const existing=publicUser(req.user.id);
 const nextRegion=String(region ?? existing.region ?? '').trim();
 const nextCity=String(city ?? existing.city ?? '').trim();
 if(openMode && !age18 && !existing.age18) return res.status(400).json({error:'Open Mode requires 18+ confirmation'});
 if(openMode && (!nextRegion || !nextCity)) return res.status(400).json({error:'Add your region and city before enabling Open Mode'});
 db.prepare('UPDATE users SET name=COALESCE(?,name), bio=COALESCE(?,bio), phone=COALESCE(?,phone), age18=COALESCE(?,age18), open_mode_agreed=COALESCE(?,open_mode_agreed), region=COALESCE(?,region), city=COALESCE(?,city) WHERE id=?').run(name??null,bio??null,phone??null,age18==null?null:(age18?1:0),openMode==null?null:(openMode?1:0),region==null?null:nextRegion,city==null?null:nextCity,req.user.id);
 res.json(publicUser(req.user.id,req.user.id));
});


app.post('/api/me/skills',auth,(req,res)=>{
 const {name,type}=req.body||{};
 if(!name||!['teach','learn'].includes(type)) return res.status(400).json({error:'Invalid skill'});
 const exists=db.prepare('SELECT id FROM skills WHERE user_id=? AND lower(name)=lower(?) AND type=?').get(req.user.id,name.trim(),type);
 if(!exists) db.prepare('INSERT INTO skills(user_id,name,type) VALUES(?,?,?)').run(req.user.id,name.trim(),type);
 res.json(publicUser(req.user.id));
});
app.delete('/api/me/skills/:id',auth,(req,res)=>{db.prepare('DELETE FROM skills WHERE id=? AND user_id=?').run(req.params.id,req.user.id);res.json(publicUser(req.user.id));});
app.post('/api/me/availability',auth,(req,res)=>{
 const {day,start_time,end_time}=req.body||{};
 if(!dayOrder.includes(day)||!start_time||!end_time) return res.status(400).json({error:'Invalid availability'});
 db.prepare('INSERT INTO availability(user_id,day,start_time,end_time) VALUES(?,?,?,?)').run(req.user.id,day,start_time,end_time);
 res.json(publicUser(req.user.id));
});
app.delete('/api/me/availability/:id',auth,(req,res)=>{db.prepare('DELETE FROM availability WHERE id=? AND user_id=?').run(req.params.id,req.user.id);res.json(publicUser(req.user.id));});

app.get('/api/users',auth,(req,res)=>{
 const me=publicUser(req.user.id); const q=String(req.query.q||'').toLowerCase();
 const mode=req.query.mode==='open'?'open':'campus';
 const region=String(req.query.region||'').trim().toLowerCase();
 const city=String(req.query.city||'').trim().toLowerCase();
 let users=db.prepare('SELECT id FROM users WHERE id!=? AND college_verified=1').all(req.user.id).map(x=>publicUser(x.id)).filter(u=>!eitherBlocked(req.user.id,u.id));
 if(mode==='campus') users=users.filter(u=>u.college===me.college);
 if(mode==='open') users=users.filter(u=>u.age18===1 && u.open_mode_agreed===1 && u.region && u.city);
 if(region) users=users.filter(u=>String(u.region||'').toLowerCase()===region);
 if(city) users=users.filter(u=>String(u.city||'').toLowerCase()===city);
 if(q) users=users.filter(u=>[u.name,u.college,u.region,u.city,...u.skills.map(s=>s.name)].join(' ').toLowerCase().includes(q));
 users=users.map(u=>({...u,match_score:matchScore(me,u)})).sort((a,b)=>b.match_score-a.match_score);
 res.json(users);
});
app.get('/api/users/:id',auth,(req,res)=>{const u=publicUser(req.params.id,req.user.id); if(!u)return res.status(404).json({error:'User not found'});res.json({...u,match_score:matchScore(publicUser(req.user.id),u)});});

app.post('/api/requests',auth,(req,res)=>{
 const {receiver_id,sender_skill,receiver_skill,preferred_day,preferred_time,message}=req.body||{};
 const receiver=publicUser(receiver_id); const me=publicUser(req.user.id);
 if(!receiver) return res.status(404).json({error:'User not found'});
 if(receiver.college!==me.college && !(me.age18&&me.open_mode_agreed&&receiver.age18&&receiver.open_mode_agreed)) return res.status(403).json({error:'This student is outside your campus. Enable Open Mode after 18+ confirmation.'});
 if(eitherBlocked(req.user.id,receiver_id)) return res.status(403).json({error:'You cannot send a request to this user.'});
 const info=db.prepare(`INSERT INTO requests(sender_id,receiver_id,sender_skill,receiver_skill,preferred_day,preferred_time,message) VALUES(?,?,?,?,?,?,?)`).run(req.user.id,receiver_id,sender_skill,receiver_skill,preferred_day,preferred_time,message||'');
 addNotification(receiver_id,'request','New swap request',`${me.name} sent you a swap request.`,info.lastInsertRowid);
 addNotification(req.user.id,'request_sent','swap request sent',`Your request to ${receiver.name} was sent successfully.`,info.lastInsertRowid);
 res.json({request_id:info.lastInsertRowid});
});
app.get('/api/requests',auth,(req,res)=>{
 const rows=db.prepare(`SELECT r.*, su.name sender_name,su.college sender_college,su.id sender_user_id, ru.name receiver_name,ru.college receiver_college FROM requests r JOIN users su ON su.id=r.sender_id JOIN users ru ON ru.id=r.receiver_id WHERE (r.sender_id=? OR r.receiver_id=?) AND NOT EXISTS (SELECT 1 FROM blocks b WHERE (b.blocker_id=? AND b.blocked_id=CASE WHEN r.sender_id=? THEN r.receiver_id ELSE r.sender_id END) OR (b.blocker_id=CASE WHEN r.sender_id=? THEN r.receiver_id ELSE r.sender_id END AND b.blocked_id=?)) ORDER BY r.created_at DESC`).all(req.user.id,req.user.id,req.user.id,req.user.id,req.user.id,req.user.id);
 res.json(rows.map(r=>({...r, direction:r.sender_id===req.user.id?'sent':'received'})));
});
app.patch('/api/requests/:id',auth,(req,res)=>{
 const {status}=req.body||{}; const r=db.prepare('SELECT * FROM requests WHERE id=?').get(req.params.id);
 if(!r||r.receiver_id!==req.user.id||r.status!=='pending'||!['accepted','rejected'].includes(status)) return res.status(403).json({error:'This request is no longer pending.'});
 db.prepare('UPDATE requests SET status=? WHERE id=?').run(status,r.id);
 if(status==='accepted') {
  db.prepare('INSERT OR IGNORE INTO swaps(request_id) VALUES(?)').run(r.id);
  const receiverName=db.prepare('SELECT name FROM users WHERE id=?').get(req.user.id).name;
  addNotification(r.sender_id,'request_update','swap request accepted',`${receiverName} accepted your swap request. Your swap is now active. After the session happens, open Swaps and confirm it.`,r.id);
  addNotification(req.user.id,'request_update','Swap is now active',`You accepted ${db.prepare('SELECT name FROM users WHERE id=?').get(r.sender_id).name}'s request. After the session happens, open Swaps and confirm it.`,r.id);
 } else {
  const receiverName=db.prepare('SELECT name FROM users WHERE id=?').get(req.user.id).name;
  addNotification(r.sender_id,'request_update','swap request declined',`${receiverName} declined your swap request.`,r.id);
 }
 res.json({ok:true});
});

app.get('/api/swaps',auth,(req,res)=>{
 const rows=db.prepare(`SELECT s.*,r.sender_id,r.receiver_id,r.sender_skill,r.receiver_skill,r.preferred_day,r.preferred_time,r.message, su.name sender_name,ru.name receiver_name FROM swaps s JOIN requests r ON r.id=s.request_id JOIN users su ON su.id=r.sender_id JOIN users ru ON ru.id=r.receiver_id WHERE r.sender_id=? OR r.receiver_id=? ORDER BY s.id DESC`).all(req.user.id,req.user.id);
 res.json(rows.map(s=>{const otherId=s.sender_id===req.user.id?s.receiver_id:s.sender_id;const other=publicUser(otherId,req.user.id);const myRating=db.prepare('SELECT id FROM ratings WHERE swap_id=? AND rater_id=?').get(s.id,req.user.id);return {...s,other,my_confirmed:s.sender_id===req.user.id?!!s.user1_confirmed:!!s.user2_confirmed,other_confirmed:s.sender_id===req.user.id?!!s.user2_confirmed:!!s.user1_confirmed,my_rating:!!myRating};}));
});
app.post('/api/swaps/:id/confirm',auth,(req,res)=>{
 const s=db.prepare(`SELECT s.*,r.sender_id,r.receiver_id FROM swaps s JOIN requests r ON r.id=s.request_id WHERE s.id=?`).get(req.params.id);
 if(!s||![s.sender_id,s.receiver_id].includes(req.user.id)) return res.status(403).json({error:'Not allowed'});
 const field=req.user.id===s.sender_id?'user1_confirmed':'user2_confirmed';
 db.prepare(`UPDATE swaps SET ${field}=1 WHERE id=?`).run(s.id);
 const fresh=db.prepare('SELECT * FROM swaps WHERE id=?').get(s.id);
 if(fresh.user1_confirmed&&fresh.user2_confirmed&&!fresh.completed){
   const tx=db.transaction(()=>{
     db.prepare('UPDATE swaps SET completed=1,completed_at=CURRENT_TIMESTAMP WHERE id=?').run(s.id);
     const ids=[s.sender_id,s.receiver_id];
     for(const id of ids){db.prepare('UPDATE users SET credits=credits+1 WHERE id=?').run(id);db.prepare('INSERT INTO credit_ledger(user_id,amount,reason,swap_id) VALUES(?,?,?,?)').run(id,1,'Completed swap',s.id);}
     for(const id of ids){const otherId=id===s.sender_id?s.receiver_id:s.sender_id;const otherName=db.prepare('SELECT name FROM users WHERE id=?').get(otherId).name;addNotification(id,'swap_completed','Assemble completed 🎉',`You and ${otherName} both confirmed. You earned +1 SkillCredit and 1 successful swap.`,s.request_id);}
   }); tx();
  } else {
   const otherId=req.user.id===s.sender_id?s.receiver_id:s.sender_id;
   const confirmer=db.prepare('SELECT name FROM users WHERE id=?').get(req.user.id).name;
   addNotification(otherId,'confirmation','Confirmation received',`${confirmer} confirmed that your swap happened. Confirm it too to complete the swap.`,s.request_id);
  }
 res.json({swap:db.prepare('SELECT * FROM swaps WHERE id=?').get(s.id)});
});
app.post('/api/swaps/:id/rate',auth,(req,res)=>{
 const {rating,comment}=req.body||{}; const numericRating=Number(rating); const s=db.prepare(`SELECT s.*,r.sender_id,r.receiver_id FROM swaps s JOIN requests r ON r.id=s.request_id WHERE s.id=?`).get(req.params.id);
 if(!s||!s.completed||![s.sender_id,s.receiver_id].includes(req.user.id)) return res.status(403).json({error:'Rating is only available after both users confirm the session'});
 if(!Number.isInteger(numericRating)||numericRating<1||numericRating>5) return res.status(400).json({error:'Choose a rating from 1 to 5 stars'});
 const rated=s.sender_id===req.user.id?s.receiver_id:s.sender_id;
 db.prepare('INSERT OR REPLACE INTO ratings(swap_id,rater_id,rated_user_id,rating,comment) VALUES(?,?,?,?,?)').run(s.id,req.user.id,rated,numericRating,String(comment||'').slice(0,500));
 res.json({ok:true});
});
app.get('/api/notifications',auth,(req,res)=>{
 const rows=db.prepare(`SELECT n.*,u.name sender_name FROM notifications n LEFT JOIN requests r ON r.id=n.request_id LEFT JOIN users u ON u.id=r.sender_id WHERE n.user_id=? ORDER BY n.id DESC LIMIT 30`).all(req.user.id);
 res.json(rows);
});
app.post('/api/notifications/read-all',auth,(req,res)=>{db.prepare('UPDATE notifications SET read_at=CURRENT_TIMESTAMP WHERE user_id=? AND read_at IS NULL').run(req.user.id);res.json({ok:true});});
app.post('/api/block',auth,(req,res)=>{
 const {blocked_id}=req.body||{};
 if(!blocked_id || Number(blocked_id)===Number(req.user.id)) return res.status(400).json({error:'Invalid user'});
 if(!publicUser(blocked_id)) return res.status(404).json({error:'User not found'});
 db.prepare('INSERT OR IGNORE INTO blocks(blocker_id,blocked_id) VALUES(?,?)').run(req.user.id,blocked_id);
 res.json({ok:true});
});
app.delete('/api/block/:id',auth,(req,res)=>{db.prepare('DELETE FROM blocks WHERE blocker_id=? AND blocked_id=?').run(req.user.id,req.params.id);res.json({ok:true});});
app.get('/api/blocks',auth,(req,res)=>res.json(db.prepare('SELECT b.blocked_id,u.name,u.college FROM blocks b JOIN users u ON u.id=b.blocked_id WHERE b.blocker_id=? ORDER BY b.id DESC').all(req.user.id)));
app.post('/api/reports',auth,(req,res)=>{const {reported_id,reason}=req.body||{};if(!reported_id||!reason)return res.status(400).json({error:'Please provide a reason'});if(!publicUser(reported_id))return res.status(404).json({error:'User not found'});db.prepare('INSERT INTO reports(reporter_id,reported_id,reason) VALUES(?,?,?)').run(req.user.id,reported_id,reason.trim());res.json({ok:true});});

app.post('/api/auth/forgot-password',(req,res)=>{
 const email=String(req.body?.email||'').trim().toLowerCase();
 if(!email) return res.status(400).json({error:'Enter your college email'});
 const u=db.prepare('SELECT id FROM users WHERE email=?').get(email);
 if(!u) return res.status(404).json({error:'No Assemble account was found for that email'});
 const code=String(Math.floor(100000+Math.random()*900000));
 db.prepare('INSERT OR REPLACE INTO password_reset_codes(email,code,expires_at) VALUES(?,?,?)').run(email,code,Date.now()+30*60*1000);
 console.log(`[Assemble demo reset code] ${email}: ${code}`);
 res.json({ok:true,demo_code:code,expires_in:1800});
});
app.post('/api/auth/reset-password',async(req,res)=>{
 const email=String(req.body?.email||'').trim().toLowerCase(), code=String(req.body?.code||'').trim(), password=String(req.body?.password||'');
 if(!email||!code||password.length<6) return res.status(400).json({error:'Enter your email, 6-digit code and a password of at least 6 characters'});
 const row=db.prepare('SELECT * FROM password_reset_codes WHERE email=?').get(email);
 if(!row) return res.status(400).json({error:'No reset code found. Please request a new one.'});
 if(row.expires_at<Date.now()) return res.status(400).json({error:'That reset code has expired. Please request a new one.'});
 if(row.code!==code) return res.status(400).json({error:'That reset code is incorrect'});
 const hash=await bcrypt.hash(password,12);
 db.prepare('UPDATE users SET password_hash=? WHERE email=?').run(hash,email);
 db.prepare('DELETE FROM password_reset_codes WHERE email=?').run(email);
 res.json({ok:true});
});


function adminOnly(req,res,next){
 const u=db.prepare('SELECT id,email FROM users WHERE id=?').get(req.user.id);
 if(!u || String(u.email).toLowerCase()!==ADMIN_EMAIL) return res.status(403).json({error:'Admin access denied.'});
 next();
}
app.get('/api/admin/me',auth,adminOnly,(req,res)=>res.json({ok:true,admin:true,email:ADMIN_EMAIL}));
app.get('/api/admin/reports',auth,adminOnly,(req,res)=>{
 const rows=db.prepare(`SELECT r.id,r.reason,r.status,r.admin_note,r.reviewed_at,r.created_at, reporter.id reporter_id,reporter.name reporter_name,reporter.email reporter_email, reported.id reported_id,reported.name reported_name,reported.email reported_email,reported.college reported_college,reported.phone reported_phone,reported.moderation_status FROM reports r JOIN users reporter ON reporter.id=r.reporter_id JOIN users reported ON reported.id=r.reported_id ORDER BY CASE r.status WHEN 'open' THEN 0 ELSE 1 END, r.id DESC`).all();
 res.json(rows);
});
app.patch('/api/admin/reports/:id',auth,adminOnly,(req,res)=>{
 const {status='actioned',admin_note=''}=req.body||{};
 if(!['open','dismissed','actioned'].includes(status)) return res.status(400).json({error:'Invalid report status'});
 const r=db.prepare('SELECT * FROM reports WHERE id=?').get(req.params.id); if(!r) return res.status(404).json({error:'Report not found'});
 db.prepare('UPDATE reports SET status=?,admin_note=?,reviewed_at=CURRENT_TIMESTAMP WHERE id=?').run(status,String(admin_note||'').slice(0,500),r.id);
 res.json({ok:true});
});
app.post('/api/admin/users/:id/action',auth,adminOnly,(req,res)=>{
 const {action}=req.body||{}; const allowed={warned:'warned',suspend:'suspended',ban:'banned',restore:'active'}; const next=allowed[action];
 if(!next) return res.status(400).json({error:'Invalid moderation action'});
 const u=db.prepare('SELECT id,email FROM users WHERE id=?').get(req.params.id); if(!u) return res.status(404).json({error:'User not found'});
 if(String(u.email).toLowerCase()===ADMIN_EMAIL) return res.status(400).json({error:'The admin account cannot be moderated.'});
 db.prepare('UPDATE users SET moderation_status=? WHERE id=?').run(next,u.id);
 res.json({ok:true,status:next});
});

app.get('/api/health',(req,res)=>res.json({ok:true}));
app.get('/{*splat}',(req,res)=>res.sendFile(path.join(__dirname,'public','index.html')));
if (process.env.VERCEL !== '1') app.listen(PORT,()=>console.log(`Assemble running at http://localhost:${PORT}`));
module.exports = app;
