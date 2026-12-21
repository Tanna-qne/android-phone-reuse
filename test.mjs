import worker from './worker.mjs'
import {DatabaseSync} from 'node:sqlite'
import {readFileSync} from 'node:fs'
import {timingSafeEqual} from 'node:crypto'
import assert from 'node:assert/strict'
import {execFileSync} from 'node:child_process'
crypto.subtle.timingSafeEqual=timingSafeEqual
const db=new DatabaseSync(':memory:')
db.exec(readFileSync('schema.sql','utf8'))
const OWNER='a'.repeat(64), DEVICE='b'.repeat(64)
const env={OWNER,DEVICE,DB:{prepare(sql){
 const s=db.prepare(sql)
 return {bind(...args){return {first:()=>s.get(...args),run:()=>({meta:s.run(...args)})}}}
}}}
const send=async(path,key,data={},status=200)=>{
 const req=new Request('https://example.org/'+path,{method:'POST',body:JSON.stringify(data),headers:{Authorization:'Bearer '+key}})
 const r=await worker.fetch(req,env)
 assert.equal(r.status,status)
 return r.json()
}
await send('add',DEVICE,{kind:'ping'},401)
await send('take',OWNER,{},401)
await send('add',OWNER,{kind:'shell'},400)
for(const kind of ['ping','storage','battery']){
 const {id}=await send('add',OWNER,{kind})
 const first=await send('take',DEVICE)
 assert.equal(first.id,id)
 assert.deepEqual(await send('take',DEVICE),{})
 db.exec('UPDATE tasks SET until_ms=0')
 const retry=await send('take',DEVICE)
 const result=JSON.parse(execFileSync('python',['-c','import phone,json,sys;print(json.dumps(phone.run(sys.argv[1])))',kind]))
 await send('done',DEVICE,{...first,result},409)
 await send('done',DEVICE,{...retry,result:{text:'private'}},400)
 await send('done',DEVICE,{...retry,result})
 await send('done',DEVICE,{...retry,result},409)
 assert.deepEqual(await send('status',OWNER,{id}),result)
}
const old=await send('add',OWNER,{kind:'ping'})
db.exec('UPDATE tasks SET created=created-601000')
assert.deepEqual(await send('take',DEVICE),{})
assert.equal((await send('status',OWNER,old)).state,'expired')
console.log('PASS')

let count=0
env.AI={run:async(model,{messages})=>{
 count++
 assert.equal(model,'@cf/google/gemma-4-26b-a4b-it')
 assert.equal(messages.length,4)
 return {choices:[{message:{content:'聊聊看'}}]}
}}
const payload={text:'你好',turns:[['hi','hello']]}
await send('chat',DEVICE,payload,401)
await send('chat',OWNER,{...payload,text:'x'.repeat(1201)},400)
assert.equal(count,0)
assert.equal((await send('chat',OWNER,payload)).answer,'聊聊看')
assert.equal(count,1)
env.AI.run=async()=>{throw Error('private')}
await send('chat',OWNER,payload,502)
delete env.AI
await send('chat',OWNER,payload,503)
console.log('Chat PASS')

env.AI={run:async(_,opts)=>{
 assert.equal(opts.chat_template_kwargs.enable_thinking,false)
 return {result:{choices:[{message:{content:[{type:'text',text:'ok'}]}}]}}
}}
assert.equal((await send('chat',OWNER,payload)).answer,'ok')
for(const [data,code] of [
 [{errors:[{code:3036}]},'3036'],
 [{choices:[{message:{content:null},finish_reason:'length'}]},'AI_LENGTH'],
 [{choices:[{message:{content:''}}]},'AI_EMPTY'],[{},'AI_FORMAT']
]){
 env.AI.run=async()=>data
 assert.ok((await send('chat',OWNER,payload,502)).hint.endsWith(code))
}
env.AI.run=async()=>{throw Error('3040: '+OWNER)}
const msg=(await send('chat',OWNER,payload,502)).hint
assert.ok(msg.endsWith('3040')&&!msg.includes(OWNER))
console.log('Diagnostics PASS')
