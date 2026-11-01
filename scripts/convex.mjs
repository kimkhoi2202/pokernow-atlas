// Always target the verified development deployment using its repo-local credential.
import { readFile } from 'node:fs/promises';
import { fileURLToPath } from 'node:url';
import { spawn } from 'node:child_process';
const root = fileURLToPath(new URL('../', import.meta.url));
const envFile = fileURLToPath(new URL('../../../.secrets/convex.env', import.meta.url));
const text = await readFile(envFile, 'utf8');
const key = text.split('\n').find(s => s.startsWith('CONVEX_DEPLOY_KEY='))?.slice(18).trim();
if (!key || !key.startsWith('dev:frugal-mongoose-110|')) throw new Error('Credential does not match frugal-mongoose-110 development');
const child = spawn(process.execPath, [root+'node_modules/convex/bin/main.js', ...process.argv.slice(2)], { cwd: root, env: { ...process.env, CONVEX_DEPLOY_KEY: key }, stdio: 'inherit' });
child.on('exit', code => process.exit(code ?? 1));
