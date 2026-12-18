const HEADERS = { "content-type": "application/json; charset=utf-8", "cache-control": "no-store" };
const SESSION_HOURS = 8;
const encoder = new TextEncoder();
const json = (data, status=200, extra={}) => new Response(JSON.stringify(data), {status,headers:{...HEADERS,...extra}});
const clean = (v,n=500) => typeof v === "string" ? v.trim().slice(0,n) : "";
const uuid = () => crypto.randomUUID();
function withSecurity(response) {
  const h=new Headers(response.headers);
  h.set("x-content-type-options","nosniff"); h.set("referrer-policy","strict-origin-when-cross-origin");
  h.set("x-frame-options","DENY"); h.set("permissions-policy","camera=(), microphone=(), geolocation=()");
  h.set("content-security-policy","default-src 'none'; frame-ancestors 'none'; base-uri 'none'");
  return new Response(response.body,{status:response.status,headers:h});
}
function cookieValue(request,name) {
  const raw=request.headers.get("cookie")||"";
  for(const part of raw.split(";")) { const [k,...v]=part.trim().split("="); if(k===name) return v.join("="); }
  return "";
}
function cookieHeader(value,maxAge) { return `__Host-peers_admin=${value}; Path=/; HttpOnly; Secure; SameSite=Strict; Max-Age=${maxAge}`; }
async function sha256(value) {
  const digest=await crypto.subtle.digest("SHA-256",encoder.encode(value));
  return [...new Uint8Array(digest)].map(x=>x.toString(16).padStart(2,"0")).join("");
}
async function verifyPassword(password,stored) {
  const [scheme,iterations,salt,expected]=String(stored||"").split("$");
  if(scheme!=="pbkdf2"||!/^\d+$/.test(iterations)||!salt||!expected) return false;
  const key=await crypto.subtle.importKey("raw",encoder.encode(password),"PBKDF2",false,["deriveBits"]);
  const bits=await crypto.subtle.deriveBits({name:"PBKDF2",hash:"SHA-256",salt:Uint8Array.from(atob(salt),c=>c.charCodeAt(0)),iterations:Math.min(600000,Math.max(100000,Number(iterations)))},key,256);
  const actual=btoa(String.fromCharCode(...new Uint8Array(bits)));
  return actual===expected;
}
async function readBody(request) { try { return await request.json(); } catch { return null; } }
function sameOrigin(request) {
  const origin=request.headers.get("origin");
  return !origin || origin===new URL(request.url).origin;
}
async function adminSession(request,env) {
  const token=cookieValue(request,"__Host-peers_admin");
  if(!token) return null;
  const hash=await sha256(token);
  const row=await env.DB.prepare("SELECT id,email,expires_at FROM admin_sessions WHERE token_hash=? AND expires_at>datetime('now')").bind(hash).first();
  return row||null;
}
async function audit(env,adminId,action,entity,entityId) {
  await env.DB.prepare("INSERT INTO admin_audit_logs(id,admin_id,action,entity,entity_id) VALUES(?,?,?,?,?)").bind(uuid(),adminId,action,entity,entityId||"").run();
}
const tables={
  campuses:{table:"campuses",fields:["id","name","location","phone","email","description","image_url","is_active","sort_order"],required:["name","location"]},
  gallery:{table:"gallery_items",fields:["id","title","category","image_url","alt_text","consent_confirmed","is_published","sort_order"],required:["title","image_url"]},
  news:{table:"news_events",fields:["id","title","summary","body","item_type","image_url","event_date","is_published"],required:["title","summary"]},
  faqs:{table:"chatbot_faqs",fields:["id","question","answer","category","is_published","sort_order"],required:["question","answer"]}
};
function normalizeItem(type,body) {
  const spec=tables[type]; if(!spec||!body||typeof body!=="object") return null;
  const item={}; for(const f of spec.fields) if(f==="id") item.id=clean(body.id,80)||uuid(); else if(body[f]!==undefined) item[f]=["is_active","is_published","consent_confirmed"].includes(f)?(body[f]?1:0):f==="sort_order"?Math.max(0,Math.min(10000,Number(body[f])||0)):clean(body[f],f==="body"?8000: f==="image_url"?1000:1500);
  for(const f of spec.required) if(!item[f]) return null;
  if(type==="gallery"&&item.consent_confirmed!==1) return null;
  return item;
}
async function adminApi(request,env,url,session) {
  const path=url.pathname.replace(/^\/api\/admin\/?/,"").split("/").filter(Boolean);
  const method=request.method;
  if(path[0]==="session"&&method==="GET") return json({authenticated:true,email:session.email});
  if(path[0]==="logout"&&method==="POST") {
    await env.DB.prepare("DELETE FROM admin_sessions WHERE id=?").bind(session.id).run();
    return json({ok:true},200,{"set-cookie":cookieHeader("",0)});
  }
  if(path[0]==="analytics"&&method==="GET") {
    const [totals,days,pages,enquiries]=await Promise.all([
      env.DB.prepare("SELECT COUNT(DISTINCT visit_key) visitors,COUNT(*) page_views FROM visitor_events WHERE created_at>=datetime('now','-30 days')").first(),
      env.DB.prepare("SELECT date(created_at) day,COUNT(DISTINCT visit_key) visitors,COUNT(*) views FROM visitor_events WHERE created_at>=datetime('now','-7 days') GROUP BY date(created_at) ORDER BY day").all(),
      env.DB.prepare("SELECT page_path,COUNT(*) views FROM visitor_events WHERE created_at>=datetime('now','-30 days') GROUP BY page_path ORDER BY views DESC LIMIT 8").all(),
      env.DB.prepare("SELECT COUNT(*) total FROM admissions_enquiries WHERE created_at>=datetime('now','-30 days')").first()
    ]);
    return json({totals,days:days.results||[],topPages:pages.results||[],enquiries:enquiries?.total||0});
  }
  if(path[0]==="enquiries"&&method==="GET") {
    const rows=await env.DB.prepare("SELECT id,parent_name,phone,email,campus,learner_name,learner_class,message,status,created_at FROM admissions_enquiries ORDER BY created_at DESC LIMIT 200").all();
    return json({items:rows.results||[]});
  }
  if(path[0]==="enquiries"&&path[1]&&method==="PATCH") {
    const body=await readBody(request), status=clean(body?.status,20);
    if(!["new","contacted","in_progress","closed"].includes(status)) return json({error:"Invalid enquiry status"},400);
    await env.DB.prepare("UPDATE admissions_enquiries SET status=? WHERE id=?").bind(status,path[1]).run();
    await audit(env,session.id,"update","enquiry",path[1]); return json({ok:true});
  }
  if(path[0]==="content"&&method==="GET") {
    const rows=await env.DB.prepare("SELECT content_key,content_json,updated_at FROM site_content").all();
    return json({items:Object.fromEntries((rows.results||[]).map(r=>[r.content_key,JSON.parse(r.content_json)]))});
  }
  if(path[0]==="content"&&method==="PUT") {
    const body=await readBody(request);
    if(!body||typeof body!=="object"||Array.isArray(body)||Object.keys(body).length>40) return json({error:"Invalid content payload"},400);
    for(const [key,value] of Object.entries(body)) {
      if(!/^[a-zA-Z0-9_-]{1,60}$/.test(key)) return json({error:"Invalid content key"},400);
      const encoded=JSON.stringify(value); if(encoded.length>12000) return json({error:"Content value too large"},413);
      await env.DB.prepare("INSERT INTO site_content(content_key,content_json,updated_at,updated_by) VALUES(?,?,datetime('now'),?) ON CONFLICT(content_key) DO UPDATE SET content_json=excluded.content_json,updated_at=datetime('now'),updated_by=excluded.updated_by").bind(key,encoded,session.email).run();
    }
    await audit(env,session.id,"update","site_content","bulk"); return json({ok:true});
  }
  if(path[0]&&tables[path[0]]) {
    const type=path[0],spec=tables[type];
    if(method==="GET"&&!path[1]) { const rows=await env.DB.prepare(`SELECT * FROM ${spec.table} ORDER BY ${type==="news"?"created_at": "sort_order"} DESC LIMIT 300`).all(); return json({items:rows.results||[]}); }
    if(method==="POST"&&!path[1]) {
      const item=normalizeItem(type,await readBody(request)); if(!item) return json({error:"Required fields missing or gallery consent not confirmed"},400);
      const keys=Object.keys(item),sql=`INSERT INTO ${spec.table}(${keys.join(",")}) VALUES(${keys.map(()=>"?").join(",")})`;
      await env.DB.prepare(sql).bind(...keys.map(k=>item[k])).run(); await audit(env,session.id,"create",type,item.id); return json({item},201);
    }
    if(method==="PUT"&&path[1]) {
      const item=normalizeItem(type,{...(await readBody(request)),id:path[1]}); if(!item) return json({error:"Required fields missing or gallery consent not confirmed"},400);
      const keys=Object.keys(item).filter(k=>k!=="id");
      if(!keys.length) return json({error:"No fields supplied"},400);
      await env.DB.prepare(`UPDATE ${spec.table} SET ${keys.map(k=>k+"=?").join(",")}${type==="news"?",updated_at=datetime('now')":""} WHERE id=?`).bind(...keys.map(k=>item[k]),path[1]).run();
      await audit(env,session.id,"update",type,path[1]); return json({ok:true});
    }
    if(method==="DELETE"&&path[1]) { await env.DB.prepare(`DELETE FROM ${spec.table} WHERE id=?`).bind(path[1]).run(); await audit(env,session.id,"delete",type,path[1]); return json({ok:true}); }
  }
  return json({error:"Not found"},404);
}
export default {
 async fetch(request,env) {
  const url=new URL(request.url),path=url.pathname;
  try {
   if(path==="/api/health"&&request.method==="GET") { const r=await env.DB.prepare("SELECT 1 ok").first(); return withSecurity(json({ok:r?.ok===1,service:"peers-school-api",version:"0.2.0"})); }
   if(path==="/api/admin/login"&&request.method==="POST") {
    if(!sameOrigin(request)) return withSecurity(json({error:"Origin rejected"},403));
    const body=await readBody(request),email=clean(body?.email,160).toLowerCase(),password=typeof body?.password==="string"?body.password:"";
    if(!email||password.length<1||!env.ADMIN_EMAIL||!env.ADMIN_PASSWORD_HASH) return withSecurity(json({error:"Administrator sign-in is not configured."},503));
    const attempts=await env.DB.prepare("SELECT COUNT(*) n FROM admin_login_attempts WHERE email=? AND attempted_at>datetime('now','-15 minutes') AND success=0").bind(email).first();
    if((attempts?.n||0)>=8) return withSecurity(json({error:"Too many attempts. Try again in 15 minutes."},429));
    const ok=email===String(env.ADMIN_EMAIL).toLowerCase()&&await verifyPassword(password,env.ADMIN_PASSWORD_HASH);
    await env.DB.prepare("INSERT INTO admin_login_attempts(id,email,success) VALUES(?,?,?)").bind(uuid(),email,ok?1:0).run();
    if(!ok) return withSecurity(json({error:"Email or password is incorrect."},401));
    const token=uuid()+uuid(),hash=await sha256(token),id=uuid();
    await env.DB.prepare("INSERT INTO admin_sessions(id,token_hash,email,expires_at) VALUES(?,?,?,datetime('now','+8 hours'))").bind(id,hash,email).run();
    await env.DB.prepare("DELETE FROM admin_login_attempts WHERE attempted_at<datetime('now','-2 days')").run();
    await audit(env,id,"login","session",id);
    return withSecurity(json({ok:true,email},200,{"set-cookie":cookieHeader(token,SESSION_HOURS*3600)}));
   }
   if(path.startsWith("/api/admin/")) {
    if(!sameOrigin(request)) return withSecurity(json({error:"Origin rejected"},403));
    const session=await adminSession(request,env);
    if(!session) return withSecurity(json({error:"Authentication required"},401,{"set-cookie":cookieHeader("",0)}));
    if(!["GET","HEAD"].includes(request.method)&&request.headers.get("sec-fetch-site")==="cross-site") return withSecurity(json({error:"Cross-site request rejected"},403));
    return withSecurity(await adminApi(request,env,url,session));
   }
   if(path==="/api/public/content"&&request.method==="GET") {
    const [content,campuses,gallery,news,faqs]=await Promise.all([
     env.DB.prepare("SELECT content_key,content_json FROM site_content").all(),
     env.DB.prepare("SELECT id,name,location,phone,email,description,image_url FROM campuses WHERE is_active=1 ORDER BY sort_order,name").all(),
     env.DB.prepare("SELECT id,title,category,image_url,alt_text FROM gallery_items WHERE is_published=1 ORDER BY sort_order,created_at DESC LIMIT 80").all(),
     env.DB.prepare("SELECT id,title,summary,item_type,image_url,event_date,created_at FROM news_events WHERE is_published=1 ORDER BY COALESCE(event_date,created_at) DESC LIMIT 30").all(),
     env.DB.prepare("SELECT id,question,answer,category FROM chatbot_faqs WHERE is_published=1 ORDER BY sort_order LIMIT 100").all()
    ]);
    const settings=Object.fromEntries((content.results||[]).map(r=>[r.content_key,JSON.parse(r.content_json)]));
    return withSecurity(json({settings,campuses:campuses.results||[],gallery:gallery.results||[],news:news.results||[],faqs:faqs.results||[]}));
   }
   if(path==="/api/analytics/visit"&&request.method==="POST") {
    const b=await readBody(request),key=clean(b?.visitKey,80),page=clean(b?.page,180)||"/";
    if(!/^[a-zA-Z0-9_-]{12,80}$/.test(key)||!page.startsWith("/")||page.startsWith("//")) return withSecurity(json({error:"Invalid visit event"},400));
    let ref=""; try{ref=request.headers.get("referer")?new URL(request.headers.get("referer")).hostname.slice(0,120):"";}catch{}
    await env.DB.prepare("INSERT INTO visitor_events(visit_key,page_path,referrer_host,country_code) VALUES(?,?,?,?)").bind(key,page,ref,clean(request.headers.get("cf-ipcountry"),2)).run();
    return withSecurity(json({recorded:true},201));
   }
   if(path==="/api/enquiries"&&request.method==="POST") {
    const b=await readBody(request),parent=clean(b?.parentName,120),phone=clean(b?.phone,40),email=clean(b?.email,160);
    if(parent.length<2||phone.length<7||(email&&!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email))) return withSecurity(json({error:"Enter a valid name, phone and email."},400));
    const id=uuid();
    await env.DB.prepare("INSERT INTO admissions_enquiries(id,parent_name,phone,email,campus,learner_name,learner_class,message) VALUES(?,?,?,?,?,?,?,?)").bind(id,parent,phone,email,clean(b?.campus,80),clean(b?.learnerName,120),clean(b?.learnerClass,80),clean(b?.message,1500)).run();
    return withSecurity(json({received:true,reference:id},201));
   }
   if(env.ASSETS) return env.ASSETS.fetch(request);\n   return withSecurity(json({error:"Not found"},404));
  } catch(e) { return withSecurity(json({error:"The service could not complete this request."},500)); }
 }
};
