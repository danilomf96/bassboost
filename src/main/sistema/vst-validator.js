'use strict';
const fs=require('node:fs/promises');
const path=require('node:path');
function validateVst2PE(buffer) {
  try {
    const at=(offset,size)=>{if(!Number.isInteger(offset)||offset<0||offset+size>buffer.length)throw new Error('Cabeçalho PE truncado.');return offset;};
    if(!Buffer.isBuffer(buffer)||buffer.length<64||buffer.toString('ascii',0,2)!=='MZ')throw new Error('Arquivo não é PE.');
    const pe=buffer.readUInt32LE(0x3c);at(pe,24);
    if(buffer.readUInt32LE(pe)!==0x4550)throw new Error('Assinatura PE inválida.');
    const machine=buffer.readUInt16LE(pe+4),count=buffer.readUInt16LE(pe+6),optionalSize=buffer.readUInt16LE(pe+20),optional=pe+24;
    if(machine!==0x8664)throw new Error('O plugin precisa ser x64 (AMD64).');
    if(!(buffer.readUInt16LE(pe+22)&0x2000))throw new Error('O arquivo PE não é uma DLL.');
    at(optional,optionalSize);if(optionalSize<120||buffer.readUInt16LE(optional)!==0x20b)throw new Error('Esperado PE32+ x64.');
    if(count<1||count>96)throw new Error('Tabela de seções inválida.');
    const sections=[];for(let i=0;i<count;i++){const s=at(optional+optionalSize+i*40,40);sections.push({virtual:buffer.readUInt32LE(s+12),size:buffer.readUInt32LE(s+16),raw:buffer.readUInt32LE(s+20)});}
    const rva=(value,size=1)=>{const section=sections.find(s=>value>=s.virtual&&value+size<=s.virtual+s.size);if(!section)throw new Error('RVA fora das seções.');return at(section.raw+value-section.virtual,size);};
    const exportRva=buffer.readUInt32LE(optional+112),exportSize=buffer.readUInt32LE(optional+116);
    if(!exportRva)throw new Error('DLL sem tabela de exportação.');
    const directory=rva(exportRva,40),functions=buffer.readUInt32LE(directory+20),names=buffer.readUInt32LE(directory+24);
    if(names>4096||functions>65536)throw new Error('Tabela de exportação excessiva.');
    const table=rva(buffer.readUInt32LE(directory+32),names*4),ordinals=rva(buffer.readUInt32LE(directory+36),names*2),addresses=rva(buffer.readUInt32LE(directory+28),functions*4);
    for(let i=0;i<names;i++) {
      const start=rva(buffer.readUInt32LE(table+i*4));let end=start;
      while(end<buffer.length&&end-start<256&&buffer[end])end++;
      if(end===buffer.length||end-start===256)throw new Error('Nome de exportação inválido.');
      if(buffer.toString('ascii',start,end)==='VSTPluginMain') {
        const ordinal=buffer.readUInt16LE(ordinals+i*2);if(ordinal>=functions)throw new Error('Ordinal inválido.');
        const address=buffer.readUInt32LE(addresses+ordinal*4);rva(address);
        if(address>=exportRva&&address<exportRva+exportSize)throw new Error('VSTPluginMain encaminhado não é suportado.');
        return{valid:true,machine:'x64',exportName:'VSTPluginMain',reason:''};
      }
    }
    throw new Error('DLL sem exportação VSTPluginMain.');
  } catch(error){return{valid:false,reason:error.message};}
}
async function inspectPlugins(installPath) {
  const directory=path.join(installPath,'VSTPlugins');let entries;
  try{entries=await fs.readdir(directory,{withFileTypes:true});}catch{return{available:false,directory,candidates:[],reason:'A pasta VSTPlugins não está disponível. Instale manualmente um VST2 x64 compatível.'};}
  const candidates=[];
  for(const entry of entries.filter(e=>e.isFile()&&/\.dll$/i.test(e.name)).slice(0,64)) {
    const file=path.join(directory,entry.name);
    try {
      const stat=await fs.stat(file);
      const result=stat.size<=64*1024*1024?validateVst2PE(await fs.readFile(file)):{valid:false,reason:'DLL excede 64 MB.'};
      candidates.push({file,...result});
    } catch(error) {candidates.push({file,valid:false,reason:`Não foi possível ler a DLL: ${error.code||error.message}`});}
  }
  return{available:false,directory,candidates,reason:candidates.some(c=>c.valid)?'DLL VST2 x64 encontrada; parâmetros e medição 432 Hz ainda não aprovados.':'Nenhum VST2 x64 válido encontrado. Instale o plugin manualmente; nenhum download ou cópia foi feito.'};
}
module.exports={validateVst2PE,inspectPlugins};
