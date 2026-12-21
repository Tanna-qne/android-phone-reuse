const page = `<!doctype html><meta charset=utf-8><meta name=viewport content="width=device-width, initial-scale=1"><title>又见 · 旧手机</title>
<style>body{margin:12vh auto;padding:20px;max-width:400px;font:17px system-ui;background:#f7faf7;color:#174932}input,button{font:inherit;padding:13px;border-radius:12px;border:1px solid #ccdace}input{width:100%;box-sizing:border-box}button{margin:16px 4px 0 0;background:#196646;color:white}p{line-height:1.6}</style>
<h2>又见 · 旧手机</h2><input type=password autocomplete=off placeholder="主控口令 OWNER" id=key>
<div><button data-kind=ping>在吗</button><button data-kind=storage>剩余空间</button><button data-kind=battery>电量</button></div>
<p id=out role=status>选一个任务，等待小米接收。</p><button id=read hidden>查看回执</button>
<script>
const read=document.querySelector('#read'),out=document.querySelector('#out')
let id
async function post(path,data){
 const r=await fetch(path,{method:'POST',redirect:'error',headers:{Authorization:'Bearer '+document.querySelector('#key').value.trim(),'Content-Type':'application/json'},body:JSON.stringify(data)})
 if(!r.ok)throw Error(({401:'口令不对',404:'记录不存在或已过期',503:'请检查数据库和口令'})[r.status]||'请求失败')
 return r.json()
}
document.querySelectorAll('[data-kind]').forEach(b=>b.onclick=async()=>{
 try{id=(await post('/add',{kind:b.dataset.kind})).id;read.hidden=false;out.textContent='任务已排队，十分钟内有效。等手机运行后点查看回执。'}catch(e){out.textContent=e.message}
})
read.onclick=async()=>{
 try{const r=await post('/status',{id});out.textContent=r.reply?'小米已回应':r.percent!=null?'电量 '+r.percent+'%':r.free_mib!=null?'可用 '+r.free_mib+' MiB':r.error?'电量接口不可用，请检查 Termux:API':r.state==='expired'?'任务已过期':'等待手机回传'}catch(e){out.textContent=e.message}
}
</script>`
const kinds=['ping','storage','battery']
const auth = async (a,b)=>{
 const digest=x=>crypto.subtle.digest('SHA-256',new TextEncoder().encode(x))
 return crypto.subtle.timingSafeEqual(await digest(a),await digest(b))
}
function valid(k,x){
 if(!x||Object.keys(x).length!==1)return false
 if(k==='ping')return x.reply==='pong'
 if(k==='storage')return Number.isSafeInteger(x.free_mib)&&x.free_mib>=0
 return k==='battery'&&((Number.isInteger(x.percent)&&x.percent>=0&&x.percent<=100)||['install_termux_api','battery_unavailable'].includes(x.error))
}
export default {async fetch(req,env){
 const path=new URL(req.url).pathname
 const headers={'Cache-Control':'no-store','Referrer-Policy':'no-referrer','Content-Security-Policy':"default-src 'none'; connect-src 'self'; script-src 'unsafe-inline'; style-src 'unsafe-inline'; frame-ancestors 'none'; base-uri 'none'"}
 const send=(v={},status=200)=>Response.json(v,{status,headers})
 if(req.method==='GET'&&path==='/')return new Response(page,{headers:{...headers,'Content-Type':'text/html;charset=utf-8'}})
 if(req.method!=='POST'||!['/add','/status','/take','/done'].includes(path))return send({},404)
 const {DB,OWNER,DEVICE}=env
 if(!DB||OWNER===DEVICE||![OWNER,DEVICE].every(v=>typeof v==='string'&&/^[a-f0-9]{64}$/.test(v)))return send({},503)
 if(!await auth(req.headers.get('Authorization')||'','Bearer '+(['/take','/done'].includes(path)?DEVICE:OWNER)))return send({},401)
 const body=await req.json().catch(()=>null)
 if(!body||typeof body!=='object')return send({},400)
 const now=Date.now(),cut=now-600000
 const query=(sql,...v)=>DB.prepare(sql).bind(...v)
 if(path==='/add'){
  if(!kinds.includes(body.kind))return send({},400)
  const id=crypto.randomUUID()
  await query('DELETE FROM tasks WHERE created<?',now-86400000).run()
  await query('INSERT INTO tasks(id,kind,created) VALUES(?,?,?)',id,body.kind,now).run()
  return send({id})
 }
 if(path==='/take'){
  const job=await query('UPDATE tasks SET lease=?,until_ms=? WHERE id=(SELECT id FROM tasks WHERE result IS NULL AND created>? AND (until_ms IS NULL OR until_ms<=?) ORDER BY created LIMIT 1) RETURNING id,kind,lease',crypto.randomUUID(),now+60000,cut,now).first()
  return send(job||{})
 }
 if(typeof body.id!=='string')return send({},400)
 const row=await query('SELECT kind,result,created FROM tasks WHERE id=?',body.id).first()
 if(!row||row.created<now-86400000)return send({},404)
 if(path==='/status')return send(row.result?JSON.parse(row.result):{state:row.created<=cut?'expired':'pending'})
 if(typeof body.lease!=='string'||!valid(row.kind,body.result))return send({},400)
 const r=await query('UPDATE tasks SET result=? WHERE id=? AND lease=? AND until_ms>? AND created>? AND result IS NULL',JSON.stringify(body.result),body.id,body.lease,now,cut).run()
 return send({},r.meta.changes?200:409)
}}
