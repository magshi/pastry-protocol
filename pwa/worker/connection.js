function endpoint(value){try{const u=new URL(value);return u.origin==="https://script.google.com"&&!u.username&&!u.password&&!u.search&&!u.hash&&/^\/macros\/s\/[A-Za-z0-9_-]+\/exec$/.test(u.pathname)?u:null}catch{return null}}
const encode=text=>new TextEncoder().encode(text);
async function vault(env,user){
  if(!env.BUCKET||!(/^[a-f0-9]{64}$/.test(env.CONNECTION_KEY)))throw Error();
  const key=await crypto.subtle.importKey("raw",Uint8Array.from(env.CONNECTION_KEY.match(/../g),x=>parseInt(x,16)),"AES-GCM",false,["encrypt","decrypt"]);
  const name="connection/v1/"+encodeURIComponent(user);
  const params=iv=>({name:"AES-GCM",iv,additionalData:encode(name)});
  return {
    async read(){
      const obj=await env.BUCKET.get(name);
      if(!obj)return null;
      const bytes=new Uint8Array(await obj.arrayBuffer());
      const clear=await crypto.subtle.decrypt(params(bytes.slice(0,12)),key,bytes.slice(12));
      return {...JSON.parse(new TextDecoder().decode(clear)),scope:Array.from(bytes.slice(0,12)).join("-")};
    },
  };
}
async function connection(env,user){
  // Never combine a partially configured destination with a saved connection.
  const tokenSet=env.PWA_TOKEN!==undefined;
  if(tokenSet&&(typeof env.PWA_TOKEN!=="string"||!env.PWA_TOKEN.trim()||
     env.PWA_TOKEN.trim()!==env.PWA_TOKEN||env.PWA_TOKEN.length>512))throw Error();
  if(env.PWA_OWNER_ID!==undefined||env.PWA_EXEC_URL!==undefined){
    if(!env.PWA_OWNER_ID||!endpoint(env.PWA_EXEC_URL)||!env.PWA_TOKEN)throw Error();
    if(user!==env.PWA_OWNER_ID)return null;
    const hash=await crypto.subtle.digest("SHA-256",encode(env.PWA_EXEC_URL));
    return {endpoint:env.PWA_EXEC_URL,token:env.PWA_TOKEN,scope:"site-"+Array.from(new Uint8Array(hash)).join("-")};
  }
  const saved=await (await vault(env,user)).read();
  if(!saved||!tokenSet)return saved;
  // A site-wide secret must never be forwarded to a second user's deployment.
  // Token-only setup is for a single existing connection on an owner-only site.
  const records=await env.BUCKET.list({prefix:"connection/v1/",limit:2});
  if(records.truncated!==false||records.objects.length!==1||
     records.objects[0].key!=="connection/v1/"+encodeURIComponent(user)||
     !endpoint(saved.endpoint))throw Error();
  return {endpoint:saved.endpoint,token:env.PWA_TOKEN,scope:"app-"+saved.scope};
}
