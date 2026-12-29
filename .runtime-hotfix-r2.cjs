const fs=require('node:fs');
const path=require('node:path');
const crypto=require('node:crypto');
const {stripTypeScriptTypes}=require('node:module');
const root=process.argv[2], wt=process.argv[3], base=process.argv[4];
const chunks=path.join(root,'.build/next/server/chunks');
const helper=stripTypeScriptTypes(fs.readFileSync(path.join(wt,'src/sse/services/zcodeTariffQuota.ts'),'utf8')).replace('export function evaluateZcodeTariffQuota','function evaluateZcodeTariffQuota');
const sha=s=>crypto.createHash('sha256').update(s).digest('hex');
const authAnchor='let c=(0,K.Lk)(a,b,d);return ak.set';
const fnAnchor='async function a5(a,b=null,c=null,d=null,h={}){';
const gate=`function zcodeTariffRuntimeGate(provider,connection,settings,requestedModel){if(!["zcode-start","zcode-individual","zcode-cn-start","zcode-cn-individual"].includes(provider)||connection.authType!=="oauth")return null;const policy=(0,ah.resolveResilienceSettings)(settings).quotaPreflight;let cache=null;try{const row=(0,t.getDbInstance)().prepare("SELECT value FROM key_value WHERE namespace = ? AND key = ?").get("providerLimitsCache",connection.id);cache=row?.value?JSON.parse(row.value):null}catch{};return (${helper})(provider,connection.authType,cache,(0,L.hL)(provider,connection,policy,requestedModel),window=>(0,L.AX)(provider,connection,policy,window),Date.now(),Math.max(300000,3000*(Number(settings?.autoRefreshProviderQuotaInterval)||180)))}`;
const authNew='let zEval=zcodeTariffRuntimeGate(a,b,D,d),c=zEval?.blocked?zEval:(0,K.Lk)(a,b,d);return ak.set';
const receipt=JSON.parse(fs.readFileSync(path.join(root,'ZCODE_TARIFF_HOTFIX.json'),'utf8'));
receipt.createdAt=new Date().toISOString();receipt.runtimeRevision=2;
for(const name of ['31537.js','58508.js']){
 const file=path.join(chunks,name), old=fs.readFileSync(path.join(base,'.build/next/server/chunks',name),'utf8');
 if(old.split(authAnchor).length!==2||old.split(fnAnchor).length!==2)throw Error('unexpected anchor count: '+name);
 const value=old.replace(fnAnchor,gate+fnAnchor).replace(authAnchor,authNew);
 fs.writeFileSync(file+'.hotfix-tmp',value,{mode:fs.statSync(file).mode});
 fs.renameSync(file+'.hotfix-tmp',file);
 const f=receipt.files.find(x=>x.file===path.relative(root,file));f.before=sha(old);f.after=sha(value);
}
fs.writeFileSync(path.join(root,'ZCODE_TARIFF_HOTFIX.json'),JSON.stringify(receipt,null,2)+'\n');
console.log(JSON.stringify(receipt));

