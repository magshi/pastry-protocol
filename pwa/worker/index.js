const security={"Cache-Control":"no-store","X-Content-Type-Options":"nosniff","Referrer-Policy":"no-referrer","Content-Security-Policy":"default-src 'none'; script-src 'self'; style-src 'self'; img-src 'self'; connect-src 'self'; manifest-src 'self'; worker-src 'self'; base-uri 'none'; form-action 'none'; frame-ancestors 'none'"};
const respond=(body,type,status=200)=>new Response(body,{status,headers:{...security,"Content-Type":type}});
const json=(obj,status=200)=>respond(JSON.stringify(obj),"application/json; charset=utf-8",status);
const err=(message,status=400)=>json({success:false,message},status);
function dashboard(request,env){
  const period=journalPeriod(new Date());
  const page=html.replaceAll("PERIOD",period).replace("PAPER",paper[period]);
  const id=env?.CARE_SHEET_ID;
  const viewer=request.headers.get("oai-authenticated-user-id");
  if(!viewer||(env?.PWA_OWNER_ID!==undefined&&viewer!==env.PWA_OWNER_ID)||typeof id!=="string"||!/^[A-Za-z0-9_-]{20,100}$/.test(id))return page;
  const link='<a class="sheet-link" href="https://docs.google.com/spreadsheets/d/'+id+'/edit" target="_blank" rel="noopener noreferrer">Open spreadsheet</a>';
  return page.replace("<!--sheet-link-->",link);
}

const routes = new Map([
  ["/", [null, "text/html; charset=utf-8"]],
  ["/style.css", [css, "text/css; charset=utf-8"]],
  ["/app.js", [js, "text/javascript; charset=utf-8"]],
  ["/manifest.webmanifest", [manifest, "application/manifest+json"]],
  ["/sw.js", [sw, "text/javascript; charset=utf-8"]]
]);

export default {
  async fetch(request, env) {
    const path = new URL(request.url).pathname;
    if (path === "/api/log") {
      return request.method === "POST" ? proxy(request,env) : err("Method not allowed.",405);
    }
    if (!["GET","HEAD"].includes(request.method)) return err("Method not allowed.",405);
    if(path==="/version.json")return json({build});
    const image = path === "/croissant-face-v2.png" ? "/croissant.png" : path.replace(/^\/croissant-(?:home|twilight)-(192|512)\.png$/, "/portrait-$1.png");
    if (Object.hasOwn(images,image)) {
      const [bytes, type] = images[image];
      return respond(Uint8Array.from(atob(bytes), c=>c.charCodeAt(0)),type);
    }
    const route = routes.get(path);
    if (!route) return err("Not found.",404);
    return respond(route[0] ?? dashboard(request,env),route[1]);
  }
};
