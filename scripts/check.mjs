import { readdir } from 'node:fs/promises';
import { execFileSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';

const root = fileURLToPath(new URL('../', import.meta.url));
for (const folder of ['extension', 'scripts']) {
  for (const name of await readdir(root + folder)) {
    if (/\.(?:m?js)$/.test(name)) {
      execFileSync(process.execPath, ['--check', root + folder + '/' + name], { stdio: 'inherit' });
    }
  }
}
execFileSync(process.execPath, [root + 'node_modules/typescript/bin/tsc', '--project', root + 'convex/tsconfig.json', '--noEmit'], { stdio: 'inherit' });
console.log('Extension and maintenance scripts passed syntax checks; Convex passed TypeScript checks.');
