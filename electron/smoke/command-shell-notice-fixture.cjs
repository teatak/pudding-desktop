module.exports = `
import React,{useState} from 'react';
import {createRoot} from 'react-dom/client';
import {QueryClient,QueryClientProvider} from '@tanstack/react-query';
import {createRootRoute,createRoute,createRouter,createMemoryHistory,RouterProvider} from '@tanstack/react-router';
import {Composer} from '/src/components/Composer.tsx';
import {TranscriptTurn} from '/src/components/transcript/TranscriptTurn.tsx';
import {useTranscriptData} from '/src/components/transcript/useTranscriptData.ts';
import {TooltipProvider} from '/src/components/ui/tooltip.tsx';
import {ClientCapabilitiesContext,desktopCapabilities} from '/src/lib/clientCapabilities.tsx';
import {useOverlayStore} from '/src/state/overlayStore.ts';
import {useCommandShellStore} from '/src/state/commandShellStore.ts';
import {queryKeys} from '/src/api/queryKeys.ts';
import {setLocale} from '/src/i18n/index.ts';
import '/src/styles.css';
setLocale('zh-CN');
document.documentElement.dataset.shell='electron-windows';
const h=React.createElement,id='shell-fixture',at='2026-10-11T00:00:00Z';
const client=new QueryClient({defaultOptions:{queries:{enabled:false,retry:false,staleTime:Infinity},mutations:{retry:false}}});
let state='missing',turns=[],installResult={method:'winget'};
window.fixture={shellQueries:0,installCalls:0,submitted:0};
window.puddingElectronDesktop={installPowerShell:async()=>{window.fixture.installCalls++;return installResult}};
window.fetch=async(url,options={})=>{
 const p=String(url).split('?')[0];let body;
 if(p==='/tools/command-shell'){window.fixture.shellQueries++;body={state}}
 else if(p.endsWith('/turns'))body={turns,hasMore:false};
 else if(p.endsWith('/submit')){window.fixture.submitted++;body={turnID:'unexpected'}}
 else body={approvals:[],queuedInputs:[],providers:[],plugins:[],skills:[],items:[],settings:{},processes:[]};
 return new Response(JSON.stringify(body),{status:200,headers:{'Content-Type':'application/json'}});
};
const canonical=()=>client.setQueryData(queryKeys.turns(id),{pages:[{turns,hasMore:false}],pageParams:[undefined]});
canonical();
for(const [key,value] of [[queryKeys.queuedInputs(id),{queuedInputs:[]}],[queryKeys.approvals(id),{approvals:[]}],[queryKeys.providers(),{providers:[]}],[queryKeys.plugins(),{plugins:[]}],[queryKeys.skills(),{skills:[]}]])client.setQueryData(key,value);
Object.assign(window.fixture,{
 async runtime(value){state=value;await client.fetchQuery({queryKey:queryKeys.commandShell(),queryFn:()=>Promise.resolve({state}),staleTime:0})},
 shell(value){document.documentElement.dataset.shell=value;window.fixture.rerender(x=>x+1)},
 failure(){
  const content=JSON.stringify({ok:false,reason:'shell_unavailable',detail:'PowerShell 7 is required'});
  const msg=(mid,role,parts)=>({id:mid,sessionID:id,turnID:'failed-turn',role,parts,createdAt:at});
  turns=[{id:'failed-turn',sessionID:id,clientMessageID:'input',status:'completed',createdAt:at,updatedAt:at,messages:[
   msg('user','user',[{type:'text',text:'执行一个命令'}]),
   msg('call','assistant',[{type:'tool_use',id:'command',name:'builtin_command_run',args:{command:'Write-Output hello'}}]),
   msg('result','tool',[{type:'tool_result',id:'command',name:'builtin_command_run',ok:false,content}])]}];canonical();
 },
 clear(){turns=[];canonical();client.removeQueries({queryKey:queryKeys.commandShell()});useCommandShellStore.setState({install:undefined})},
 install(value){installResult=value},
 installed(){state='installed'},
 missing(){state='missing'},
 liveFailure(){useOverlayStore.getState().applyEvent({kind:'turn.started',sessionID:id,turnID:'live-turn',seq:1,clientMessageID:'live-input',userMessageID:'live-user'});useOverlayStore.getState().applyEvent({kind:'turn.tool',sessionID:id,turnID:'live-turn',callID:'live-command',name:'builtin_command_run',phase:'error',ok:false,content:JSON.stringify({reason:'shell_unavailable',ok:false})})}
});
function Fixture(){
 const [mode,setMode]=useState('chat'),[,rerender]=useState(0);window.fixture.mode=setMode;window.fixture.rerender=rerender;
 const {transcript}=useTranscriptData({token:'fixture-token',sessionID:id,sessionRunning:false});
 return h('main',{className:'pudding-chat-pane bg-background',style:{height:'100vh',display:'flex',flexDirection:'column',paddingTop:24}},
  h('div',{id:'transcript',style:{flex:1,overflow:'auto',padding:'0 24px'}},transcript.turnVMs.map(turn=>h(TranscriptTurn,{key:turn.key,turn,sessionID:id,token:'fixture-token'}))),
  h(Composer,{session:{id,title:'PowerShell 提示验收',provider:'',model:'',activeMode:mode,running:false},token:'fixture-token'}));
}
const root=createRootRoute(),index=createRoute({getParentRoute:()=>root,path:'/',component:Fixture});
const router=createRouter({routeTree:root.addChildren([index]),history:createMemoryHistory({initialEntries:['/']})});
createRoot(document.getElementById('root')).render(h(QueryClientProvider,{client},h(ClientCapabilitiesContext.Provider,{value:{...desktopCapabilities,voice:false}},h(TooltipProvider,null,h(RouterProvider,{router})))));
`;
