// Source bundled into the untrusted page. It has no Electron or daemon access.
const { validateModelOutput } = require('./widget-model-output.cjs');
const localeRegistry = require('./locales.json');
const { formatWidgetValidationError } = require('./widget-validation.cjs');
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
const validateModelOutput=${validateModelOutput.toString()};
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
const candidateListeners=new Set();
let currentInput=null;
const inputWork=new Set();
function updateRun(run){currentRun=run?freezeJSON(run):null;for(const listener of runListeners)listener()}
function humanContext(){const person=currentRun?.participants.find(p=>p.kind==='human');return Object.freeze({callID:crypto.randomUUID(),signal:new AbortController().signal,actor:person?Object.freeze({runID:currentRun.id,participantID:person.id}):undefined})}
const interaction={
  read:()=>currentRun,
  onResume:handler=>{if(resumeHandler)throw new Error("A resume handler is already registered");resumeHandler=handler;return()=>{if(resumeHandler===handler)resumeHandler=undefined}},
  subscribe:listener=>{runListeners.add(listener);return()=>runListeners.delete(listener)},
  candidates:()=>call('interactionCandidates',undefined,{}),
  onCandidatesChanged:listener=>{candidateListeners.add(listener);return()=>candidateListeners.delete(listener)},
  removeCandidate:input=>call('interactionRemoveCandidate',undefined,input),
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
let widgetInstructions = '';
function setInstructions(instructions) {
  if(typeof instructions!=='string'||instructions.length>12000)throw new Error('Widget instructions must be a string of at most 12000 characters');
  widgetInstructions=instructions;
}
function defineInterface(definition) {
  const {name,description,input,run,modelOutput} = definition;
  if(modelOutput!==undefined)validateModelOutput(modelOutput);
  if(!/^[a-zA-Z][a-zA-Z0-9_]{0,63}$/.test(name)||!description||description.length>2000||typeof run!=='function')throw new Error('Invalid widget interface');
  if(interfaces.has(name))throw new Error('Duplicate widget interface: '+name);
  if(interfaces.size>=64)throw new Error('Too many widget interfaces');
  const inputSchema=toJSONSchema(input,{io:'input'});
  if(inputSchema.type!=='object')throw new Error('Widget interface input must be an object schema');
  if(JSON.stringify(inputSchema).length>16000)throw new Error('Widget interface schema is too large');
  const entry={name,description,inputSchema,input,run,modelOutput:modelOutput===undefined?undefined:freezeJSON(JSON.parse(JSON.stringify(modelOutput)))};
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
      data={stateVersion:currentState.version,instructions:widgetInstructions,interfaces:[...interfaces.values()].map(({name,description,inputSchema,modelOutput})=>({name,description,inputSchema,...(modelOutput?{modelOutput}:{})}))};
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
      data={result:result??null,stateVersion:currentState.version,...(entry.modelOutput?{modelOutput:{...entry.modelOutput,textFields:entry.modelOutput.textFields.map(field=>({...field,...(field.each!==undefined?{each:"/result"+field.each}:{path:"/result"+field.path})}))}}:{})};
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
let queryRecoveryVersion=0;
const queryRecoveryListeners=new Set();
function waitForHost(check,listeners,signal){
  if(signal?.aborted)return Promise.reject(new DOMException('Aborted','AbortError'));
  if(check())return Promise.resolve();
  return new Promise((resolve,reject)=>{
    const cleanup=()=>{listeners.delete(changed);signal?.removeEventListener('abort',abort)};
    const changed=()=>{if(check()){cleanup();resolve()}};
    const abort=()=>{cleanup();reject(new DOMException('Aborted','AbortError'))};
    listeners.add(changed);signal?.addEventListener('abort',abort,{once:true});changed();
  });
}
const runtimeErrors=[];
let lastRuntimeError='',pendingRuntimeError='';
const flushRuntimeError=()=>{if(port&&pendingRuntimeError){port.postMessage({type:'runtimeError',message:pendingRuntimeError});pendingRuntimeError=''}};
function isClipboardPermissionDenied(error){
  const message=typeof error==='string'?error:String(error?.message||'');
  return /(?:^|:\\s*)permission_denied: clipboard\\.write$/.test(message)||
    (error?.name==='NotAllowedError'&&/^Failed to execute '(?:write|writeText)' on 'Clipboard': Write permission denied\\.$/.test(message));
}
export function reportRuntimeError(error){
  if(isClipboardPermissionDenied(error))return;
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
addEventListener('unhandledrejection',e=>{if(isClipboardPermissionDenied(e.reason)){e.preventDefault();return}reportRuntimeError(e.reason)});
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
    if(message?.type==='interactionCandidatesChanged'){for(const listener of candidateListeners)listener();return}
    if(message?.type==='cancelInput'){currentInput?.controller.abort();currentInput=null;inputWork.clear();return}
    if(message?.type==='interaction'){void interact(message);return}
    if(message?.type==='cancelInteraction'){invocations.get(message.id)?.abort();return}
    if(message?.type==='storageChanged'){changedStorage();return}
    if(message?.type==='visibility'){setRuntimeVisible(message.visible===true);return}
    if(message?.type==='retryQueries'){queryRecoveryVersion++;for(const listener of queryRecoveryListeners)listener();return}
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
    if(message?.type==='requestStatus'){if(message.status==='running')item.running();return}
    pending.delete(message.id);
    if(message.error){const error=new Error(message.error.message||message.error.code);error.code=message.error.code;error.hostHandled=message.error.hostHandled===true;error.retryAfterMS=message.error.retryAfterMS;error.observedAt=Date.now();item.reject(error)}else item.resolve(message.data);
  };
  port.start();
  if(bootstrap.capabilities?.requestQueue)port.postMessage({type:'requestQueueReady'});
  flushRuntimeError(); readyResolve();
});
async function call(method, operationID, params, options) {
  await ready;
  for(;;){
    // Read initialization may mount before the native viewport is shown. Waiting
    // here consumes neither host queue slots nor execution deadlines. Mutations
    // retain the host's visibility/confirmation guards and are never replayed.
    const read=['query','storageRead','linksList'].includes(method);
    const needsVisibility=()=>runtimeVisible||(method==='storageRead'&&currentRun);
    if(read&&!needsVisibility())await waitForHost(needsVisibility,visibilityListeners,options?.signal);
    const recoveryVersion=queryRecoveryVersion;
    try{return await dispatchCall(method,operationID,params,options)}catch(error){
      if(read&&error.code==='widget_hidden'){await waitForHost(()=>runtimeVisible,visibilityListeners,options?.signal);continue}
      if(method!=='query'||!error.hostHandled)throw error;
      await waitForHost(()=>queryRecoveryVersion!==recoveryVersion,queryRecoveryListeners,options?.signal);
    }
  }
}
function dispatchCall(method, operationID, params, options) {
  if (options?.signal?.aborted) throw new DOMException('Aborted', 'AbortError');
  const id = crypto.randomUUID();
  return new Promise((resolve, reject) => {
    const abort = () => { pending.delete(id); cleanup();port.postMessage({id,method:'cancel'}); reject(new DOMException('Aborted','AbortError')); };
    let timer;
    const armTimer = (duration, message) => {
      clearTimeout(timer);
      timer=setTimeout(()=>{pending.delete(id);port.postMessage({id,method:'cancel'});cleanup();reject(new Error(message));},duration);
    };
    const cleanup = () => {clearTimeout(timer);options?.signal?.removeEventListener('abort', abort)};
    const running = () => armTimer(method==='query'?20000:300000,'Widget request timed out');
    if(bootstrap.capabilities?.requestQueue)armTimer(60000,'Widget request queue timed out');
    else running();
    pending.set(id, {running,resolve: value => {cleanup();resolve(value)}, reject: error => {cleanup();reject(error)}});
    options?.signal?.addEventListener('abort', abort, {once:true});
    port.postMessage({id,method,operationID,params});
  });
}
export const pudding = {
  state, setInstructions, defineInterface, interaction, locale,
  clipboard: {writeText: text => globalThis.puddingClipboard.writeText(text)},
  notifications: {
    show: input => globalThis.puddingNotifications ? globalThis.puddingNotifications.show(input) : Promise.resolve({shown:false,reason:'unavailable'}),
    getPermission: () => globalThis.puddingNotifications ? globalThis.puddingNotifications.getPermission() : Promise.resolve('denied'),
    requestPermission: () => globalThis.puddingNotifications ? globalThis.puddingNotifications.requestPermission() : Promise.resolve('denied'),
  },
  capabilities: Object.freeze({binaryFileExport: bootstrap.capabilities?.binaryFileExport === true,systemNotifications:typeof globalThis.puddingNotifications?.show==='function'}),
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
  export interface ModelOutputSpec {version:1;textFields:Array<{path:string;title?:string;each?:string;optional?:boolean;overflow?:"excerpt"|"whole"}>}
  export type JSONValue = null | boolean | number | string | JSONValue[] | {[key:string]:JSONValue};
  export interface DataSnapshot {readonly version:number;readonly data:Readonly<Record<string,JSONValue>>}
  export interface DataWrite {expectedVersion:number;data:Record<string,JSONValue>}
  export interface WidgetActor {readonly runID:string;readonly participantID:string;readonly notificationID?:string}
  export interface InteractionContext {readonly sessionID?:string;readonly actor?:WidgetActor;readonly callID:string;readonly signal:AbortSignal}
  export interface Notification {modelOutput?:ModelOutputSpec;id:string;audience:{kind:'all'}|{kind:'selected';participantIDs:string[]};delivery:'inform'|'request-action';topic:string;message:string;summary?:string;data?:JSONValue}
  export interface RequestKey {notificationID:string;participantID:string}
  export interface SessionCandidate {id:string;name:string;participantID?:string;kind?:'session'|'external';connected?:boolean;model:{id:string;name:string;icon:string}}
  export interface WidgetRun {id:string;itemID:string;targetID:string;status:'running'|'paused'|'stopped';participants:readonly {id:string;name:string;kind:'session'|'external'|'human'}[];receipts:readonly (Notification & {actor?:string;seq:number;stateVersion:number;deliveries:readonly {participantID:string;status:string;attempt:number;active:boolean;messageID?:string;turnID?:string;error?:string}[]})[]}
  export type Locale = ${Object.keys(localeRegistry).map(locale => JSON.stringify(locale)).join(" | ")};
  export type NotificationPermission = 'prompt'|'granted'|'denied';
  export type SystemNotificationResult = {shown:true}|{shown:false;reason:'unavailable'|'closed'|'permission_denied'|'permission_required'|'rate_limited'|'delivery_failed'};
  export const pudding: {
    clipboard: {writeText(text:string):Promise<void>};
    notifications:{show(input:{title:string;body?:string;tag?:string}):Promise<SystemNotificationResult>;getPermission():Promise<NotificationPermission>;requestPermission():Promise<NotificationPermission>};
    readonly capabilities: Readonly<{binaryFileExport:boolean;systemNotifications:boolean}>;
    locale:{read():Locale;subscribe(listener:()=>void):()=>void};
    interaction:{read():WidgetRun|null;subscribe(listener:()=>void):()=>void;onResume(handler:()=>void|Promise<void>):()=>void;candidates():Promise<{sessions:SessionCandidate[];preferredSessionIDs:string[];connectedSessionIDs:string[]|null;maxSessions:number}>;onCandidatesChanged(listener:()=>void):()=>void;removeCandidate(input:{id:string}):Promise<null>;connect(input:{sessionIDs:string[]}):Promise<WidgetRun>;pause():Promise<WidgetRun>;resume():Promise<WidgetRun>;disconnect():Promise<null>;notify(notification:Notification):Promise<WidgetRun>;setRequests(requests:RequestKey[]):Promise<WidgetRun>;handle<T>(handler:(context:InteractionContext)=>T|Promise<T>):Promise<T>};
    /** Describe this widget's purpose, roles, rules and completion conditions; at most 12000 characters. Empty string clears it. */
    setInstructions(instructions:string):void;
    defineInterface<T>(definition:{name:string;description:string;input:ZodType<T>;modelOutput?:ModelOutputSpec;run(input:T,context:InteractionContext):unknown|Promise<unknown>}):()=>void;
    state:{read():DataSnapshot;write(input:DataWrite):Promise<DataSnapshot>;subscribe(listener:()=>void):()=>void};
    storage:{read(options?:{signal?:AbortSignal}):Promise<DataSnapshot>;write(input:DataWrite):Promise<DataSnapshot>;subscribe(listener:()=>void):()=>void};
    /** Opens a native save dialog. Binary base64 exports are limited to 8 MiB. */
    exportFile(params:{filename:string;content:string;encoding?:'utf8'|'base64'}):Promise<{saved:boolean}>;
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
