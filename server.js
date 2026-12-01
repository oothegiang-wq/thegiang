const express = require("express");
const session = require("express-session");
const Database = require("better-sqlite3");
const rateLimit = require("express-rate-limit");
const helmet = require("helmet");
const crypto = require("crypto");
const path = require("path");

const app = express();
const PORT = process.env.PORT || 3000;
const ADMIN_PASSWORD = process.env.ADMIN_PASSWORD;
const VISITOR_PASSWORD = process.env.VISITOR_PASSWORD;
const SESSION_SECRET = process.env.SESSION_SECRET;
const DOCUMENT_URL = process.env.DOCUMENT_URL;
const DB_PATH = process.env.DB_PATH || path.join(__dirname, "thegiang.sqlite");

if (!ADMIN_PASSWORD || !VISITOR_PASSWORD || !SESSION_SECRET || !DOCUMENT_URL) {
  console.error("Set ADMIN_PASSWORD, VISITOR_PASSWORD, SESSION_SECRET and DOCUMENT_URL.");
  process.exit(1);
}
try {
  const u = new URL(DOCUMENT_URL);
  if (!["http:", "https:"].includes(u.protocol)) throw new Error();
} catch { console.error("DOCUMENT_URL must be a valid http(s) URL."); process.exit(1); }

const db = new Database(DB_PATH);
db.pragma("journal_mode = WAL");
db.pragma("foreign_keys = ON");
db.exec(`
CREATE TABLE IF NOT EXISTS orders (
 id TEXT PRIMARY KEY, name TEXT NOT NULL, coupon TEXT, amount INTEGER NOT NULL,
 status TEXT NOT NULL DEFAULT 'pending_payment',
 request_hash TEXT NOT NULL, created_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP,
 paid_at TEXT, decided_at TEXT, used_at TEXT
);
CREATE TABLE IF NOT EXISTS coupons (
 code TEXT PRIMARY KEY, percent INTEGER NOT NULL CHECK(percent IN (50,100)),
 enabled INTEGER NOT NULL DEFAULT 1, created_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP
);
`);
const couponCount = db.prepare("SELECT COUNT(*) n FROM coupons").get().n;
if (!couponCount) {
  db.prepare("INSERT INTO coupons(code,percent) VALUES (?,?)").run("GIANG50", 50);
  db.prepare("INSERT INTO coupons(code,percent) VALUES (?,?)").run("GIANG100", 100);
}

app.use(helmet({ contentSecurityPolicy: { directives: {
 defaultSrc: ["'self'"], styleSrc: ["'self'", "'unsafe-inline'"],
 scriptSrc: ["'self'"], imgSrc: ["'self'", "data:"]
}}}));
app.use(express.json({limit:"10kb"}));
app.use(session({
 name:"thegiang_admin", secret:SESSION_SECRET, resave:false, saveUninitialized:false,
 cookie:{httpOnly:true,sameSite:"strict",secure:process.env.NODE_ENV==="production",maxAge:4*60*60*1000}
}));
app.use(express.static(path.join(__dirname,"public")));
const limiter = rateLimit({windowMs:15*60*1000,limit:12,standardHeaders:true,legacyHeaders:false});
const adminLimiter = rateLimit({windowMs:15*60*1000,limit:8,standardHeaders:true,legacyHeaders:false});
const hash = s => crypto.createHash("sha256").update(s).digest("hex");
const rand = n => crypto.randomBytes(n).toString("hex");
const admin = (req,res,next)=>req.session?.isAdmin?next():res.status(401).json({error:"Vui lòng đăng nhập quản trị."});
function readTicket(req) {
 const raw=req.headers["x-order-ticket"] || "";
 const [id,secret]=String(raw).split(".");
 if(!id || !secret) return null;
 const row=db.prepare("SELECT * FROM orders WHERE id=?").get(id);
 return row && row.request_hash===hash(secret) ? row : null;
}
app.get("/api/coupons/:code",(req,res)=>{
 const c=db.prepare("SELECT code,percent FROM coupons WHERE code=? AND enabled=1").get(String(req.params.code).trim().toUpperCase());
 if(!c) return res.status(404).json({error:"Mã giảm giá không hợp lệ hoặc đã tắt."});
 res.json({code:c.code,percent:c.percent,amount:50000-Math.round(50000*c.percent/100)});
});
app.post("/api/order",limiter,(req,res)=>{
 const name=String(req.body.name||"").trim().replace(/\s+/g," ");
 const password=String(req.body.password||"");
 const code=String(req.body.coupon||"").trim().toUpperCase();
 if(password!==VISITOR_PASSWORD) return res.status(401).json({error:"Mật khẩu truy cập không đúng."});
 if(name.length<2||name.length>60) return res.status(400).json({error:"Tên phải từ 2 đến 60 ký tự."});
 let percent=0;
 if(code) {
  const c=db.prepare("SELECT percent FROM coupons WHERE code=? AND enabled=1").get(code);
  if(!c) return res.status(400).json({error:"Mã giảm giá không hợp lệ."});
  percent=c.percent;
 }
 const amount=50000-Math.round(50000*percent/100);
 const id=rand(16), secret=rand(32);
 db.prepare("INSERT INTO orders(id,name,coupon,amount,request_hash,status) VALUES(?,?,?,?,?,'pending_payment')")
   .run(id,name,code||null,amount,hash(secret));
 res.json({ok:true,ticket:`${id}.${secret}`,amount,status:"pending_payment",
   message:amount===0?"Đơn 0đ đã tạo. Chờ bạn kiểm tra và phê duyệt.":"Đơn đã tạo. Vui lòng thanh toán theo hướng dẫn rồi chờ xác nhận."});
});
app.get("/api/order/status",(req,res)=>{
 const row=readTicket(req);
 if(!row) return res.status(404).json({error:"Không tìm thấy đơn trên thiết bị này."});
 res.json({status:row.status,amount:row.amount,used:!!row.used_at});
});
app.post("/api/order/paid",(req,res)=>{
 const row=readTicket(req);
 if(!row) return res.status(404).json({error:"Không tìm thấy đơn."});
 if(row.status!=="pending_payment") return res.status(400).json({error:"Đơn không ở trạng thái chờ thanh toán."});
 db.prepare("UPDATE orders SET status='payment_reported' WHERE id=? AND status='pending_payment'").run(row.id);
 res.json({ok:true,message:"Đã báo thanh toán. Chờ quản trị viên kiểm tra."});
});
app.post("/api/redeem",(req,res)=>{
 const row=readTicket(req);
 if(!row) return res.status(404).json({error:"Không tìm thấy đơn."});
 if(row.status!=="approved") return res.status(403).json({error:"Đơn chưa được duyệt."});
 if(row.used_at) return res.status(410).json({error:"Đơn này đã lấy link một lần."});
 const r=db.prepare("UPDATE orders SET used_at=CURRENT_TIMESTAMP WHERE id=? AND status='approved' AND used_at IS NULL").run(row.id);
 if(r.changes!==1) return res.status(410).json({error:"Lượt lấy link đã được sử dụng."});
 res.json({url:DOCUMENT_URL});
});
app.post("/api/admin/login",adminLimiter,(req,res)=>{
 if(String(req.body.password||"")!==ADMIN_PASSWORD) return res.status(401).json({error:"Mật khẩu không đúng."});
 req.session.regenerate(err=>{if(err)return res.status(500).json({error:"Không thể đăng nhập."});req.session.isAdmin=true;res.json({ok:true});});
});
app.post("/api/admin/logout",admin,(req,res)=>req.session.destroy(()=>res.clearCookie("thegiang_admin").json({ok:true})));
app.get("/api/admin/me",(req,res)=>res.json({loggedIn:!!req.session?.isAdmin}));
app.get("/api/admin/orders",admin,(req,res)=>res.json(db.prepare("SELECT id,name,coupon,amount,status,created_at,paid_at,decided_at,used_at FROM orders ORDER BY created_at DESC LIMIT 300").all()));
app.post("/api/admin/orders/:id/decision",admin,(req,res)=>{
 const d=req.body.decision;
 if(!["approved","rejected"].includes(d)) return res.status(400).json({error:"Trạng thái không hợp lệ."});
 const row=db.prepare("SELECT * FROM orders WHERE id=?").get(req.params.id);
 if(!row) return res.status(404).json({error:"Không tìm thấy đơn."});
 if(d==="approved" && row.amount>0 && !["payment_reported","paid"].includes(row.status))
  return res.status(400).json({error:"Chưa có báo thanh toán. Chỉ duyệt sau khi kiểm tra tiền vào tài khoản."});
 const status=d==="approved"?"approved":"rejected";
 db.prepare("UPDATE orders SET status=?,paid_at=CASE WHEN ?='approved' AND amount=0 THEN CURRENT_TIMESTAMP ELSE paid_at END,decided_at=CURRENT_TIMESTAMP WHERE id=?")
   .run(status,status,req.params.id);
 res.json({ok:true});
});
app.get("/api/admin/coupons",admin,(req,res)=>res.json(db.prepare("SELECT code,percent,enabled,created_at FROM coupons ORDER BY created_at").all()));
app.post("/api/admin/coupons",admin,(req,res)=>{
 const code=String(req.body.code||"").trim().toUpperCase().replace(/[^A-Z0-9_-]/g,"");
 const percent=Number(req.body.percent);
 if(code.length<3||code.length>24||![50,100].includes(percent)) return res.status(400).json({error:"Mã 3-24 ký tự, mức giảm chỉ 50% hoặc 100%."});
 try{db.prepare("INSERT INTO coupons(code,percent,enabled) VALUES(?,?,1)").run(code,percent);}
 catch{return res.status(409).json({error:"Mã này đã tồn tại."});}
 res.json({ok:true});
});
app.post("/api/admin/coupons/:code/toggle",admin,(req,res)=>{
 const c=db.prepare("SELECT enabled FROM coupons WHERE code=?").get(req.params.code);
 if(!c)return res.status(404).json({error:"Không tìm thấy mã."});
 db.prepare("UPDATE coupons SET enabled=? WHERE code=?").run(c.enabled?0:1,req.params.code);
 res.json({ok:true});
});
app.listen(PORT,()=>console.log(`thegiang listening on ${PORT}`));
