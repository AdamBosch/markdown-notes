import { rm } from 'node:fs/promises';
import * as esbuild from 'esbuild';
import { build } from 'vite';

await rm('dist', { recursive: true, force: true });
const node = { bundle: true, platform: 'node', format: 'cjs', target: 'node24', external: ['electron'] };
await esbuild.build({ ...node, entryPoints: ['src/main/main.ts'], outfile: 'dist/main.cjs' });
await esbuild.build({ ...node, entryPoints: ['src/preload/preload.ts'], outfile: 'dist/preload.cjs' });
await build({ logLevel: 'warn' });
