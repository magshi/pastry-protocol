import {writeFileSync} from 'node:fs';
import {bundle} from './bundle.mjs';
writeFileSync(new URL('../dist/server/index.js',import.meta.url),bundle());
