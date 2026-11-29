import assert from "node:assert/strict";
import { after, test } from "node:test";
import { JSDOM } from "jsdom";
import { act, createElement } from "react";
import { createTestViteServer } from "./vite-test-server.ts";

const dom = new JSDOM("<!doctype html><body></body>", { url: "http://localhost", pretendToBeVisual: true });
for (const name of ["window", "document", "navigator", "HTMLElement", "HTMLInputElement", "HTMLButtonElement", "HTMLFormElement", "HTMLSelectElement", "HTMLOptionElement", "NodeFilter", "Event", "Element", "Node", "DocumentFragment", "CustomEvent", "MutationObserver", "getComputedStyle", "requestAnimationFrame", "cancelAnimationFrame"] as const) {
  Object.defineProperty(globalThis, name, { configurable: true, value: dom.window[name] });
}
dom.window.HTMLElement.prototype.scrollIntoView = () => {};
Object.assign(globalThis, { IS_REACT_ACT_ENVIRONMENT: true, ResizeObserver: class { observe() {} unobserve() {} disconnect() {} } });
Object.defineProperty(globalThis, "self", { configurable: true, value: dom.window });
const { createRoot } = await import("react-dom/client");
const { QueryClient, QueryClientProvider } = await import("@tanstack/react-query");
const server = await createTestViteServer();
const { ConnectionDialog } = await server.ssrLoadModule("/src/components/PluginsPane.tsx");
const { AppTooltipProvider } = await server.ssrLoadModule("/src/components/AppTooltip.tsx");
const { setLocale, translate } = await server.ssrLoadModule("/src/i18n/index.ts");
after(() => dom.window.close());
const tick = () => new Promise(resolve => setTimeout(resolve, 25));
const plugin = {id:"appliance",name:"Appliance",source:"user",auth:{required:true,methods:[{id:"login",type:"session",session:{endpoint:"api",path:"/login",encoding:"form",inputs:[{id:"account",label:"Account",required:true},{id:"password",label:"Password",secret:true,required:true},{id:"otp",label:"Verification code",secret:true}],bodyFields:{},outputs:{sid:"data.sid"},challenges:{"403":["otp"]}}}]},connection:{fields:[{id:"sid",label:"Session token",required:true,secret:true}]},endpoints:{api:{kind:"rest",url:"https://fixture.test/api",urlConfig:{required:true,label:"Server"}}}};

async function setup(existing = false, insecureTLS = false, fixture = plugin) {
 const plugin = fixture;
 setLocale("en");
 const client = new QueryClient({defaultOptions:{queries:{retry:false,gcTime:Infinity},mutations:{retry:false,gcTime:Infinity}}});
 const container=document.body.appendChild(document.createElement("div"));const root=createRoot(container);
 const saved={id:"nas",pluginID:"appliance",name:"NAS",authType:"session",authMethodID:"login",tokenSet:true,account:{id:"",login:"tester"}};
 const connections=existing?[saved]:[];
 let editing:any={plugin,...(existing?{connection:saved}:{})};
 const calls: {url:string,body:any,method:string}[]=[];let phase="challenge";let failure:{status:number;body:any}|null=null;
 const originalFetch=globalThis.fetch;
 globalThis.fetch=async(url,init)=>{
  const path=String(url);
  if(failure && (init?.method==="POST" || init?.method==="PUT")){calls.push({url:path,body:JSON.parse(String(init.body)),method:init.method});return Response.json(failure.body,{status:failure.status})}
  if(path.endsWith("/plugin-oauth/start")){calls.push({url:path,body:JSON.parse(String(init?.body)),method:"POST"});return Response.json({authorizationURL:"https://authorization.example.test/start"})}
  if(init?.method==="POST") {calls.push({url:path,body:JSON.parse(String(init.body)),method:"POST"});return Response.json(phase==="challenge"?{status:"challenge",code:"additional_input_required",inputs:["otp"]}:phase==="error"?{status:"error",code:"login_rejected"}:{status:"success",connection:saved});}
  if(init?.method==="PUT") {calls.push({url:path,body:JSON.parse(String(init.body)),method:"PUT"});return Response.json(saved);}
  if(path.endsWith("/plugin-connections/nas")) return Response.json({...saved,endpointURLs:{api:"https://fixture.test/api"},endpointInsecureTLS:insecureTLS?{api:true}:undefined});
  throw Error("unexpected request "+path);
 };
 const render=()=>root.render(createElement(QueryClientProvider,{client},createElement(AppTooltipProvider,null,createElement(ConnectionDialog,{token:"fixture",connections,editing,onOpenChange:(open:boolean)=>{if(!open){editing=null;render();}}}))));
 await act(async()=>{render();await tick();});await act(tick);
 const input=(label:string)=>{const node=[...document.querySelectorAll("label")].find(node=>node.textContent?.replace(" *","")===label);return (node ? document.getElementById(node.htmlFor) : null) as HTMLInputElement;};
 const change=async(label:string,value:string)=>act(async()=>{const el=input(label);assert.ok(el,label);Object.getOwnPropertyDescriptor(dom.window.HTMLInputElement.prototype,"value")!.set!.call(el,value);el.dispatchEvent(new dom.window.Event("input",{bubbles:true}));await tick();});
 const click=async(label:string)=>act(async()=>{const button=[...document.querySelectorAll("button")].find(node=>node.textContent?.trim()===label);assert.ok(button,label);assert.equal(button.disabled,false,label);button.click();await tick();});
 return {calls,input,change,click,setPhase:(next:string)=>{phase=next},setFailure:(next:typeof failure)=>{failure=next},reopen:async()=>act(async()=>{editing={plugin};render();await tick();}),cleanup:async()=>{await act(async()=>root.unmount());client.clear();container.remove();globalThis.fetch=originalFetch}};
}

test("session login collects OTP, reports failures, saves once and clears transient inputs",async()=>{
 const ui=await setup();
 try {
  assert.ok(!document.querySelector('[role="combobox"]'), "single login method has no selector");
  assert.ok(!ui.input("Session token"), "managed credential is not editable");
  assert.ok(!ui.input("Verification code"), "OTP remains hidden until requested");
  await ui.change("Server","https://fixture.test/api");await ui.change("Account","tester");await ui.change("Password"," secret ");
  await ui.click(translate("plugins.connectionConnect"));
  assert.ok(ui.input("Verification code"));assert.ok(document.activeElement === ui.input("Verification code"), "focus moves to OTP");assert.equal(ui.input("Password").value," secret ");
  assert.equal(ui.calls[0].body.inputs.password," secret ");
  await ui.change("Verification code","123456");ui.setPhase("error");await ui.click(translate("plugins.connectionConnect"));
  assert.equal(document.querySelector('[role="alert"]')!.textContent,translate("plugins.sessionLoginFailed"));
  ui.setPhase("success");await ui.click(translate("plugins.connectionConnect"));
  assert.ok(!document.querySelector('[role="dialog"]'), "dialog closes after successful login");
  assert.ok(ui.calls.every(call=>call.method==="POST" && call.url.endsWith("/login")));
  await ui.reopen();assert.equal(ui.input("Password").value,"");assert.ok(!ui.input("Verification code"), "OTP remains hidden until requested");
 } finally {await ui.cleanup()}
});

test("editing a saved session only renames it, while server changes require login",async()=>{
 const ui=await setup(true);
 try {
  assert.ok(!ui.input("Password"), "saved connection does not ask for password");
  await ui.change(translate("plugins.connectionName"),"Renamed");await ui.click(translate("common.save"));
  assert.equal(ui.calls.length,1);assert.equal(ui.calls[0].method,"PUT");assert.equal(ui.calls[0].body.fields,undefined);
 } finally {await ui.cleanup()}
 const changed=await setup(true);
 try {await changed.change("Server","https://other.test/api");assert.ok(changed.input("Password"));assert.ok([...document.querySelectorAll("button")].find(el=>el.textContent?.trim()===translate("plugins.connectionConnect"))?.disabled);} finally {await changed.cleanup()}
});


test("endpoint certificate exceptions are opt-in and reset on URL changes", async () => {
 const ui = await setup();
 const tlsSwitch = () => document.querySelector<HTMLButtonElement>('[role="switch"]');
 const toggle = async () => act(async () => { tlsSwitch()!.click(); await tick(); });
 try {
  assert.equal(tlsSwitch()?.getAttribute("aria-checked"), "false");
  await ui.change("Server", "https://private.test/api");
  await toggle();
  assert.equal(tlsSwitch()?.getAttribute("aria-checked"), "true");
  await ui.change("Server", "https://other.test/api");
  assert.equal(tlsSwitch()?.getAttribute("aria-checked"), "false");
  await toggle();
  await ui.change("Server", "http://private.test/api");
  assert.ok(!tlsSwitch(), "HTTP endpoint has no certificate switch");
  await ui.change("Server", "https://private.test/api");
  assert.equal(tlsSwitch()?.getAttribute("aria-checked"), "false");
  await toggle();
  await ui.change("Account", "tester");await ui.change("Password", "secret");
  await ui.click(translate("plugins.connectionConnect"));
  assert.equal(ui.calls[0].body.endpointInsecureTLS.api, true);
 } finally { await ui.cleanup(); }
});

test("saved TLS preferences are restored, preserved on rename, and changing trust requires sign-in", async () => {
 const ui = await setup(true, true);
 try {
  const tlsSwitch = document.querySelector<HTMLButtonElement>('[role="switch"]')!;
  assert.equal(tlsSwitch.getAttribute("aria-checked"), "true");
  await ui.change(translate("plugins.connectionName"), "Renamed");await ui.click(translate("common.save"));
  assert.equal(ui.calls[0].body.endpointInsecureTLS.api, true);
 } finally { await ui.cleanup(); }
 const changed = await setup(true, true);
 try {
  await act(async () => { document.querySelector<HTMLButtonElement>('[role="switch"]')!.click(); await tick(); });
  assert.ok(changed.input("Password"), "changing TLS policy requires validation with sign-in");
 } finally { await changed.cleanup(); }
});

test("stored plugin secrets remain blank, allow saving and require explicit clearing", async () => {
 setLocale("en");
 const client = new QueryClient({defaultOptions:{queries:{retry:false,gcTime:Infinity},mutations:{retry:false,gcTime:Infinity}}});
 const container=document.body.appendChild(document.createElement("div"));const root=createRoot(container);
 const definition={id:"custom",name:"Custom",source:"user",connection:{fields:[{id:"key",label:"API key",secret:true,required:true},{id:"optional",label:"Optional secret",secret:true}]}};
 const saved={id:"custom-one",name:"Custom",pluginID:"custom",authType:"none",tokenSet:false};
 let payload:any;
 const originalFetch=globalThis.fetch;
 globalThis.fetch=async(_url,init)=>{
  if(init?.method==="PUT"){payload=JSON.parse(String(init.body));return Response.json(saved);}
  return Response.json({...saved,secretFieldsSet:{key:true,optional:true}});
 };
 try {
  await act(async()=>{root.render(createElement(QueryClientProvider,{client},createElement(AppTooltipProvider,null,createElement(ConnectionDialog,{token:"fixture",connections:[saved],editing:{plugin:definition,connection:saved},onOpenChange:()=>{}}))));await tick();});await act(tick);
  const input=(label:string)=>{const node=[...document.querySelectorAll("label")].find(node=>node.textContent?.replace(" *","")===label);return (node ? document.getElementById(node.htmlFor) : null) as HTMLInputElement;};
  assert.equal(input("API key").value,"");
  const save=[...document.querySelectorAll("button")].find(el=>el.textContent?.trim()===translate("common.save"))!;
  assert.equal(save.disabled,false,"existing required secret satisfies validation");
  await act(async()=>{([...document.querySelectorAll("button")].find(el=>el.textContent?.trim()===translate("plugins.connectionAdvanced")) as HTMLButtonElement).click();await tick()});
  const clear=[...document.querySelectorAll("button")].find(el=>el.textContent?.trim()===translate("plugins.clearStoredSecret", "en"))!;
  assert.ok(clear,"optional secret can be explicitly cleared");
  await act(async()=>{clear.click();await tick();});
  await act(async()=>{save.click();await tick();});
  assert.deepEqual(payload.clearSecretFields,["optional"]);assert.equal(payload.fields.key,"");assert.equal(payload.fields.optional,"");
 } finally {await act(async()=>root.unmount());client.clear();container.remove();globalThis.fetch=originalFetch;}
});


test("Email presets hide server fields, require a password and submit write-only credentials", async () => {
 const fixture:any={id:"email",name:"Email",source:"user",auth:{required:true,methods:[{id:"icloud",type:"basic",default:true,label:"iCloud"}]},endpoints:{email:{kind:"rest",adapter:"email"}},connection:{fields:[{id:"imapHost",label:"IMAP host"},{id:"smtpHost",label:"SMTP host"},{id:"smtpPassword",label:"SMTP password override",secret:true}]}};
 const ui=await setup(false,false,fixture);
 try {
  assert.ok(document.body.textContent?.includes(translate("plugins.emailICloudGuide")));assert.ok(!ui.input("IMAP host"));assert.ok(!ui.input("SMTP host"));assert.ok(!ui.input(translate("plugins.emailSMTPPassword","en")));assert.equal(document.querySelectorAll("fieldset input").length,2,"preset only asks for address and password");
  await ui.change(translate("plugins.emailAddress"),"user@icloud.com");
  const save=[...document.querySelectorAll("button")].find(el=>el.textContent?.trim()===translate("plugins.connectionConnect"))!;assert.ok(save.disabled);
  await ui.change(translate("plugins.emailAppPassword"),"new-app-password");await ui.click(translate("plugins.connectionConnect"));
  assert.equal(ui.calls[0].body.authMethodID,"icloud");assert.equal(ui.calls[0].body.password,"new-app-password");assert.equal(ui.calls[0].body.username,"user@icloud.com");
 }finally{await ui.cleanup()}
});

test("custom Email requires both server configurations and offers encrypted transports only",async()=>{
 const fields=["imapHost","imapPort","imapSecurity","smtpHost","smtpPort","smtpSecurity"].map(id=>({id,label:id}));
 const fixture:any={id:"email",name:"Email",source:"user",auth:{required:true,methods:[{id:"custom",type:"basic",default:true,label:"IMAP / SMTP"}]},endpoints:{email:{kind:"rest",adapter:"email"}},connection:{fields}};
 const ui=await setup(false,false,fixture);
 try {
  await ui.change(translate("plugins.emailAddress"),"user@example.org");await ui.change(translate("plugins.password"),"secret");
  const save=[...document.querySelectorAll("button")].find(el=>el.textContent?.trim()===translate("plugins.connectionConnect"))!;assert.ok(save.disabled);
  for(const [key,value]of Object.entries({emailIMAPHost:"imap.example.org",emailIMAPPort:"993",emailSMTPHost:"smtp.example.org",emailSMTPPort:"587"}))await ui.change(translate(`plugins.${key}`,"en"),value);
  for(const [label,security]of [[`${translate("plugins.emailIMAPSecurity","en")}`,"TLS"],[`${translate("plugins.emailSMTPSecurity","en")}`,"STARTTLS"]]) {
   await act(async()=>{(document.querySelector(`[aria-label="${label}"]`) as HTMLButtonElement).click();await tick()});
   await act(async()=>{const options=[...document.querySelectorAll('[role="option"]')];assert.deepEqual(options.map(el=>el.textContent),["TLS","STARTTLS"]);(options.find(el=>el.textContent===security) as HTMLElement).click();await tick()});
  }
  await ui.click(translate("plugins.connectionConnect"));assert.equal(ui.calls[0].body.fields.imapSecurity,"tls");assert.equal(ui.calls[0].body.fields.smtpSecurity,"starttls");
 }finally{await ui.cleanup()}
});


test("Email connection fields and hints follow all supported interface languages",async()=>{
 const fields=[
  ["imapHost","emailIMAPHost"],["imapPort","emailIMAPPort"],["imapSecurity","emailIMAPSecurity"],
  ["smtpHost","emailSMTPHost"],["smtpPort","emailSMTPPort"],["smtpSecurity","emailSMTPSecurity"],
  ["imapUsername","emailIMAPUsername"],["smtpUsername","emailSMTPUsername"],["smtpPassword","emailSMTPPassword"],
 ];
 for(const method of ["icloud","gmail","custom"]) {
  const fixture:any={id:"email",name:"Email",source:"user",auth:{required:true,methods:[{id:method,type:"basic",default:true,label:method}]},endpoints:{email:{kind:"rest",adapter:"email"}},connection:{fields:fields.map(([id])=>({id,label:`Untranslated ${id}`,description:id.endsWith("Username")||id==="smtpPassword" ? "Untranslated optional field hint" : undefined,secret:id==="smtpPassword"}))}};
  const ui=await setup(false,false,fixture);
  try {
   if(method==="custom")await ui.click(translate("plugins.connectionAdvanced"));
   for(const locale of ["en","zh-CN","zh-TW","ja","ko","es","de","fr"]) {
    await act(async()=>{setLocale(locale);await tick()});
    const dialog=document.querySelector('[role="dialog"]')!;
    assert.equal(document.getElementById(dialog.getAttribute("aria-labelledby")!)?.textContent,translate("plugins.connectionAddTitle",{name:translate("plugins.emailName",locale)},locale));
    for(const [id,key] of fields) {
     const label=translate(`plugins.${key}`,locale);
     const labels=[...dialog.querySelectorAll("label")].map(node=>node.textContent?.replace(" *",""));
     assert.equal(labels.includes(label),method==="custom",`${method}/${locale}/${id}`);
    }
    assert.equal(dialog.textContent?.includes(translate("plugins.emailLoginHint",locale)),method==="custom");
    assert.equal(dialog.textContent?.includes(translate("plugins.emailSMTPPasswordHint",locale)),method==="custom");
    assert.ok(!dialog.textContent?.includes("Untranslated optional field hint"),"native email hints use the interface language");
   }
  } finally {await ui.cleanup()}
 }
});


test("switching to a known Email provider clears custom login and password overrides",async()=>{
 const fixture:any={id:"email",name:"Email",source:"user",auth:{required:true,methods:[{id:"icloud",type:"basic",label:"iCloud"},{id:"custom",type:"basic",default:true,label:"IMAP / SMTP"}]},endpoints:{email:{kind:"rest",adapter:"email"}},connection:{fields:[{id:"imapUsername"},{id:"smtpUsername"},{id:"smtpPassword",secret:true}]}};
 const ui=await setup(false,false,fixture);
 try {
  await ui.click(translate("plugins.connectionAdvanced"));
  await ui.change(translate("plugins.emailIMAPUsername","en"),"custom-login");
  await ui.change(translate("plugins.emailSMTPUsername","en"),"custom-smtp");
  await ui.change(translate("plugins.emailSMTPPassword","en"),"custom-secret");
  await act(async()=>{(document.querySelector('[role="combobox"]') as HTMLButtonElement).click();await tick()});
  await act(async()=>{([...document.querySelectorAll('[role="option"]')].find(el=>el.textContent==="iCloud") as HTMLElement).click();await tick()});
  assert.equal(document.querySelectorAll("fieldset input").length,2);
  await ui.change(translate("plugins.emailAddress"),"user@icloud.com");await ui.change(translate("plugins.emailAppPassword"),"app-password");await ui.click(translate("plugins.connectionConnect"));
  assert.equal(ui.calls[0].body.authMethodID,"icloud");
  for(const id of ["imapUsername","smtpUsername","smtpPassword"])assert.ok(!ui.calls[0].body.fields[id],`custom ${id} must not override preset defaults`);
 }finally{await ui.cleanup()}
});


test("new basic connections require both credentials, use account names and preserve inputs on failure",async()=>{
 const fixture:any={id:"generic",name:"Generic",source:"user",auth:{required:true,methods:[{id:"basic",type:"basic"}]},endpoints:{api:{kind:"rest",url:"https://fixture.test"}}};
 const ui=await setup(false,false,fixture);
 try {
  assert.ok(!ui.input(translate("plugins.connectionName")));
  await ui.change(translate("plugins.username"),"tester");assert.ok([...document.querySelectorAll("button")].find(el=>el.textContent===translate("plugins.connectionConnect"))?.disabled);
  await ui.change(translate("plugins.password"),"private-value");ui.setFailure({status:400,body:{error:"bad_request",detail:"untrusted upstream private-value"}});await ui.click(translate("plugins.connectionConnect"));
  assert.equal(ui.input(translate("plugins.username")).value,"tester");assert.equal(ui.input(translate("plugins.password")).value,"private-value");
  assert.equal(document.querySelector('[role="alert"]')?.textContent,translate("plugins.connectionSaveFailed","en"));
  assert.ok(!document.querySelector('[role="alert"]')?.textContent?.includes("private-value"));
  ui.setFailure({status:503,body:{error:"credential_storage_unavailable",detail:"Native bridge is unavailable"}});await ui.click(translate("plugins.connectionConnect"));
  assert.equal(document.querySelector('[role="alert"]')?.textContent,translate("plugins.credentialStorageUnavailable","en"));
  await act(async()=>{setLocale("zh-CN");await tick()});
  assert.equal(ui.input(translate("plugins.password","zh-CN")).value,"private-value","language changes preserve the draft");
  ui.setFailure(null);await ui.click(translate("plugins.connectionConnect","zh-CN"));assert.equal(ui.calls[2].body.name,"Generic · tester");
 }finally{await ui.cleanup()}
});

test("mail errors identify the failing service without discarding credentials",async()=>{
 const fixture:any={id:"email",name:"Email",source:"user",auth:{required:true,methods:[{id:"qq",type:"basic",default:true,label:"QQ Mail"}]},endpoints:{email:{kind:"rest",adapter:"email"}}};
 const ui=await setup(false,false,fixture);
 try {
  await ui.change(translate("plugins.emailAddress"),"user@qq.com");await ui.change(translate("plugins.emailAuthorizationCode","en"),"authorization-code");
  ui.setFailure({status:400,body:{error:"bad_request",detail:"email_smtp_auth_failed"}});await ui.click(translate("plugins.connectionConnect"));
  assert.equal(document.querySelector('[role="alert"]')?.textContent,translate("plugins.connectionSMTPAuthFailed","en"));
  assert.equal(ui.input(translate("plugins.emailAddress")).value,"user@qq.com");assert.equal(ui.input(translate("plugins.emailAuthorizationCode","en")).value,"authorization-code");
  assert.equal(ui.calls[0].body.name,"QQ Mail · user@qq.com");
 }finally{await ui.cleanup()}
});

test("token connections keep optional settings in advanced and retain their declared defaults",async()=>{
 const fixture:any={id:"token-service",name:"Token Service",source:"user",auth:{required:true,methods:[{id:"token",type:"token",prefix:"Private"}]},endpoints:{api:{kind:"rest",url:"https://fixture.test"}},connection:{fields:[{id:"region",label:"Region"}]}};
 const ui=await setup(false,false,fixture);
 try {
  assert.ok(!ui.input("Region"));assert.ok(!ui.input(translate("plugins.connectionName")));await ui.change(translate("plugins.token"),"private-value");await ui.click(translate("plugins.connectionConnect"));
  assert.equal(ui.calls[0].body.prefix,"Private");assert.equal(ui.calls[0].body.name,"Token Service");
 }finally{await ui.cleanup()}
});

test("OAuth connections open authorization using an automatic name",async()=>{
 const fixture:any={id:"oauth-service",name:"OAuth Service",source:"user",auth:{required:true,methods:[{id:"oauth",type:"oauth2",provider:"fixture"}]},endpoints:{api:{kind:"rest",url:"https://fixture.test"}}};
 const originalOpen=window.open;const opened:string[]=[];window.open=((url:any)=>{opened.push(String(url));return null}) as typeof window.open;
 const ui=await setup(false,false,fixture);
 try {
  assert.ok(!ui.input(translate("plugins.connectionName")));await ui.click(translate("plugins.authorizeConnection","en"));
  assert.deepEqual(opened,["https://authorization.example.test/start"]);assert.equal(ui.calls[0].body.connectionName,"OAuth Service");assert.ok(!document.querySelector('[role="dialog"]'));
 }finally{await ui.cleanup();window.open=originalOpen}
});

test("certificate exceptions follow their server address and session credentials never create empty advanced settings",async()=>{
 const fixture:any=structuredClone(plugin);fixture.id="synology";fixture.name="Synology NAS";fixture.connection.fields.push({id:"synotoken",label:"SynoToken",secret:true});
 const ui=await setup(false,false,fixture);
 try {
  assert.ok(![...document.querySelectorAll("button")].some(el=>el.textContent===translate("plugins.connectionAdvanced")));
  const address=ui.input(translate("plugins.connectionServerAddress","en"));
  const field=address.parentElement!;
  assert.ok(field.parentElement?.querySelector('[role="switch"]'),"certificate option belongs to the address block");
  await ui.change(translate("plugins.connectionServerAddress"),"http://private.test/api");assert.ok(!document.querySelector('[role="switch"]'));
  assert.ok(![...document.querySelectorAll("button")].some(el=>el.textContent===translate("plugins.connectionAdvanced")));
  await act(async()=>{setLocale("zh-CN");await tick()});
  assert.ok(ui.input(translate("plugins.username","zh-CN")));assert.ok(ui.input(translate("plugins.password","zh-CN")));
  assert.equal(ui.input(translate("plugins.connectionServerAddress","zh-CN")).value,"http://private.test/api");
 }finally{await ui.cleanup()}
});
