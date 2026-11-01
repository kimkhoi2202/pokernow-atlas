import { readFile, writeFile, mkdir } from 'node:fs/promises';
import { randomBytes, createHash } from 'node:crypto';
import { spawnSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';
const root=fileURLToPath(new URL('../',import.meta.url)),secretDir=fileURLToPath(new URL('../../../.secrets/',import.meta.url));
let connection;try{connection=JSON.parse(await readFile(secretDir+'atlas-connection.json','utf8'));}catch{connection={version:1,deployment:'frugal-mongoose-110',endpoint:'https://frugal-mongoose-110.convex.site',token:'atlas_'+randomBytes(32).toString('base64url')};await writeFile(secretDir+'atlas-connection.json',JSON.stringify(connection,null,2),{mode:0o600});}
if(connection.deployment!=='frugal-mongoose-110')throw new Error('Connection deployment mismatch');
const hash=createHash('sha256').update(connection.token).digest('hex');
const child=spawnSync(process.execPath,[root+'scripts/convex.mjs','run','archive:provision',JSON.stringify({tokenHash:hash,label:'Kim Khoi Lam · PokerNow Atlas'})],{cwd:root,encoding:'utf8'});
if(child.status){process.stderr.write(child.stderr);process.exit(child.status||1);}process.stdout.write(child.stdout);
await mkdir(root+'extension/.private',{recursive:true,mode:0o700});
await writeFile(root+'extension/.private/connection.json',JSON.stringify(connection),{mode:0o600});
console.log('Recording connection provisioned for frugal-mongoose-110; local private config ready.');
