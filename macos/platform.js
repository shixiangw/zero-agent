"use strict";
const usesKeychain=true;
function platform(action,params={}){
  return window.webkit.messageHandlers.zero.postMessage({action,...params});
}
let nextRequest=0;
const eventHandlers=new Map();
window.receiveEvent=(id,name,payload)=>eventHandlers.get(id)?.(name,payload)??true;
async function request(url,config,signal,body=null,onEvent=null){
  const id=String(++nextRequest);
  const cancel=()=>platform("cancel",{id});
  signal.throwIfAborted();
  signal.addEventListener("abort",cancel,{once:true});
  let streamError;
  if(onEvent)eventHandlers.set(id,(name,payload)=>{
    if(signal.aborted)return true;
    try{return onEvent(name,payload)}
    catch(err){streamError=err;return true}
  });
  try{
    const result=await platform("request",{id,url:String(url),config,body,stream:!!onEvent});
    signal.throwIfAborted();
    if(streamError)throw streamError;
    const {status,text,streamed}=result;
    return {status,streamed,ok:status>=200&&status<300,json:async()=>JSON.parse(text)};
  }finally{
    eventHandlers.delete(id);
    signal.removeEventListener("abort",cancel);
  }
}
