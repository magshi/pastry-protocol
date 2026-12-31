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
  const resources={
    images, html:read('client/index.html').trimEnd(), css:read('client/style.css'),
    sw:read('client/sw.js'), manifest:read('client/manifest.webmanifest'),
    js:'"use strict";\n'+clientSource('period','session','themes','api','cycles','summary',
      'reads','history','cache','timeline','dashboard','recovery','forms','lifecycle','main')
  };
  return [
    ...Object.entries(resources).map(([key,value])=>'const '+key+'='+JSON.stringify(value)+';'),
    clientSource('period'),read('worker/connection.js'),read('worker/proxy.js'),read('worker/index.js')
  ].join('\n');
}
