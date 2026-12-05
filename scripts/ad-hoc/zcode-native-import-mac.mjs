import { execFileSync } from "node:child_process";
import { createCipheriv, createHash, randomBytes } from "node:crypto";
import { homedir, platform, userInfo } from "node:os";
import { mkdir, writeFile } from "node:fs/promises";
import { resolve, join } from "node:path";

// One-time investigation snapshot. The real product must use native account login.
// Values travel only in the authenticated SSH pipe, memory and encrypted private files.
const remote = `const fs=require('fs'),os=require('os'),c=require('crypto');
const root=os.homedir()+'/.zcode/v2/';const all=JSON.parse(fs.readFileSync(root+'credentials.json','utf8'));
const key=c.createHash('sha256').update(process.env.ZCODE_CREDENTIAL_SECRET||'zcode-credential-fallback:'+os.platform()+':'+os.homedir()+':'+os.userInfo().username).digest();
const credentials={};for(const [k,raw] of Object.entries(all)){if(!k.startsWith('oauth:')&&k!=='zcodejwttoken'&&!k.startsWith('account-provider:')&&!k.startsWith('project-key-location:'))continue;
let v=raw;if(v.startsWith('enc:v1:')){const [iv,tag,body]=v.slice(7).split('.').map(x=>Buffer.from(x,'base64url'));const dc=c.createDecipheriv('aes-256-gcm',key,iv);dc.setAuthTag(tag);v=Buffer.concat([dc.update(body),dc.final()]).toString();}credentials[k]=v;}
const settings=JSON.parse(fs.readFileSync(root+'setting.json','utf8'));const selected=Object.fromEntries(Object.entries(settings).filter(([k])=>['providerFamilyDomain','providerFamilyConnectionSelections','modelProviderFamilyModes','modelProviderFamilySelectedKeys','locale'].includes(k)));
process.stdout.write(JSON.stringify({credentials,settings:selected,telemetry:JSON.parse(fs.readFileSync(root+'telemetry-state.json','utf8'))}));`;
let snapshot;
try {
  snapshot = JSON.parse(
    execFileSync(
      "ssh",
      [
        "-o",
        "BatchMode=yes",
        "-o",
        "ConnectTimeout=5",
        "-p",
        "2222",
        "user@127.0.0.1",
        "/opt/homebrew/opt/node@24/bin/node",
      ],
      { input: remote, encoding: "utf8", stdio: ["pipe", "pipe", "pipe"], timeout: 15000 }
    )
  );
} catch {
  throw new Error("Protected Mac account snapshot failed; no credential output emitted");
}
const dest = resolve("_tasks/research/2026-11-07-zcode-route/mac-native-source");
await mkdir(dest, { recursive: true, mode: 0o700 });
const key = createHash("sha256")
  .update(
    process.env.ZCODE_CREDENTIAL_SECRET ||
      `zcode-credential-fallback:${platform()}:${homedir()}:${userInfo().username}`
  )
  .digest();
const encrypted = {};
for (const [k, v] of Object.entries(snapshot.credentials)) {
  const iv = randomBytes(12),
    cipher = createCipheriv("aes-256-gcm", key, iv),
    body = Buffer.concat([cipher.update(v, "utf8"), cipher.final()]);
  encrypted[k] =
    `enc:v1:${iv.toString("base64url")}.${cipher.getAuthTag().toString("base64url")}.${body.toString("base64url")}`;
}
await writeFile(join(dest, "credentials.json"), JSON.stringify(encrypted), { mode: 0o600 });
await writeFile(join(dest, "setting.json"), JSON.stringify(snapshot.settings), { mode: 0o600 });
await writeFile(join(dest, "telemetry-state.json"), JSON.stringify(snapshot.telemetry), {
  mode: 0o600,
});
const profile = JSON.parse(snapshot.credentials["oauth:zai:user_info"]);
console.log(
  JSON.stringify({
    stage: "protected-snapshot",
    credentialCount: Object.keys(encrypted).length,
    accountFingerprint: createHash("sha256")
      .update(String(profile.user_id || profile.id))
      .digest("hex")
      .slice(0, 12),
    destination: dest,
  })
);
