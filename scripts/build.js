// "Build" for a plain-Node app: there is nothing to compile, so this checks that every source file parses
// and that the OpenAPI document can be generated. `npm run build` is what hosting platforms and CI call.
import { execFileSync } from 'node:child_process';
import { readdirSync, statSync } from 'node:fs';
import { join } from 'node:path';

const files = [];
const walk = d => { for (const n of readdirSync(d)) { const p = join(d, n); if (statSync(p).isDirectory()) walk(p); else if (p.endsWith('.js')) files.push(p); } };
for (const d of ['api', 'server', 'src', 'scripts']) walk(d);
for (const f of files) execFileSync(process.execPath, ['--check', f], { stdio: 'inherit' });
execFileSync(process.execPath, ['scripts/openapi.js'], { stdio: ['ignore', 'ignore', 'inherit'] });
console.log(`build ok: ${files.length} files parse, OpenAPI generated`);
