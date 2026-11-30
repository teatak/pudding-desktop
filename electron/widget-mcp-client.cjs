#!/usr/bin/env node
// Local STDIO adapter. A shared MCP process routes explicit participant IDs to
// independent HTTP sessions; only Pudding writes their private recovery records.
const fs = require("node:fs/promises");
const path = require("node:path");
const crypto = require("node:crypto");
const readline = require("node:readline");
const participantPattern = /^external-[a-f0-9]{8}-[a-f0-9]{4}-[a-f0-9]{4}-[a-f0-9]{4}-[a-f0-9]{12}$/;

function startMCPAdapter({ input, write, onClose, descriptor, name, sessionRouter }) {
  let initialization, initializeParams, heartbeat, reconnectingRoot, closing = false, heartbeating = false;
  let requestedToolList = false;
  const root = {};
  const participants = new Map();
  const restoring = new Map();
  const activeRequests = new Map();
  const output = value => write(JSON.stringify(value) + "\n");
  const internalID = () => `bridge-${crypto.randomUUID()}`;
  async function readDescriptor() {
    const local = JSON.parse(await fs.readFile(descriptor, "utf8"));
    const url = new URL(local.url);
    if (url.protocol !== "http:" || url.hostname !== "127.0.0.1" || url.pathname !== "/mcp") throw new Error("Invalid local Pudding MCP address");
    if (local.participationVersion !== 2) throw new Error("Update Pudding and reconnect MCP to use participantID-based recovery");
    return local;
  }
  function validateParticipantID(participantID) {
    if (typeof participantID !== "string" || !participantPattern.test(participantID))
      throw new Error("Provide the participantID returned by widget_join in this conversation");
  }
  async function readIdentity(participantID, connection) {
    validateParticipantID(participantID);
    let record;
    try { record = JSON.parse(await fs.readFile(path.join(path.dirname(descriptor), "widget-identities", `${participantID}.json`), "utf8")); }
    catch (error) {
      throw new Error("Cannot read this participant's saved recovery record; no replacement player was created", { cause: error });
    }
    if (record.participantID !== participantID || record.removed === true || record.instanceID !== connection.instanceID)
      throw new Error("This participant has left, was removed, or belongs to a previous Pudding instance. Ask the user before joining afresh.");
    if (typeof record.resumeToken !== "string" || !/^[a-f0-9]{64}$/.test(record.resumeToken))
      throw new Error("Invalid participant recovery record; no replacement player was created");
    return record.resumeToken;
  }
  function headers(context) {
    return { "content-type": "application/json", accept: "application/json, text/event-stream",
      authorization: `Bearer ${context.connection.token}`, "x-pudding-participant-mode": "explicit",
      ...(context.sessionID ? { "mcp-session-id": context.sessionID, "mcp-protocol-version": context.version } : {}) };
  }
  async function transport(context, message) {
    const response = await fetch(context.connection.url, {
      method: "POST", headers: headers(context), body: JSON.stringify(message), signal: AbortSignal.timeout(45_000),
    });
    if (!response.ok) {
      const failure = await response.json().catch(() => null);
      const detail = typeof failure?.error === "string" ? failure.error : failure?.error?.message;
      if (response.status === 401 || response.status === 404) context.sessionID = undefined;
      throw new Error(`Pudding MCP HTTP ${response.status}${detail ? `: ${detail}` : ""}. Retry with the same participantID after recovery; do not create a replacement or replay an uncertain action.`);
    }
    if (response.status === 202) return;
    const result = await response.json();
    if (message.method === "initialize" && result.result) {
      context.sessionID = response.headers.get("mcp-session-id");
      context.version = result.result.protocolVersion;
    }
    return result;
  }
  async function openSession(context, connection, id = internalID()) {
    context.connection = connection;
    context.sessionID = undefined;
    const result = await transport(context, { jsonrpc: "2.0", id, method: "initialize", params: initializeParams });
    if (result.error) throw new Error(result.error.message);
    return result;
  }
  async function closeSession(context) {
    if (!context.sessionID) return;
    try { await fetch(context.connection.url, { method: "DELETE", headers: headers(context), signal: AbortSignal.timeout(2000) }); }
    catch (error) { console.error(`Pudding MCP disconnect: ${error.message}`); }
    context.sessionID = undefined;
  }
  function joinedData(result) {
    if (result.error || result.result?.isError) return;
    const joined = JSON.parse(result.result.content[0].text);
    validateParticipantID(joined.participantID);
    delete joined.resumeToken;
    joined.nextStep = "Call widget_wait with this participantID. If awaiting assignment, ask the user to select you in the player picker and start the activity. Read the assignment before acting.";
    result.result.content[0].text = JSON.stringify(joined);
    return joined;
  }
  async function getParticipant(participantID) {
    validateParticipantID(participantID);
    if (restoring.has(participantID)) return restoring.get(participantID);
    const restore = (async () => {
      const connection = await readDescriptor();
      let resumeToken;
      try { resumeToken = await readIdentity(participantID, connection); }
      catch (error) {
        const previous = participants.get(participantID);
        participants.delete(participantID);
        if (previous) await closeSession(previous);
        throw error;
      }
      const existing = participants.get(participantID);
      if (existing?.sessionID && existing.connection.instanceID === connection.instanceID) return existing;
      const context = {};
      await openSession(context, connection);
      try {
        const reply = await transport(context, { jsonrpc: "2.0", id: internalID(), method: "tools/call",
          params: { name: "widget_join", arguments: { participantID, resumeToken } } });
        const restored = joinedData(reply);
        if (!restored || restored.participantID !== participantID) throw new Error("Participant recovery failed; no replacement player was created");
        context.joined = restored;
        participants.set(participantID, context);
        return context;
      } catch (error) { await closeSession(context); throw error; }
    })();
    restoring.set(participantID, restore);
    try { return await restore; } finally { restoring.delete(participantID); }
  }
  async function join(message, input) {
    if (Object.keys(input).some(key => !["participantID", "model", "provider"].includes(key))) throw new Error("widget_join accepts an optional participantID and a model/provider pair; credentials are managed by the bridge");
    const { participantID, ...profile } = input;
    if (input.participantID !== undefined) {
      const context = await getParticipant(participantID);
      const reply = await transport(context, { ...message, params: { name: "widget_join", arguments: profile } });
      const joined = joinedData(reply);
      if (joined) context.joined = joined;
      return reply;
    }
    const context = {};
    await openSession(context, await readDescriptor());
    try {
      const reply = await transport(context, { ...message, params: { name: "widget_join", arguments: profile } });
      const joined = joinedData(reply);
      if (joined) {
        context.joined = joined;
        participants.set(joined.participantID, context);
      } else await closeSession(context);
      return reply;
    } catch (error) { await closeSession(context); throw error; }
  }
  async function initialize(message) {
    initializeParams = message.params;
    if (name) initializeParams = { ...initializeParams, clientInfo: { ...initializeParams.clientInfo, name } };
    const result = await openSession(root, await readDescriptor(), message.id);
    heartbeat = setInterval(() => void keepAlive(), 20_000);
    return result;
  }
  async function rootConnection() {
    if (!root.sessionID) {
      if (!reconnectingRoot) reconnectingRoot = readDescriptor().then(connection => openSession(root, connection)).finally(() => { reconnectingRoot = undefined; });
      await reconnectingRoot;
    }
    return root;
  }
  async function keepAlive() {
    if (heartbeating || closing) return;
    heartbeating = true;
    try {
      // Only identities already joined by this running adapter are recovered.
      // Recovery never invokes a widget or wakes an LLM, and revoked identities
      // are removed by getParticipant rather than replaced with new players.
      await Promise.all([undefined, ...participants.keys()].map(async id => {
        let context;
        try {
          context = id === undefined ? await rootConnection() : await getParticipant(id);
          await transport(context, { jsonrpc: "2.0", method: "ping", id: internalID() });
        } catch (error) {
          console.error(error.message);
          if (context) context.sessionID = undefined;
        }
      }));
    } finally { heartbeating = false; }
  }
  async function request(message) {
    if (message.method === "initialize") {
      if (initialization) throw new Error("MCP is already initialized");
      initialization = initialize(message);
      return initialization;
    }
    if (!initialization) throw new Error("Initialize MCP first");
    await initialization;
    if (message.method === "notifications/cancelled") {
      const active = activeRequests.get(message.params?.requestId);
      if (active) {
        active.cancelled = true;
        if (active.context?.sessionID) return transport(active.context, message);
      }
      return;
    }
    const tool = message.method === "tools/call" && message.params?.name;
    const input = tool ? message.params.arguments ?? {} : {};
    if (!input || typeof input !== "object" || Array.isArray(input)) throw new Error("Tool arguments must be an object");
    if (tool === "widget_join") return join(message, input);
    if (["widget_wait", "widget_set_profile", "widget_disconnect"].includes(tool) && input.participantID === undefined)
      throw new Error("participantID is required; use the ID returned by widget_join in this conversation");
    const active = { cancelled: false, context: undefined };
    if (message.id !== undefined) activeRequests.set(message.id, active);
    try {
      const context = input.participantID === undefined ? await rootConnection() : await getParticipant(input.participantID);
      if (!context.sessionID) {
        if (context !== root) throw new Error("This participant connection changed; retry with the same participantID after recovery");
        await rootConnection();
      }
      if (active.cancelled) throw new Error("MCP request cancelled");
      active.context = context;
      const { participantID, ...argumentsWithoutIdentity } = input;
      const forwarded = tool ? { ...message, params: { ...message.params, arguments: argumentsWithoutIdentity } } : message;
      const result = await transport(context, forwarded);
      if (tool === "widget_disconnect" && !result.error && !result.result?.isError) {
        participants.delete(participantID);
        await closeSession(context);
      }
      return result;
    } finally { if (message.id !== undefined) activeRequests.delete(message.id); }
  }
  async function route(message) {
    if (message.method === "tools/call" && message.id === undefined) return;
    if (!sessionRouter) return request(message);
    if (message.method === "notifications/cancelled") sessionRouter.cancel(message.params?.requestId);
    if (message.method === "tools/call" && sessionRouter.handlesTool(message.params?.name)) {
      if (!initialization) throw new Error("Initialize MCP first");
      await initialization;
      return sessionRouter.call(message, initializeParams.clientInfo);
    }
    if (message.method === "tools/list" && initialization) {
      await initialization;
      requestedToolList = true;
    }
    const reply = await request(message);
    if (message.method === "initialize" && reply?.result) {
      reply.result.serverInfo.name = "pudding";
      reply.result.instructions = sessionRouter.instructions + " " + reply.result.instructions;
      reply.result.capabilities.tools.listChanged = true;
    }
    if (message.method === "tools/list") {
      if (reply?.result?.tools) reply.result.tools.push(...sessionRouter.tools);
      else if (reply?.error?.message === "Open Pudding's main window first") {
        return { jsonrpc: "2.0", id: message.id, result: {tools: sessionRouter.tools} };
      }
    }
    return reply;
  }
  async function close() {
    if (closing) return;
    closing = true;
    clearInterval(heartbeat);
    sessionRouter?.close();
    await Promise.allSettled([root, ...participants.values()].map(closeSession));
    onClose();
  }
  readline.createInterface({ input, crlfDelay: Infinity }).on("line", line => {
    let message;
    try { message = JSON.parse(line); }
    catch { output({ jsonrpc: "2.0", id: null, error: { code: -32700, message: "Parse error" } }); return; }
    if (!message || Array.isArray(message) || message.jsonrpc !== "2.0" || typeof message.method !== "string" ||
        (message.id !== undefined && typeof message.id !== "string" && typeof message.id !== "number")) {
      output({ jsonrpc: "2.0", id: null, error: { code: -32600, message: "Invalid request" } }); return;
    }
    void route(message).then(result => { if (result) output(result); }).catch(error => {
      if (message.id !== undefined) output({ jsonrpc: "2.0", id: message.id, error: { code: -32000, message: error.message } });
      else console.error(error.message);
    });
  }).on("close", () => void close());
  return {
    close,
    toolsChanged() {
      if (requestedToolList && !closing) output({ jsonrpc: "2.0", method: "notifications/tools/list_changed" });
    },
  };
}

module.exports = { startMCPAdapter };
if (require.main === module) {
  const option = flag => {
    const index = process.argv.indexOf(flag);
    if (index < 0) return undefined;
    if (!process.argv[index + 1] || process.argv[index + 1].startsWith("--")) throw new Error(`${flag} requires a value`);
    return process.argv[index + 1];
  };
  const name = option("--name");
    if (option("--identity") || process.env.PUDDING_WIDGET_MCP_IDENTITY)
      console.error("Configured identity slots are no longer used. Each conversation must use its returned participantID.");
    const { close } = startMCPAdapter({
      input: process.stdin, write: line => process.stdout.write(line), onClose: () => process.exit(0),
      descriptor: process.env.PUDDING_WIDGET_MCP_FILE || path.join(__dirname, "widget-mcp.json"), name,
    });
    process.on("SIGTERM", close);
    process.on("SIGINT", close);
}
