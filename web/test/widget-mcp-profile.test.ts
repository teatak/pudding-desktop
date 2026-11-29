import test from "node:test";
import assert from "node:assert/strict";
import { createTestViteServer } from "./vite-test-server.ts";
const server = await createTestViteServer();
test.after(() => server.close());
const { widgetMCPCandidate } = await server.ssrLoadModule("/src/mcp/widgetMCPProfile.ts");
const { brandIconDataURL } = await server.ssrLoadModule("/src/components/BrandIcons.tsx");

test("external candidates show self-reported models with host icons and preserve connection identity", () => {
  const client = {id:"external-a",name:"Codex · 123456",connected:true};
  const plain = widgetMCPCandidate(client);
  assert.equal(plain.model.name,"MCP");
  assert.equal(plain.model.icon,brandIconDataURL("mcp"));
  for (const [provider,brand] of [["openai","openai"],["Google","gemini"],["anthropic","claude"],["xai","grok"]]) {
    const candidate = widgetMCPCandidate({...client,profile:{model:"Example Model",provider}});
    assert.equal(candidate.id,client.id);
    assert.equal(candidate.name,client.name);
    assert.equal(candidate.kind,"external");
    assert.equal(candidate.model.name,"Example Model (MCP)");
    assert.equal(candidate.model.icon,brandIconDataURL(brand));
  }
  const offline = widgetMCPCandidate({...client,connected:false,profile:{model:"Unknown Model",provider:"unknown"}});
  assert.equal(offline.connected,false);
  assert.equal(offline.model.name,"Unknown Model (MCP)");
  assert.equal(offline.model.icon,plain.model.icon);
});
