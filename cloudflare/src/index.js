const ORIGIN = 'https://sinya0205.github.io';
const APP_ORIGIN = 'https://sinya0205.github.io/lesson-studio/';
const encoder = new TextEncoder();
const json = (data,status=200,headers={}) => new Response(JSON.stringify(data),{status,headers:{'content-type':'application/json; charset=utf-8','cache-control':'no-store',...headers}});
const hex = a => [...new Uint8Array(a)].map(b=>b.toString(16).padStart(2,'0')).join('');
const hash = async s => hex(await crypto.subtle.digest('SHA-256',encoder.encode(s)));
const equal = async (a,b) => {const [x,y]=await Promise.all([hash(a),hash(b)]);let d=0;for(let i=0;i<x.length;i++)d|=x.charCodeAt(i)^y.charCodeAt(i);return d===0};
function cors(request){const origin=request.headers.get('origin');return origin===ORIGIN?{'access-control-allow-origin':ORIGIN,'access-control-allow-methods':'GET,POST,PUT,PATCH,DELETE,OPTIONS','access-control-allow-headers':'authorization,content-type','vary':'Origin'}:{}}
function ipKey(request){return request.headers.get('cf-connecting-ip')||'unknown'}
async function authenticated(request,env){
 const auth=request.headers.get('authorization')||'';
 if(!auth.startsWith('Bearer '))return null;
 const digest=await hash(auth.slice(7));
 return await env.DB.prepare('SELECT id FROM sessions WHERE token_hash=? AND expires_at>?').bind(digest,Date.now()).first();
}
export default {async fetch(request,env){
 const url=new URL(request.url),headers=cors(request);
 if(request.method==='OPTIONS')return new Response(null,{status:204,headers});
 if(request.headers.get('origin')!==ORIGIN)return json({error:'Forbidden origin'},403,headers);
 if(!env.DB||!env.LOGIN_USER||!env.LOGIN_PASSWORD)return json({error:'Server not configured'},503,headers);
 try{
 if(url.pathname==='/api/login'&&request.method==='POST'){
  const ip=await hash(ipKey(request)),now=Date.now();
  const attempts=await env.DB.prepare('SELECT count,until_ms FROM login_attempts WHERE ip_hash=?').bind(ip).first();
  if(attempts&&attempts.count>=8&&attempts.until_ms>now)return json({error:'Too many attempts. Try again later.'},429,headers);
  const body=await request.json();
  const ok=await equal(String(body.username||''),env.LOGIN_USER)&&await equal(String(body.password||''),env.LOGIN_PASSWORD);
  if(!ok){
   const count=(attempts?.until_ms>now?attempts.count:0)+1;
   await env.DB.prepare('INSERT INTO login_attempts(ip_hash,count,until_ms) VALUES(?,?,?) ON CONFLICT(ip_hash) DO UPDATE SET count=excluded.count,until_ms=excluded.until_ms').bind(ip,count,now+15*60*1000).run();
   return json({error:'Invalid credentials'},401,headers);
  }
  await env.DB.prepare('DELETE FROM login_attempts WHERE ip_hash=?').bind(ip).run();
  const token=hex(crypto.getRandomValues(new Uint8Array(32))),digest=await hash(token);
  await env.DB.prepare('INSERT INTO sessions(token_hash,expires_at) VALUES(?,?)').bind(digest,now+12*60*60*1000).run();
  return json({token,expires_at:now+12*60*60*1000},200,headers);
 }
 const session=await authenticated(request,env);
 if(!session)return json({error:'Login required'},401,headers);
 const pdfMatch=url.pathname.match(/^\/api\/pdf\/([a-zA-Z0-9_-]{1,100})(?:\/(list|[a-zA-Z0-9_-]{1,100}))?$/);
 if(pdfMatch){
 const id=pdfMatch[1],doc=pdfMatch[2];
 await env.DB.batch([env.DB.prepare('CREATE TABLE IF NOT EXISTS availability_pdf (student_id TEXT NOT NULL, part INTEGER NOT NULL, bytes BLOB NOT NULL, PRIMARY KEY(student_id,part))'),env.DB.prepare('CREATE TABLE IF NOT EXISTS availability_docs (student_id TEXT NOT NULL, doc_id TEXT NOT NULL, name TEXT NOT NULL, created INTEGER NOT NULL, PRIMARY KEY(student_id,doc_id))'),env.DB.prepare('CREATE TABLE IF NOT EXISTS availability_doc_parts (student_id TEXT NOT NULL, doc_id TEXT NOT NULL, part INTEGER NOT NULL, bytes BLOB NOT NULL, PRIMARY KEY(student_id,doc_id,part))')]);
 if(request.method==='GET'&&doc==='list'){
 const rows=await env.DB.prepare('SELECT doc_id AS id,name,created FROM availability_docs WHERE student_id=? ORDER BY created DESC,doc_id DESC').bind(id).all();
 const old=await env.DB.prepare('SELECT 1 AS found FROM availability_pdf WHERE student_id=? LIMIT 1').bind(id).first();
 return json({files:[...rows.results,...(old?[{id:'legacy',name:'以前の登録PDF',created:0}]:[])]},200,headers);
 }
 if(request.method==='GET'){
 let selected=doc;if(!selected){const latest=await env.DB.prepare('SELECT doc_id FROM availability_docs WHERE student_id=? ORDER BY created DESC,doc_id DESC LIMIT 1').bind(id).first();selected=latest?.doc_id||'legacy'}
 const rows=selected==='legacy'?await env.DB.prepare('SELECT bytes FROM availability_pdf WHERE student_id=? ORDER BY part').bind(id).all():await env.DB.prepare('SELECT bytes FROM availability_doc_parts WHERE student_id=? AND doc_id=? ORDER BY part').bind(id,selected).all();
 if(!rows.results.length)return json({error:'PDF not found'},404,headers);
 return new Response(new Blob(rows.results.map(r=>new Uint8Array(r.bytes))),{headers:{...headers,'content-type':'application/pdf','cache-control':'no-store','x-content-type-options':'nosniff'}});
 }
 if(request.method==='POST'&&id==='__stock__'&&doc&&doc!=='list'){
 const body=await request.json(),target=String(body.studentId||'');
 const row=await env.DB.prepare('SELECT payload FROM app_data WHERE id=1').first();
 if(target==='__stock__'||!row||!JSON.parse(row.payload).people?.some(p=>String(p.id)===target))return json({error:'Student not found'},404,headers);
 const existing=await env.DB.prepare('SELECT name FROM availability_docs WHERE student_id=? AND doc_id=?').bind(id,doc).first();
 if(!existing)return json({error:'Stock not found'},404,headers);
 await env.DB.batch([env.DB.prepare('UPDATE availability_docs SET student_id=? WHERE student_id=? AND doc_id=?').bind(target,id,doc),env.DB.prepare('UPDATE availability_doc_parts SET student_id=? WHERE student_id=? AND doc_id=?').bind(target,id,doc)]);
 return json({ok:true},200,headers);
 }
 if(request.method==='PUT'&&!doc){
 const row=await env.DB.prepare('SELECT payload FROM app_data WHERE id=1').first();
 if(id!=='__stock__'&&(!row||!JSON.parse(row.payload).people?.some(p=>String(p.id)===id)))return json({error:'Student not found'},404,headers);
 const limit=5*1024*1024;if(Number(request.headers.get('content-length'))>limit)return json({error:'PDF too large'},413,headers);
 const reader=request.body?.getReader();if(!reader)return json({error:'Missing PDF'},400,headers);
 const chunks=[];let size=0;while(true){const {done,value}=await reader.read();if(done)break;size+=value.length;if(size>limit){await reader.cancel();return json({error:'PDF too large'},413,headers)}chunks.push(value)}
 const bytes=new Uint8Array(size);let offset=0;for(const chunk of chunks){bytes.set(chunk,offset);offset+=chunk.length}
 if(new TextDecoder().decode(bytes.slice(0,5))!=='%PDF-')return json({error:'Invalid PDF'},400,headers);
 const key=crypto.randomUUID(),name=(url.searchParams.get('name')||'予定表.pdf').slice(0,200);
 const statements=[env.DB.prepare('INSERT INTO availability_docs(student_id,doc_id,name,created) VALUES(?,?,?,?)').bind(id,key,name,Date.now())];
 for(let i=0;i<bytes.length;i+=512*1024)statements.push(env.DB.prepare('INSERT INTO availability_doc_parts(student_id,doc_id,part,bytes) VALUES(?,?,?,?)').bind(id,key,i/(512*1024),bytes.slice(i,i+512*1024).buffer));
 await env.DB.batch(statements);return json({ok:true,id:key},200,headers);
 }
 if(request.method==='PATCH'&&doc&&doc!=='list'){
  const body=await request.json(),name=String(body.name||'').trim();
  if(!name||name.length>200||/[\\x00-\\x1f]/.test(name))return json({error:'Invalid filename'},400,headers);
  if(doc==='legacy')return json({error:'Legacy PDF cannot be renamed'},400,headers);
  const result=await env.DB.prepare('UPDATE availability_docs SET name=? WHERE student_id=? AND doc_id=?').bind(name,id,doc).run();
  return result.meta.changes?json({ok:true,name},200,headers):json({error:'PDF not found'},404,headers);
 }
 if(request.method==='DELETE'&&doc&&doc!=='list'){
 if(doc==='legacy')await env.DB.prepare('DELETE FROM availability_pdf WHERE student_id=?').bind(id).run();
 else await env.DB.batch([env.DB.prepare('DELETE FROM availability_doc_parts WHERE student_id=? AND doc_id=?').bind(id,doc),env.DB.prepare('DELETE FROM availability_docs WHERE student_id=? AND doc_id=?').bind(id,doc)]);
 return json({ok:true},200,headers);
 }
 return json({error:'Invalid PDF operation'},400,headers);
 }
 if(url.pathname==='/api/logout'&&request.method==='POST'){
  await env.DB.prepare('DELETE FROM sessions WHERE id=?').bind(session.id).run();
  return json({ok:true},200,headers);
 }
 if(url.pathname==='/api/data'&&request.method==='GET'){
  const row=await env.DB.prepare('SELECT payload,revision FROM app_data WHERE id=1').first();
  return json({data:row?JSON.parse(row.payload):null,revision:row?.revision||0},200,headers);
 }
 if(url.pathname==='/api/data'&&request.method==='PUT'){
  const body=await request.json(),payload=JSON.stringify(body.data);
  if(!body.data||typeof body.data!=='object'||Array.isArray(body.data)||payload.length>1024*1024)return json({error:'Invalid data or too large'},400,headers);
  if(!Number.isSafeInteger(body.revision)||body.revision<0)return json({error:'Invalid revision'},400,headers);
  const result=await env.DB.prepare('UPDATE app_data SET payload=?,revision=revision+1,updated_at=? WHERE id=1 AND revision=?').bind(payload,Date.now(),body.revision).run();
  if(result.meta.changes===0){
   if(body.revision===0){
    const insert=await env.DB.prepare('INSERT OR IGNORE INTO app_data(id,payload,revision,updated_at) VALUES(1,?,1,?)').bind(payload,Date.now()).run();
    if(insert.meta.changes)return json({ok:true,revision:1},200,headers);
   }
   return json({error:'Data changed on another device. Reload before saving.'},409,headers);
  }
  return json({ok:true,revision:body.revision+1},200,headers);
 }
 return json({error:'Not found'},404,headers);
 }catch(e){console.error('API failure',e);return json({error:'Server error'},500,headers)}
}};