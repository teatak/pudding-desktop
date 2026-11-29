const test = require("node:test");
const assert = require("node:assert/strict");
const { compileWidget, validateFiles } = require("../widget-build.cjs");
function source(code) {
  return {
    revisionHash: "a".repeat(64),
    files: {
      "widget.json": JSON.stringify({
        schemaVersion: 1,
        sdkVersion: "1",
        entry: "src/App.tsx",
        sources: {},
        operations: {},
      }),
      "src/App.tsx": code,
    },
  };
}
test("compile generated TSX, SDK and host HTML sanitizer without evaluating source", async () => {
  const result = await compileWidget(
    source(
      "import {useQuery} from '@pudding/widget'; import DOMPurify from 'dompurify'; export default function App(){const q=useQuery('items'); return <div>{q.isLoading?'Loading':DOMPurify.sanitize('<b>Ready</b>')}</div>}",
    ),
  );
  assert.equal(result.ok, true, JSON.stringify(result.diagnostics));
  assert.match(result.html, /Content-Security-Policy/);
  assert.match(result.html, /connect-src 'none'/);
});
test("return real type errors without running generated code", async () => {
  const result = await compileWidget(
    source(
      "const x:number='bad'; export default function App(){return <p>{x}</p>}",
    ),
  );
  assert.equal(result.ok, false);
  assert.ok(
    result.diagnostics.some((d) => d.message.includes("not assignable")),
  );
});
test("reject source traversal, config scripts and undeclared modules", async () => {
  const invalid = source("export default ()=>null");
  invalid.files["../escape.ts"] = "";
  assert.throws(() => validateFiles(invalid.files), /Invalid source file/);
  const result = await compileWidget(
    source(
      "import fs from 'node:fs'; export default ()=> <p>{fs.readFileSync('/etc/passwd','utf8')}</p>",
    ),
  );
  assert.equal(result.ok, false);
  assert.ok(result.diagnostics.some((d) => d.message.includes("node:fs")));
});

test("compile nested virtual files through relative imports", async () => {
  const request = source("import {Greeting} from './components/Greeting';export default ()=> <Greeting/>");
  request.files["src/components/Greeting.tsx"] = "import {label} from '../data/label';export const Greeting=()=> <p>{label}</p>";
  request.files["src/data/label.ts"] = "export const label: string = 'Windows Widget'";
  const result = await compileWidget(request);
  assert.equal(result.ok, true, JSON.stringify(result.diagnostics));
  assert.match(result.html, /Windows Widget/);
});

test("compile fixed official UI components and Tailwind classes", async () => {
  const result = await compileWidget(
    source(
      "import {Card,CardContent,Button,Table} from '@pudding/ui';export default ()=> <Card className='grid grid-cols-2 gap-4'><CardContent><Button>Submit</Button><Table/></CardContent></Card>",
    ),
  );
  assert.equal(result.ok, true, JSON.stringify(result.diagnostics));
  assert.match(result.html, /grid-template-columns/);
});

test("compile document, table, chart and native export components", async () => {
  const result=await compileWidget(source("import {Document,DataTable,ChartView} from '@pudding/ui';import {pudding} from '@pudding/widget';export default ()=> <Document title='Report'><DataTable columns={[{key:'value',label:'Value'}]} rows={[{value:42}]} exportName='report.csv'/><ChartView rows={[{day:'Mon',value:42}]} xKey='day' series={[{key:'value'}]}/><button onClick={()=>pudding.exportFile({filename:'report.md',content:'Report'})}>Export</button></Document>"));
  assert.equal(result.ok,true,JSON.stringify(result.diagnostics));
});

test("overlapping widget builds are serialized and a failure does not block the next widget", async () => {
  const {createWidgetBuildQueue}=require('../widget-build.cjs');
  const started=[];let rejectFirst;
  const queue=createWidgetBuildQueue(async request=>{started.push(request);if(request==='first')return new Promise((_,reject)=>{rejectFirst=reject});return request;});
  const first=queue('first');const failed=assert.rejects(first,/bad source/);const next=queue('next');
  await new Promise(resolve=>setImmediate(resolve));assert.deepEqual(started,['first']);
  rejectFirst(new Error('bad source'));await failed;assert.equal(await next,'next');assert.deepEqual(started,['first','next']);
});

test("compile generic state and shared storage SDK for a form", async () => {
  const result = await compileWidget(source(`
    import {pudding, useWidgetState, useStorage} from '@pudding/widget';
    export default function App() {
      const state=useWidgetState(), storage=useStorage();
      return <div><button onClick={()=>pudding.state.write({expectedVersion:state.version,data:{step:1}})}>Next step</button>
        <button disabled={!storage.data} onClick={async()=>{
          if(storage.data) await pudding.storage.write({expectedVersion:storage.data.version,data:{submitted:true}});
        }}>Save form</button></div>;
    }
  `));
  assert.equal(result.ok, true, JSON.stringify(result.diagnostics));
});

test("compile local CSS imports and reject missing CSS files", async () => {
  const request=source("import './style.css';export default ()=> <p>Styled widget</p>");
  request.files['src/style.css']='p { color: rebeccapurple }';
  const built=await compileWidget(request);
  assert.equal(built.ok,true,JSON.stringify(built.diagnostics));
  assert.match(built.html,/rebeccapurple/);
  delete request.files['src/style.css'];
  const missing=await compileWidget(request);
  assert.equal(missing.ok,false);
});

test('build workers retain the parent contract snapshot even if another task changes the environment', async () => {
  const previous = process.env.PUDDING_CONTRACTS_DIR;
  process.env.PUDDING_CONTRACTS_DIR = require('node:path').join(require('node:os').tmpdir(), 'not-a-core-contract-snapshot');
  try {
    const result = await compileWidget(source('export default function App(){return <p>Pinned worker</p>}'));
    assert.equal(result.ok, true, JSON.stringify(result.diagnostics));
  } finally {
    if (previous === undefined) delete process.env.PUDDING_CONTRACTS_DIR;
    else process.env.PUDDING_CONTRACTS_DIR = previous;
  }
});

test("compiler accepts legacy and supported semantic SDK versions, rejects incompatible versions before evaluating code", async () => {
  const policy = require('../core-contracts.cjs').loadCoreContract('widget.json');
  for (const version of ['1', '1.0.0', policy.sdkVersion]) {
    const request = source('export default ()=> <p>Compatible</p>');
    const manifest = JSON.parse(request.files['widget.json']);
    manifest.sdkVersion = version;
    request.files['widget.json'] = JSON.stringify(manifest);
    const result = await compileWidget(request);
    assert.equal(result.ok, true, JSON.stringify(result.diagnostics));
  }
  for (const version of ['2.0.0', '1.99.0', '1.0', 'garbage']) {
    const request = source('throw new Error("Must not run"); export default ()=>null');
    request.files['widget.json'] = request.files['widget.json'].replace('"sdkVersion":"1"', `"sdkVersion":"${version}"`);
    assert.throws(() => compileWidget(request), /widget_sdk_incompatible/);
  }
});
