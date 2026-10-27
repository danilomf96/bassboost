'use strict';
const {test}=require('node:test');const assert=require('node:assert/strict');const fs=require('node:fs/promises');const path=require('node:path');
const {AudioController,ApoConfig,atomicWrite}=require('../src/main/sistema/system-audio');const {IRStore}=require('../src/main/sistema/ir-store');const {defaults}=require('../src/shared/pro-state');
const root=path.join(__dirname,'.work');
async function fixture(t,{config='Preamp: -6 dB\r\nInclude: bassboost.txt\r\n',savedPro,bridge}={}){
  await fs.mkdir(root,{recursive:true});const dir=await fs.mkdtemp(path.join(root,'pro-')),configDir=path.join(dir,'config'),userData=path.join(dir,'user');
  await fs.mkdir(configDir);await fs.mkdir(userData);await fs.writeFile(path.join(configDir,'config.txt'),config);if(savedPro)await fs.writeFile(path.join(userData,'pro.json'),JSON.stringify(savedPro));
  const apo=new ApoConfig();apo.configDir=configDir;apo.detect=async()=>configDir;
  const fake=bridge||{deviceId:'fixture',formatCalls:0,async get(){return{volume:44,muted:false,deviceId:this.deviceId};},async format(){this.formatCalls++;return{channels:2,sampleRate:48000,channelMask:3};},async close(){}};
  const controller=new AudioController({apo,bridge:fake,userData});
  t.after(async()=>{if(!controller.closing)await controller.close();assert.equal(path.dirname(dir),root);await fs.rm(dir,{recursive:true,force:true});});
  await controller.initialize();return{controller,apo,bridge:fake,dir,configDir,userData};
}
test('startup e fechamento preservam config.txt byte a byte, inclusive stock ativo; nenhum backup novo',async t=>{
  const {controller,configDir}=await fixture(t);const before=await fs.readFile(path.join(configDir,'config.txt'));
  controller.setBass(10);controller.setPro({mids:2});await controller.close();
  assert.deepEqual(await fs.readFile(path.join(configDir,'config.txt')),before);await assert.rejects(fs.access(path.join(configDir,'config.txt.bak')),{code:'ENOENT'});
});
test('Include ausente é relatado sem tocar config ou criar bassboost',async t=>{
  const {controller,configDir}=await fixture(t,{config:'# intocado\n'});assert.equal(controller.apoState,'error');assert.match(controller.apoError,/Include.*ausente/);
  assert.equal(await fs.readFile(path.join(configDir,'config.txt'),'utf8'),'# intocado\n');await assert.rejects(fs.access(path.join(configDir,'bassboost.txt')),{code:'ENOENT'});
});
test('format somente startup/device change; push silencioso quando estado não muda',async t=>{
  const {controller,bridge}=await fixture(t);let events=0;controller.on('status',()=>events++);
  for(let i=0;i<5;i++)await controller.pollVolume();assert.equal(bridge.formatCalls,1);assert.equal(events,0);
  bridge.deviceId='second';await controller.pollVolume();assert.equal(bridge.formatCalls,2);assert.ok(events>=1);
});
test('recuperação após endpoint ausente lê formato e falha posterior descarta formato antigo',async t=>{
  const bridge={deviceId:'one',fail:true,formatCalls:0,async get(){if(this.fail)throw new Error('sem endpoint');return{volume:44,muted:false,deviceId:this.deviceId};},async format(){this.formatCalls++;if(this.failFormat)throw new Error('format failed');return{channels:2,sampleRate:48000,channelMask:3};},async close(){}};
  const {controller,apo}=await fixture(t,{bridge});assert.equal(bridge.formatCalls,0);bridge.fail=false;await controller.pollVolume();assert.equal(bridge.formatCalls,1);assert.equal(controller.format.channels,2);
  bridge.deviceId='two';bridge.failFormat=true;await controller.pollVolume();assert.equal(controller.format.channels,0);assert.equal(apo.outputFormat.channels,0);
});
test('pro global saneado/persistido separado das quatro chaves legacy e gates de canais/pitch',async t=>{
  const saved=defaults();saved.mids=2;saved.pitch432.microphone=true;
  const {controller,userData}=await fixture(t,{savedPro:saved});assert.equal(controller.pro.mids,2);assert.equal(controller.getStatus().pitch.available,false);assert.equal(controller.pro.pitch432.microphone,false);
  assert.throws(()=>controller.setPro({channelMode:'5.1'}),/2 canais/);assert.throws(()=>controller.setPro({lfeCrossover:{enabled:true,frequency:80}}),/6 canais/);
  assert.throws(()=>controller.setPitch432({target:'microphone',enabled:true}),/VST|plugin/);assert.throws(()=>controller.setPro({width:-1}));
  controller.setPro({manualPreamp:-3,width:80});await controller.close();
  assert.deepEqual(Object.keys(JSON.parse(await fs.readFile(path.join(userData,'settings.json'),'utf8'))).sort(),['bass','boostDb','bypass','protecao']);
  const data=JSON.parse(await fs.readFile(path.join(userData,'pro.json'),'utf8'));assert.equal(data.version,1);assert.equal(data.width,80);assert.equal(data.manualPreamp,-3);
});
test('worker IR, flush no fechamento e cleanup preservam somente WAV referenciada',async t=>{
  const {controller,configDir}=await fixture(t);
  controller.setPro({ambiente:{preset:'closed',intensity:30}});await controller.enqueueFilters();
  const old=await fs.readFile(path.join(configDir,'bassboost.txt'),'utf8');assert.match(old,/Convolution: bassboost-ir\//);
  controller.setPro({ambiente:{preset:'opera',intensity:40}});await controller.close();
  const final=await fs.readFile(path.join(configDir,'bassboost.txt'),'utf8'),relative=final.match(/Convolution: (.+)/)[1].trim();
  const names=await fs.readdir(path.join(configDir,'bassboost-ir'));assert.deepEqual(names,[path.basename(relative)]);assert.ok((await fs.stat(path.join(configDir,relative))).size>1000);
  assert.equal(controller.getStatus().ambiente.verified,false);assert.ok(Number.isFinite(controller.getStatus().ambienteGanhoDb));
});
test('preferências de layout anterior não bloqueiam editar EQ após trocar para estéreo',async t=>{
  const saved=defaults();saved.channelMode='5.1';saved.lfeCrossover.enabled=true;
  const {controller,configDir}=await fixture(t,{savedPro:saved});
  controller.setPro({mids:3});await controller.close();
  const text=await fs.readFile(path.join(configDir,'bassboost.txt'),'utf8');assert.match(text,/Fc 1000 Hz Gain 3/);assert.doesNotMatch(text,/LFE/);
});
test('IR preparada mas config não commitada nunca apaga a IR anterior em uso',async t=>{
  const {configDir}=await fixture(t),store=new IRStore(configDir,atomicWrite);t.after(()=>store.close());
  const a=await store.prepare({preset:'closed',intensity:20},{channels:2,sampleRate:48000});await atomicWrite(path.join(configDir,'bassboost.txt'),`Convolution: ${a.ir.relativePath}\r\n`);
  const b=await store.prepare({preset:'quarry',intensity:35},{channels:2,sampleRate:48000});assert.notEqual(a.ir.relativePath,b.ir.relativePath);
  await store.cleanup();await fs.access(path.join(configDir,a.ir.relativePath));await assert.rejects(fs.access(path.join(configDir,b.ir.relativePath)),{code:'ENOENT'});
});
test('ponte fica abaixo do limite EncodedCommand e libera GetMixFormat sem stream',async()=>{
  const script=await fs.readFile(path.join(__dirname,'..','src','main','sistema','volume-bridge.ps1'),'utf8');// The script goes through stdin; only the fixed loader is on the command line, whatever the bridge size.
  const {BRIDGE_LOADER}=require('../src/main/sistema/system-audio');assert.ok(Buffer.from(BRIDGE_LOADER,'utf16le').toString('base64').length<4000,'comando de lançamento deve ficar bem abaixo de 32767 caracteres');
  assert.doesNotMatch(BRIDGE_LOADER,/FromBase64String\('/,'o script não viaja na linha de comando');
  assert.match(script,/Marshal\.FreeCoTaskMem\(format\)/);assert.match(script,/GetMixFormat\(out format\)/);assert.doesNotMatch(script,/\.Initialize\(/);
});
