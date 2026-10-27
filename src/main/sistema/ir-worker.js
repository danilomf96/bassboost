'use strict';
const {parentPort}=require('node:worker_threads');
const {generateTail,mixTail}=require('./ir-dsp');
// Cache only unit-wet tails. Intensity changes reuse the expensive synthesis.
const cache=new Map();
parentPort.on('message',request=>{
  try {
    const key=request.preset+':'+request.sampleRate;
    if(!cache.has(key)){cache.set(key,generateTail(request.preset,request.sampleRate));if(cache.size>4)cache.delete(cache.keys().next().value);}
    const ir=mixTail(cache.get(key),request.intensity);
    parentPort.postMessage({id:request.id,ok:true,...ir},[ir.left.buffer,ir.right.buffer]);
  } catch(error){parentPort.postMessage({id:request.id,ok:false,error:error.message});}
});
