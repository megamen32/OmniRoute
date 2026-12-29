const fs=require('node:fs');
const path=require('node:path');
const crypto=require('node:crypto');
const {stripTypeScriptTypes}=require('node:module');
const root=process.argv[2], wt=process.argv[3];
const chunks=path.join(root,'.build/next/server/chunks');
const helper=stripTypeScriptTypes(fs.readFileSync(path.join(wt,'src/sse/services/zcodeTariffQuota.ts'),'utf8')).replace('export function evaluateZcodeTariffQuota','function evaluateZcodeTariffQuota');
const sha=s=>crypto.createHash('sha256').update(s).digest('hex');
const authAnchor='let c=(0,K.Lk)(a,b,d);return ak.set';
const authNew=`let c=(()=>{if(["zcode-start","zcode-individual","zcode-cn-start","zcode-cn-individual"].includes(a)&&b.authType==="oauth"){let zPolicy=(0,ah.resolveResilienceSettings)(D).quotaPreflight;let zCache=null;try{const row=(0,t.getDbInstance)().prepare("SELECT value FROM key_value WHERE namespace = ? AND key = ?").get("providerLimitsCache",b.id);zCache=row?.value?JSON.parse(row.value):null}catch{};const zEvaluation=(${helper})(a,b.authType,zCache,(0,L.hL)(a,b,zPolicy,d),window=>(0,L.AX)(a,b,zPolicy,window),Date.now(),Math.max(300000,3000*(Number(D?.autoRefreshProviderQuotaInterval)||180)));if(zEvaluation?.blocked)return zEvaluation}return (0,K.Lk)(a,b,d)})();return ak.set`;
const usageAnchor='if(!0===f.authenticated&&!f.unavailableReason&&k(f.provider).id===c){';
const usageNew='if(!0===f.authenticated&&"no_plan"===f.unavailableReason&&k(f.provider).id===c&&"number"==typeof f.generatedAt&&Number.isFinite(new Date(f.generatedAt).getTime())){e.status="no_plan";e.observedAt=new Date(f.generatedAt).toISOString()}else '+usageAnchor;
const expected={'31537.js': [authAnchor,authNew],'58508.js':[authAnchor,authNew],'11355.js':[usageAnchor,usageNew],'36827.js':[usageAnchor,usageNew],'61952.js':[usageAnchor,usageNew]};
const receipt={base:'1105a57493',sourceCommit:'821d9e93a3',createdAt:new Date().toISOString(),files:[]};
for(const [name,[from,to]] of Object.entries(expected)){
 const file=path.join(chunks,name), old=fs.readFileSync(file,'utf8');
 if(old.split(from).length!==2)throw Error('unexpected anchor count: '+name);
 const value=old.replace(from,to);
 fs.writeFileSync(file+'.hotfix-tmp',value,{mode:fs.statSync(file).mode});
 fs.renameSync(file+'.hotfix-tmp',file);
 receipt.files.push({file:path.relative(root,file),before:sha(old),after:sha(value)});
}
fs.writeFileSync(path.join(root,'ZCODE_TARIFF_HOTFIX.json'),JSON.stringify(receipt,null,2)+'\n');
console.log(JSON.stringify(receipt));

