'use strict';
const fs=require('node:fs/promises');
const path=require('node:path');
const {Worker}=require('node:worker_threads');
const {randomUUID}=require('node:crypto');
const {encodeWav,responsePeakDb}=require('./ir-dsp');
class IRStore {
  constructor(configDir,atomicWrite) {this.configDir=configDir;this.directory=path.join(configDir,'bassboost-ir');this.atomicWrite=atomicWrite;this.worker=null;this.requests=new Map();this.sequence=0;this.cached=null;}
  generate(preset,sampleRate,intensity) {
    if(!this.worker) {
      this.worker=new Worker(path.join(__dirname,'ir-worker.js'));
      const fail=error=>{for(const request of this.requests.values())request.reject(error);this.requests.clear();this.worker=null;};
      this.worker.on('error',fail);
      this.worker.on('exit',code=>{if(code)fail(new Error('O gerador de ambiente foi encerrado.'));});
      this.worker.on('message',reply=>{const request=this.requests.get(reply.id);if(!request)return;this.requests.delete(reply.id);if(reply.ok)request.resolve(reply);else request.reject(new Error(reply.error));});
    }
    return new Promise((resolve,reject)=>{const id=++this.sequence;this.requests.set(id,{resolve,reject});this.worker.postMessage({id,preset,sampleRate,intensity});});
  }
  async prepare(ambiente,format) {
    const empty={ir:null,ambienteGanhoDb:0};
    if(ambiente.preset==='none'||ambiente.intensity===0)return empty;
    if(format.channels<2)return{...empty,reason:'O ambiente não atua em uma saída mono.'};
    if(![44100,48000,96000].includes(format.sampleRate))return{...empty,reason:'Sem IR para a taxa atual. Taxas disponíveis: 44,1, 48 e 96 kHz.'};
    const key=`${ambiente.preset}-${format.sampleRate}-${ambiente.intensity}`;
    if(this.cached?.key===key){try{await fs.access(path.join(this.configDir,this.cached.ir.relativePath));return this.cached;}catch{this.cached=null;}}
    const generated=await this.generate(ambiente.preset,format.sampleRate,ambiente.intensity);
    // FFT is intentionally evaluated in main; only the long synthesis runs in a worker.
    const ambienteGanhoDb=responsePeakDb(generated),file=`bb-${key}-${randomUUID()}.wav`;
    await fs.mkdir(this.directory,{recursive:true});
    await this.atomicWrite(path.join(this.directory,file),encodeWav(generated));
    return this.cached={key,ir:{sampleRate:format.sampleRate,relativePath:`bassboost-ir/${file}`},ambienteGanhoDb};
  }
  async cleanup() {
    // Read the committed configuration, not desired UI state. Failed writes retain the old IR.
    let config;try{config=await fs.readFile(path.join(this.configDir,'bassboost.txt'),'utf8');}catch{return;}
    const referenced=new Set([...config.matchAll(/^\s*Convolution:\s*"?bassboost-ir[\\/]([^"\r\n]+)"?\s*$/gm)].map(match=>match[1].trim()));
    let entries;try{entries=await fs.readdir(this.directory,{withFileTypes:true});}catch(error){if(error.code==='ENOENT')return;throw error;}
    for(const entry of entries)if(entry.isFile()&&/^bb-(quarry|closed|opera|cathedral)-\d+-\d+-[a-f0-9-]+\.wav$/.test(entry.name)&&!referenced.has(entry.name))await fs.unlink(path.join(this.directory,entry.name));
  }
  async close(){try{await this.cleanup();}finally{if(this.worker){const worker=this.worker;this.worker=null;await worker.terminate();}}}
}
module.exports={IRStore};
