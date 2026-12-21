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
for(let n=0;n<8;n++)await ask('记住：测试'+n)
assert.match((await ask('记住：满了')).answer,/已满/)
assert.equal(db.prepare('SELECT count(*) n FROM again_notes').get().n,8)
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
assert.deepEqual(await (await linkedRequest({check:true})).json(),{ready:true})
const linkedBody={context:'{}',text:'来几张卡',turns:[]}
assert.equal((await linkedRequest({...linkedBody,context:OWNER})).status,400)
for(const result of [{tool_calls:[{name:'review',arguments:{count:2}}]},{choices:[{message:{tool_calls:[{function:{name:'review',arguments:'{"count":2}'}}]}}]}]){
 env.AI.run=async(_,opts)=>{assert.equal(opts.tools.length,4);return result}
 assert.deepEqual(await (await linkedRequest(linkedBody)).json(),{tool:'review',args:{count:2}})
}
env.AI.run=async()=>({tool_calls:[{name:'unknown',arguments:{}}]})
assert.equal((await linkedRequest(linkedBody)).status,422)
console.log('Linked chat access and suggestions PASS')
