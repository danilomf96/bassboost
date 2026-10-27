'use strict';
const {test}=require('node:test');const assert=require('node:assert/strict');const {validateVst2PE}=require('../src/main/sistema/vst-validator');
function dll(machine=0x8664,name='VSTPluginMain'){
  const b=Buffer.alloc(2048);b.write('MZ');b.writeUInt32LE(128,0x3c);b.writeUInt32LE(0x4550,128);b.writeUInt16LE(machine,132);b.writeUInt16LE(1,134);b.writeUInt16LE(240,148);b.writeUInt16LE(0x2000,150);
  const optional=152;b.writeUInt16LE(0x20b,optional);b.writeUInt32LE(0x1000,optional+112);b.writeUInt32LE(128,optional+116);
  const section=optional+240;b.writeUInt32LE(0x1000,section+12);b.writeUInt32LE(1024,section+16);b.writeUInt32LE(512,section+20);
  b.writeUInt32LE(1,532);b.writeUInt32LE(1,536);b.writeUInt32LE(0x1040,540);b.writeUInt32LE(0x1044,544);b.writeUInt32LE(0x1048,548);
  b.writeUInt32LE(0x1200,576);b.writeUInt32LE(0x1060,580);b.writeUInt16LE(0,584);b.write(name,608);return b;
}
test('PE x64 VSTPluginMain válido sem executar DLL',()=>assert.equal(validateVst2PE(dll()).valid,true));
test('PE x86, sem export necessário e cabeçalho truncado são rejeitados',()=>{
  assert.match(validateVst2PE(dll(0x14c)).reason,/x64/);assert.match(validateVst2PE(dll(0x8664,'OtherMain')).reason,/VSTPluginMain/);
  assert.equal(validateVst2PE(dll().subarray(0,200)).valid,false);assert.equal(validateVst2PE(Buffer.from('not dll')).valid,false);
});
test('RVAs fora do arquivo e export encaminhado não passam',()=>{
  const invalid=dll();invalid.writeUInt32LE(0xfffffffe,580);assert.equal(validateVst2PE(invalid).valid,false);
  const forward=dll();forward.writeUInt32LE(0x1060,576);assert.equal(validateVst2PE(forward).valid,false);
});
