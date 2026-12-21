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
 return {run:()=>s.run(),first:()=>s.get(),all:()=>({results:s.all()}),bind(...args){return {first:()=>s.get(...args),run:()=>({meta:s.run(...args)})}}}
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

const ask=(text,status=200)=>send('chat',OWNER,{text,turns:[]},status)
delete env.AI
await send('chat',DEVICE,{text:'查看记忆',turns:[]},401)
assert.match((await ask('查看记忆')).answer,/还没有/)
const note="I can't start."
for(const prefix of ['记住：','记住: '])assert.match((await ask(prefix+note)).answer,/#1。/)
assert.equal(db.prepare('SELECT count(*) n FROM again_notes').get().n,1)
assert.match((await ask('记住：'+'中'.repeat(161))).answer,/160/)
await ask('记住：'+DEVICE,400)
assert.match((await ask('查看记忆')).answer,/can't/)
let modelInput
env.AI={run:async(_,opts)=>{modelInput=JSON.stringify(opts.messages);return {response:'OK'}}}
await ask('接着聊')
assert.ok(modelInput.includes(note))
await ask('我想忘记 1')
assert.ok(modelInput.includes(note))
assert.equal((await ask('忘记 1')).reset,true)
await ask('接着聊')
assert.ok(!modelInput.includes(note))
for(let n=0;n<64;n++)await ask('记住：测试'+n)
assert.match((await ask('记住：满了')).answer,/已满/)
assert.equal(db.prepare('SELECT count(*) n FROM again_notes').get().n,64)
const html=await (await worker.fetch(new Request('https://example.org/chat'),env)).text()
const script=html.split('<script>')[1].split('</script>')[0]
const elements={}
const document={querySelector:k=>elements[k]??={},createElement:()=>({})}
const form=document.querySelector('form')
let lines=[]
Object.assign(document.querySelector('section'),{append:p=>lines.push(p.textContent),replaceChildren:()=>{lines=[]}})
form.scrollIntoView=()=>{}
document.querySelector('#owner').value=OWNER
const mockFetch=(url,options)=>worker.fetch(new Request('https://example.org'+url,options),env)
new Function('document','fetch',script)(document,mockFetch)
for(const value of ['查看记忆','继续','忘记 3']){
 document.querySelector('textarea').value=value
 await form.onsubmit({preventDefault(){}})
 assert.equal(document.querySelector('#note').textContent,'')
}
assert.equal(lines.length,2)
assert.match(lines[1],/已删除/)
assert.ok(!modelInput.includes('查看记忆'))
console.log('Owner memory and page interaction PASS')

const origin8='https://tanna-qne.github.io'
function linkedRequest(body,key=OWNER,origin=origin8,method='POST'){
 return worker.fetch(new Request('https://example.org/again',{method,headers:{Origin:origin,Authorization:'Bearer '+key,'Content-Type':'application/json'},body:JSON.stringify(body)}),env)
}
const preflight=await linkedRequest(undefined,OWNER,origin8,'OPTIONS')
assert.equal(preflight.status,204)
assert.equal(preflight.headers.get('Access-Control-Allow-Origin'),origin8)
assert.equal((await linkedRequest({},OWNER,'https://other.example')).status,403)
assert.equal((await linkedRequest({},DEVICE)).status,401)
assert.deepEqual(await (await linkedRequest({check:true})).json(),{ready:true,version:4})
const linkedBody={context:'{}',text:'来几张卡',turns:[]}
assert.equal((await linkedRequest({...linkedBody,context:OWNER})).status,400)
for(const result of [{tool_calls:[{name:'review',arguments:{count:2}}]},{choices:[{message:{tool_calls:[{function:{name:'review',arguments:'{"count":2}'}}]}}]}]){
 env.AI.run=async(_,opts)=>{assert.equal(opts.tools.length,4);return result}
 assert.deepEqual(await (await linkedRequest(linkedBody)).json(),{tool:'review',args:{count:2}})
}
env.AI.run=async()=>({tool_calls:[{name:'unknown',arguments:{}}]})
assert.equal((await linkedRequest(linkedBody)).status,422)
console.log('Linked chat access and suggestions PASS')

// Synthetic data only. No live model, credentials or production database.
db.exec('DELETE FROM again_notes')
let inputs=[],seen=[]
for(const n of ['通勤更喜欢轨道交通','想背词','练听力','学金融','先做小题','先看图'])await ask('记住：'+n)
env.AI.run=async(model,params)=>{
 seen.push(model)
 if(model.includes('embedding')){
  inputs.push(params.text)
  return {data:params.text.map(x=>/地铁|轨道交通/.test(x)?[1,0]:[0,1])}
 }
 modelInput=JSON.stringify(params.messages)
 return {response:'好'}
}
const query11=text=>linkedRequest({...linkedBody,text})
await query11('坐地铁怎么样')
assert.match(modelInput,/轨道交通/)
assert.doesNotMatch(modelInput,/练听力/)
assert.match(seen.at(-1),/gemma/)
await query11('帮我安排一周计划')
assert.equal(inputs[1].length,1)
assert.match(seen.at(-1),/qwen3.8/)
const oldRun=env.AI.run
env.AI.run=async(model,params)=>{
 if(model.includes('qwen'))throw Error('offline')
 return oldRun(model,params)
}
assert.equal((await (await query11('分析一下轨道交通')).json()).answer,'好')
assert.match(modelInput,/轨道交通/)
const oldId=db.prepare("SELECT id FROM again_notes WHERE note LIKE '通勤%'").get().id
await ask('忘记 '+oldId)
assert(!db.prepare('SELECT 1 FROM again_vec WHERE id=?').get(oldId))
env.AI.run=oldRun
await query11('我好累先别帮我安排计划')
assert.doesNotMatch(modelInput,/轨道交通/)
assert.match(seen.at(-1),/gemma/)
const cn=ms=>new Date(ms+28800000).toISOString().slice(0,10)
const fb={feedback:{day:cn(Date.now()),goal:0,counts:[1,3,0,1]}}
assert.equal((await linkedRequest(fb,DEVICE)).status,401)
assert.equal((await linkedRequest({feedback:{goal:1,counts:[1,'raw',2,3]}})).status,400)
for(let i=0;i<2;i++)assert.equal((await linkedRequest(fb)).status,200)
assert.equal(db.prepare('SELECT sum(retry) n FROM again_feedback').get().n,3)
const calls=seen.length
for(let i=0;i<2;i++)await worker.scheduled({scheduledTime:Date.now()+86400000},env)
assert.match(db.prepare('SELECT summary FROM again_review WHERE goal=0').get().summary,/换个例子/)
assert.equal(db.prepare('SELECT count(*) n FROM again_review').get().n,1)
assert.equal(seen.length,calls)
await worker.scheduled({scheduledTime:Date.now()+8*86400000},env)
assert.equal(db.prepare('SELECT count(*) n FROM again_review').get().n,0)
await linkedRequest(fb)
assert.deepEqual(await (await linkedRequest({feedback:'erase'})).json(),{erased:true})
assert.equal(db.prepare('SELECT count(*) n FROM again_feedback').get().n,0)
assert.equal(db.prepare('SELECT count(*) n FROM again_notes').get().n,5)
console.log('Semantic selection, caching, fallback, routing, Beijing rollup and removal PASS')
