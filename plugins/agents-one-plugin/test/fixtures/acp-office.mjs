export function officeProgram() {
  return [
    "const fs=require('node:fs'),rl=require('node:readline').createInterface({input:process.stdin});",
    "const send=x=>process.stdout.write(JSON.stringify({jsonrpc:'2.0',...x})+String.fromCharCode(10));",
    "let promptId,seq=10;const waiters=new Map();",
    "const request=(method,params)=>new Promise(resolve=>{const id=seq++;waiters.set(id,resolve);send({id,method,params});});",
    "rl.on('line',async line=>{const m=JSON.parse(line);",
    "if(m.method==='initialize'){fs.writeFileSync('acp-init.json',JSON.stringify({params:m.params,config:process.env.OPENCODE_CONFIG_CONTENT}));send({id:m.id,result:{protocolVersion:1}});return;}",
    "if(m.method==='session/new'){send({id:m.id,result:{sessionId:'office-session'}});return;}",
    "if(m.method==='session/prompt'){promptId=m.id;",
    "const read=await request('fs/read_text_file',{sessionId:'office-session',path:'/office-workspace/a.txt',line:2,limit:1});",
    "const write=await request('fs/write_text_file',{sessionId:'office-session',path:'/office-workspace/b.txt',content:'written'});",
    "const create=await request('terminal/create',{sessionId:'office-session',command:'echo',args:['hello'],cwd:'/office-workspace'});",
    "const output=await request('terminal/output',{sessionId:'office-session',terminalId:create.result.terminalId});",
    "const exit=await request('terminal/wait_for_exit',{sessionId:'office-session',terminalId:create.result.terminalId});",
    "const release=await request('terminal/release',{sessionId:'office-session',terminalId:create.result.terminalId});",
    "fs.writeFileSync('acp-result.json',JSON.stringify({read,write,create,output,exit,release}));",
    "send({id:promptId,result:{stopReason:'end_turn'}});return;}",
    "if(m.id!==undefined&&(m.result!==undefined||m.error!==undefined)){const waiter=waiters.get(m.id);if(waiter){waiters.delete(m.id);waiter(m);}}",
    "});",
  ].join("");
}
