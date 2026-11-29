// Frozen SDK 1 before binary exports. Used to test source and runtime compatibility.
// Keep this fixture unchanged when the current SDK grows.
// Source bundled into the untrusted page. It has no Electron or daemon access.
const { formatWidgetValidationError } = require('../../widget-validation.cjs');
const sdkSource = `
import { useEffect, useSyncExternalStore } from 'react';
import { toJSONSchema } from 'zod';
import { useQuery as useTanstackQuery, useMutation, useQueryClient } from '@tanstack/react-query';
const storageListeners=new Set();
const changedStorage=()=>{for(const listener of storageListeners)listener()};
const subscribeStorage=listener=>{storageListeners.add(listener);return()=>storageListeners.delete(listener)};
const stateListeners=new Set();
const bootstrapNode=document.getElementById('pudding-page-bootstrap');
const bootstrap=JSON.parse(bootstrapNode.textContent);
bootstrapNode.remove();
let currentLocale=bootstrap.locale;
document.documentElement.lang=currentLocale;
const localeListeners=new Set();
const locale={read:()=>currentLocale,subscribe:listener=>{localeListeners.add(listener);return()=>localeListeners.delete(listener)}};
const formatWidgetValidationError=${formatWidgetValidationError.toString()};
function updateLocale(value){if(currentLocale===value)return;currentLocale=value;document.documentElement.lang=value;for(const listener of localeListeners)listener()}
let currentState=freezeJSON(bootstrap.state);
function freezeJSON(value){if(value&&typeof value==='object'){for(const child of Object.values(value))freezeJSON(child);Object.freeze(value)}return value}
const state={
  read:()=>currentState,
  write:async ({expectedVersion,data})=>{
    if(expectedVersion!==currentState.version)throw Object.assign(new Error('Page state changed; read it again'),{code:'widget_state_conflict'});
    if(!data||typeof data!=='object'||Array.isArray(data))throw new Error('Page state must be a JSON object');
    const next=JSON.parse(JSON.stringify(data));
    if(!next||typeof next!=='object'||Array.isArray(next))throw new Error('Page state must be a JSON object');
    currentState=freezeJSON(await call('stateWrite',undefined,{expectedVersion,data:next}));
    for(const listener of stateListeners)listener();
    return currentState;
  },
  subscribe:listener=>{stateListeners.add(listener);return()=>stateListeners.delete(listener)},
};
// Optional interfaces are declared by the author; the host never interprets business actions.
let currentRun=bootstrap.run?freezeJSON(bootstrap.run):null;
let resumeHandler;
const runListeners=new Set();
let currentInput=null;
const inputWork=new Set();
function updateRun(run){currentRun=run?freezeJSON(run):null;for(const listener of runListeners)listener()}
function humanContext(){const person=currentRun?.participants.find(p=>p.kind==='human');return Object.freeze({callID:crypto.randomUUID(),signal:new AbortController().signal,actor:person?Object.freeze({runID:currentRun.id,participantID:person.id}):undefined})}
const interaction={
  read:()=>currentRun,
  onResume:handler=>{if(resumeHandler)throw new Error("A resume handler is already registered");resumeHandler=handler;return()=>{if(resumeHandler===handler)resumeHandler=undefined}},
  subscribe:listener=>{runListeners.add(listener);return()=>runListeners.delete(listener)},
  candidates:()=>call('interactionCandidates',undefined,{}),
  connect:params=>call('interactionConnect',undefined,params),
  pause:()=>call('interactionControl',undefined,{action:'pause'}),
  resume:()=>call('interactionControl',undefined,{action:'resume'}),
  disconnect:()=>call('interactionControl',undefined,{action:'stop'}),
  notify:notification=>call('interactionNotify',undefined,{notification,stateVersion:currentState.version}),
  setRequests:requests=>call('interactionRequests',undefined,{requests}),
  // Wrap asynchronous DOM handlers so the host holds the actor until the
  // business operation settles. Interface handlers already have this scope.
  handle:handler=>{
    const context=currentInput?.context||humanContext();
    const work=Promise.resolve().then(()=>handler(context));
    if(currentInput){inputWork.add(work);work.then(()=>inputWork.delete(work),()=>inputWork.delete(work))}
    return work;
  },
};
const interfaces = new Map();
const invocations = new Map();
function defineInterface(definition) {
  const {name,description,input,run} = definition;
  if(!/^[a-zA-Z][a-zA-Z0-9_]{0,63}$/.test(name)||!description||description.length>2000||typeof run!=='function')throw new Error('Invalid widget interface');
  if(interfaces.has(name))throw new Error('Duplicate widget interface: '+name);
  if(interfaces.size>=64)throw new Error('Too many widget interfaces');
  const inputSchema=toJSONSchema(input,{io:'input'});
  if(inputSchema.type!=='object')throw new Error('Widget interface input must be an object schema');
  if(JSON.stringify(inputSchema).length>16000)throw new Error('Widget interface schema is too large');
  const entry={name,description,inputSchema,input,run};
  interfaces.set(name,entry);
  return()=>{if(interfaces.get(name)===entry)interfaces.delete(name)};
}
async function interact(message) {
  const controller=new AbortController();
  let validationSchema;
  invocations.set(message.id,controller);
  try {
    if(!runtimeVisible&&!currentRun)throw new Error('Widget is hidden');
    if(currentRun&&currentRun.status!=='running'&&message.action!=='resume')throw new Error('Widget interaction is paused');
    let data;
    if(message.action==='resume'){data=resumeHandler?(await resumeHandler())??null:null}
    else if(message.action==='describe') {
      await new Promise(resolve=>requestAnimationFrame(()=>requestAnimationFrame(resolve)));
      data={stateVersion:currentState.version,interfaces:[...interfaces.values()].map(({name,description,inputSchema})=>({name,description,inputSchema}))};
     } else if(message.action==='beginInput') {
      if(currentInput)throw new Error('Widget input already running');
      const inputController=new AbortController();
      currentInput={controller:inputController,context:Object.freeze({sessionID:message.sessionID,actor:message.actor?freezeJSON(message.actor):undefined,callID:message.id,signal:inputController.signal})};
      data={ready:true};
    } else if(message.action==='endInput') {
      try {await new Promise(resolve=>requestAnimationFrame(()=>requestAnimationFrame(resolve)));await Promise.all([...inputWork]);data={stateVersion:currentState.version}}
      finally {currentInput=null;inputWork.clear()}
    } else if(message.action==='invoke') {
      if(message.expectedStateVersion!==currentState.version){
        port.postMessage({type:'interactionResult',id:message.id,error:{code:'widget_state_conflict',message:'Page state changed. This invocation was rejected before the interface ran; no action was performed. Read the current state through a suitable interface or page observation, check your own participant identity and outcome, then decide whether another action is needed. Do not treat changes made by another participant as your own success.',executed:false,expectedStateVersion:message.expectedStateVersion,actualStateVersion:currentState.version}});
        return;
      }
      const entry=interfaces.get(message.name);
      if(!entry)throw new Error('Unknown widget interface');
      validationSchema=entry.inputSchema;
      const input=entry.input.parse(message.input);
      const result=await entry.run(input,Object.freeze({sessionID:message.sessionID,callID:message.id,actor:message.actor?freezeJSON(message.actor):undefined,signal:controller.signal}));
      data={result:result??null,stateVersion:currentState.version};
    } else throw new Error('Unknown widget interaction');
    const serialized=JSON.stringify(data);
    if(serialized.length>256*1024)throw new Error('Widget interaction result is too large');
    if(!controller.signal.aborted)port.postMessage({type:'interactionResult',id:message.id,data:JSON.parse(serialized)});
  } catch(error) {
    if(!controller.signal.aborted)port.postMessage({type:'interactionResult',id:message.id,error:{code:'widget_interaction_failed',message:formatWidgetValidationError(error,validationSchema,message.input,currentLocale)??String(error.message||error).slice(0,2000)}});
  } finally {invocations.delete(message.id)}
}
let port;
let runtimeVisible=true;
const visibilityListeners=new Set();
const subscribeVisibility=listener=>{visibilityListeners.add(listener);return()=>visibilityListeners.delete(listener)};
const getVisibility=()=>runtimeVisible;
function setRuntimeVisible(visible){if(runtimeVisible===visible)return;runtimeVisible=visible;for(const listener of visibilityListeners)listener()}
const runtimeErrors=[];
let lastRuntimeError='',pendingRuntimeError='';
const flushRuntimeError=()=>{if(port&&pendingRuntimeError){port.postMessage({type:'runtimeError',message:pendingRuntimeError});pendingRuntimeError=''}};
export function reportRuntimeError(error){
  let text;
  try{text=typeof error?.stack==='string'?error.stack:String(error)}catch{text='Unknown runtime error'}
  if(!text)text='Unknown runtime error';
  // Bound the transport independently from the compact inspector's history.
  if(text.length>64000)text=text.slice(0,63930)+String.fromCharCode(10)+'[Truncated: runtime error exceeds 64,000 characters.]';
  if(text===lastRuntimeError)return;
  lastRuntimeError=text;pendingRuntimeError=text;
  runtimeErrors.push(text.slice(0,2000));if(runtimeErrors.length>20)runtimeErrors.shift();
  Promise.resolve().then(flushRuntimeError);
}
addEventListener('error',e=>reportRuntimeError(e.error||e.message));
addEventListener('unhandledrejection',e=>reportRuntimeError(e.reason));
let readyResolve;
const ready = new Promise(resolve => { readyResolve = resolve; });
const pending = new Map();
addEventListener('message', event => {
  if (event.source !== window || event.data?.type !== 'pudding-widget-connect' || !event.ports[0] || port) return;
  setRuntimeVisible(event.data.visible !== false);
  port = event.ports[0];
  port.onmessage = async event => {
    const message = event.data;
    if(message?.type==='locale'){updateLocale(message.locale);return}
    if(message?.type==='runContext'){updateRun(message.run);return}
    if(message?.type==='cancelInput'){currentInput?.controller.abort();currentInput=null;inputWork.clear();return}
    if(message?.type==='interaction'){void interact(message);return}
    if(message?.type==='cancelInteraction'){invocations.get(message.id)?.abort();return}
    if(message?.type==='storageChanged'){changedStorage();return}
    if(message?.type==='visibility'){setRuntimeVisible(message.visible===true);return}
    if(message?.type==='inspect'){
      // The generated entry commits React before connecting the port. Wait for
      // assets here; native capturePage requests the paint, including hidden guests.
      // Animation frames can be throttled in the background and are not readiness.
      await document.fonts.ready;
      await Promise.allSettled([...document.images].map(image=>image.decode()));
      const controls=[...document.querySelectorAll('button,input,select,textarea,a,[role]')].slice(0,100).map(el=>({role:el.getAttribute('role')||el.tagName.toLowerCase(),name:(el.getAttribute('aria-label')||el.textContent||'').slice(0,200)}));
      const root=document.documentElement;
      const layout={viewportWidth:root.clientWidth,viewportHeight:root.clientHeight,documentWidth:root.scrollWidth,horizontalOverflow:root.scrollWidth>root.clientWidth+2};
      port.postMessage({type:'inspection',id:message.id,text:document.body.innerText.slice(0,12000),controls,errors:runtimeErrors,layout});return;
    }
    const item = pending.get(message?.id);
    if (!item) return;
    pending.delete(message.id);
    if(message.error){const error=new Error(message.error.message||message.error.code);error.code=message.error.code;error.retryAfterMS=message.error.retryAfterMS;error.observedAt=Date.now();item.reject(error)}else item.resolve(message.data);
  };
  port.start(); flushRuntimeError(); readyResolve();
});
async function call(method, operationID, params, options) {
  await ready;
  if (options?.signal?.aborted) throw new DOMException('Aborted', 'AbortError');
  const id = crypto.randomUUID();
  return new Promise((resolve, reject) => {
    const abort = () => { pending.delete(id); cleanup();port.postMessage({id,method:'cancel'}); reject(new DOMException('Aborted','AbortError')); };
    const timer=setTimeout(()=>{pending.delete(id);port.postMessage({id,method:'cancel'});cleanup();reject(new Error('Widget request timed out'));},method==='query'?20000:300000);
    const cleanup = () => {clearTimeout(timer);options?.signal?.removeEventListener('abort', abort)};
    pending.set(id, {resolve: value => {cleanup();resolve(value)}, reject: error => {cleanup();reject(error)}});
    options?.signal?.addEventListener('abort', abort, {once:true});
    port.postMessage({id,method,operationID,params});
  });
}
export const pudding = {
  state, defineInterface, interaction, locale,
  storage: {
    read: options => call('storageRead', undefined, {}, options),
    write: params => call('storageWrite', undefined, params),
    subscribe: subscribeStorage,
  },
  exportFile: params => call("exportFile", undefined, params),
  query: (operationID, params = {}, options) => call('query', operationID, params, options),
  action: (operationID, params = {}) => call('action', operationID, params),
  requestAgent: params => call('requestAgent', undefined, params),
  links:{list:()=>call('linksList',undefined,{}),create:params=>call('linksCreate',undefined,params),remove:linkID=>call('linksRemove',undefined,{linkID})},
};
export function useWidgetLocale(){return useSyncExternalStore(locale.subscribe,locale.read)}
export function useWidgetInteraction(){return useSyncExternalStore(interaction.subscribe,interaction.read)}
export function useWidgetState() {
  return useSyncExternalStore(state.subscribe, state.read);
}
export function useStorage() {
  const visible=useSyncExternalStore(subscribeVisibility,getVisibility);
  const client=useQueryClient();
  useEffect(()=>subscribeStorage(()=>{void client.invalidateQueries({queryKey:['pudding-storage']})}),[client]);
  return useTanstackQuery({queryKey:['pudding-storage'],queryFn:({signal})=>pudding.storage.read({signal}),
    enabled:visible,retry:false,staleTime:0,refetchOnMount:'always',refetchOnWindowFocus:true,
    refetchInterval:visible?5000:false});
}
export function useQuery(operationID, params = {}, options = {}) {
  const visible=useSyncExternalStore(subscribeVisibility,getVisibility);
  return useTanstackQuery({queryKey:[operationID, params], queryFn:({signal})=>pudding.query(operationID,params,{signal}),
    enabled: options.enabled !== false && visible, retry:false, staleTime:Infinity,
    refetchOnMount:false, refetchOnWindowFocus:false, refetchOnReconnect:false});
}
export function useAction(operationID) {
  return useMutation({mutationFn: params => pudding.action(operationID, params)});
}
`;

const sdkTypes = `
declare module '@pudding/widget' {
  import type { ZodType } from 'zod';
  import type { UseQueryResult, UseMutationResult } from '@tanstack/react-query';
  export interface QueryResult<T = unknown> { data:T; fetchedAt:string; requestID:string; revisionHash:string; bindingVersion:number; }
  export interface EntityInput {source:string;entityType:string;entityID:string}
  export interface EntityRef {pluginID:string;connectionID:string;entityType:string;entityID:string}
  export interface Link {id:string;itemID:string;left:EntityRef;right:EntityRef;createdAt:string}
  export type JSONValue = null | boolean | number | string | JSONValue[] | {[key:string]:JSONValue};
  export interface DataSnapshot {readonly version:number;readonly data:Readonly<Record<string,JSONValue>>}
  export interface DataWrite {expectedVersion:number;data:Record<string,JSONValue>}
  export interface WidgetActor {readonly runID:string;readonly participantID:string;readonly notificationID?:string}
  export interface InteractionContext {readonly sessionID?:string;readonly actor?:WidgetActor;readonly callID:string;readonly signal:AbortSignal}
  export interface Notification {id:string;audience:{kind:'all'}|{kind:'selected';participantIDs:string[]};delivery:'inform'|'request-action';topic:string;message:string;summary?:string;data?:JSONValue}
  export interface RequestKey {notificationID:string;participantID:string}
  export interface SessionCandidate {id:string;name:string;participantID?:string;model:{id:string;name:string;icon:string}}
  export interface WidgetRun {id:string;itemID:string;targetID:string;status:'running'|'paused'|'stopped';participants:readonly {id:string;name:string;kind:'session'|'human'}[];receipts:readonly (Notification & {actor?:string;seq:number;stateVersion:number;deliveries:readonly {participantID:string;status:string;attempt:number;active:boolean;messageID?:string;turnID?:string;error?:string}[]})[]}
  export type Locale = "zh-CN" | "zh-TW" | "en";
  export const pudding: {
    locale:{read():Locale;subscribe(listener:()=>void):()=>void};
    interaction:{read():WidgetRun|null;subscribe(listener:()=>void):()=>void;onResume(handler:()=>void|Promise<void>):()=>void;candidates():Promise<{sessions:SessionCandidate[];preferredSessionIDs:string[];connectedSessionIDs:string[]|null;maxSessions:number}>;connect(input:{sessionIDs:string[]}):Promise<WidgetRun>;pause():Promise<WidgetRun>;resume():Promise<WidgetRun>;disconnect():Promise<null>;notify(notification:Notification):Promise<WidgetRun>;setRequests(requests:RequestKey[]):Promise<WidgetRun>;handle<T>(handler:(context:InteractionContext)=>T|Promise<T>):Promise<T>};
    defineInterface<T>(definition:{name:string;description:string;input:ZodType<T>;run(input:T,context:InteractionContext):unknown|Promise<unknown>}):()=>void;
    state:{read():DataSnapshot;write(input:DataWrite):Promise<DataSnapshot>;subscribe(listener:()=>void):()=>void};
    storage:{read(options?:{signal?:AbortSignal}):Promise<DataSnapshot>;write(input:DataWrite):Promise<DataSnapshot>;subscribe(listener:()=>void):()=>void};
    exportFile(params:{filename:string;content:string}):Promise<{saved:boolean}>;
    links:{list():Promise<{links:Link[]}>;create(params:{left:EntityInput;right:EntityInput}):Promise<{links:Link[]}>;remove(linkID:string):Promise<{links:Link[]}>};
    query<T = unknown>(operationID:string, params?:Record<string,unknown>, options?:{signal?:AbortSignal}):Promise<QueryResult<T>>;
    action(operationID:string, params?:Record<string,unknown>):Promise<unknown>;
    requestAgent(params:{prompt:string; context?:unknown}):Promise<unknown>;
  };
  export function useWidgetLocale():Locale;
  export function useWidgetInteraction():WidgetRun|null;
  export function useWidgetState():DataSnapshot;
  export function useStorage():UseQueryResult<DataSnapshot,Error>;
  export function useQuery<T = unknown>(operationID:string, params?:Record<string,unknown>, options?:{enabled?:boolean; /** Ignored. Schedule refetch() in widget code instead. */ refreshMS?:number}):UseQueryResult<QueryResult<T>,Error>;
  export function useAction(operationID:string):UseMutationResult<unknown,Error,Record<string,unknown>>;
}
`;

module.exports = { sdkSource, sdkTypes };
