import {createHash} from 'node:crypto';
import {readFileSync} from 'node:fs';

// Allowlist deployable inputs. Never glob local configs, credentials or tests.
const read = (path,encoding='utf8')=>readFileSync(new URL('../'+path,import.meta.url),encoding);
export const clientSource = (...parts)=>parts.map(name=>read('client/'+name+'.js')).join('\n');

export function bundle() {
  const images={};
  for(const name of ['croissant.png','hero.jpg','portrait-192.png','portrait-512.png',
    'journal-morning.webp','journal-afternoon.webp','journal-evening.webp','journal-night.webp']){
    const ext=name.split('.').pop();
    images['/'+name]=[read('assets/'+name,'base64'),'image/'+(ext==='jpg'?'jpeg':ext)];
  }
  // A single PNG-compressed 64px image in a standard ICO directory.
  const png=Buffer.from(images['/croissant.png'][0],'base64');
  const directory=Buffer.from([0,0,1,0,1,0,64,64,0,0,1,0,32,0,0,0,0,0,22,0,0,0]);
  directory.writeUInt32LE(png.length,14);
  images['/favicon.ico']=[Buffer.concat([directory,png]).toString('base64'),'image/x-icon'];
  const resources={
    images, html:read('client/index.html').trimEnd(), css:read('client/style.css'),
    sw:read('client/sw.js'), manifest:read('client/manifest.webmanifest'),
    js:'"use strict";\n'+clientSource('period','session','themes','api','cycles','summary',
      'reads','report','history','cache','timeline','dashboard','recovery','backdate','forms','lifecycle','updates','notifications','main')
  };
  // Version the exact deployed client, including artwork, without private configuration.
  const build=createHash('sha256').update(JSON.stringify(resources)).digest('hex').slice(0,16);
  resources.html=resources.html.replaceAll('BUILD_ID',build);
  resources.js=resources.js.replace('"use strict";','"use strict";const appBuild="'+build+'";');
  return [
    'const build='+JSON.stringify(build)+';',
    ...Object.entries(resources).map(([key,value])=>'const '+key+'='+JSON.stringify(value)+';'),
    clientSource('period'),read('worker/connection.js'),read('worker/proxy.js'),read('worker/index.js')
  ].join('\n');
}
