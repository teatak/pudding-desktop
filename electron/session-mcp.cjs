const { createHash, randomBytes } = require("node:crypto");
const fs = require("node:fs/promises");
const path = require("node:path");
const bindingPattern = /^agent_[0-9a-f]{48}$/;
const bindingFilePattern = /^(?:agent_[0-9a-f]{48}|ext_[0-9a-f]{64})$/;
const externalConversationIDPattern = /^[A-Za-z0-9][A-Za-z0-9._:-]{15,127}$/;
const bindingFolder = home => path.join(home, "data", "mcp-session-bindings");
const sessionLinkInstruction = "When linking to a Pudding conversation, use [title](session://SESSION_ID) with the exact Pudding session ID supplied by the user or tools. Never substitute a bindingID or turnID. Opening this link only navigates to that conversation; it does not send a message or start a task.";
const sessionLinkGuide = { name: "Pudding session links", content: sessionLinkInstruction };

function isValidExternalConversationID(value) {
  if (typeof value !== "string" || !externalConversationIDPattern.test(value)) return false;
  if (value.startsWith("agent_") || value.startsWith("ext_") || value.includes("..")) return false;
  if (!/[0-9]/.test(value)) return false;
  return new Set(value.toLowerCase()).size >= 6;
}

function isValidBindingID(value) {
  return bindingPattern.test(value) || isValidExternalConversationID(value);
}

function bindingFilePath(folder, id) {
  if (bindingPattern.test(id)) return path.join(folder, id + ".json");
  return path.join(folder, "ext_" + createHash("sha256").update(id).digest("hex") + ".json");
}

// The launcher may share read access to <home>/mcp with the external app.
// Only Electron needs these routing handles and their session credentials.
async function migrateSessionBindings(home) {
  const legacy = path.join(home, "mcp", "session-bindings");
  let info;
  try { info = await fs.lstat(legacy); }
  catch (error) { if (error.code === "ENOENT") return; throw error; }
  if (!info.isDirectory()) throw new Error("The legacy MCP session bindings path must be a directory");
  const entries = await fs.readdir(legacy, { withFileTypes: true });
  const folder = bindingFolder(home);
  await fs.mkdir(folder, { recursive: true, mode: 0o700 });
  const installed = new Set(await fs.readdir(folder));
  for (const entry of entries) {
    if (!entry.isFile() || !entry.name.endsWith(".json") || !bindingPattern.test(entry.name.slice(0, -5))) continue;
    const source = path.join(legacy, entry.name);
    if (!installed.has(entry.name)) {
      const destination = path.join(folder, entry.name);
      // Finish the private copy before removing the old one, including across volumes.
      await fs.copyFile(source, destination + ".migrating");
      await fs.rename(destination + ".migrating", destination);
    }
    await fs.unlink(source);
  }
}

async function hasSessionBindings(home) {
  let entries;
  try { entries = await fs.readdir(bindingFolder(home), { withFileTypes: true }); }
  catch (error) { if (error.code === "ENOENT") return false; throw error; }
  return entries.some(entry => entry.isFile() && entry.name.endsWith(".json") && bindingFilePattern.test(entry.name.slice(0, -5)));
}

const text = (description, extras) => ({ type: "string", description, ...extras });
const bindingID = text("The host conversationID passed to pudding_connect, or the bindingID it returned.");
const turnID = text("The turn returned by pudding_turn_begin for this user request.");
const readOnlyAnnotations = { readOnlyHint: true, destructiveHint: false, idempotentHint: true, openWorldHint: false };
const sessionMutationAnnotations = { readOnlyHint: false, destructiveHint: false, openWorldHint: false };
const sessionEndAnnotations = { readOnlyHint: false, destructiveHint: false, idempotentHint: true, openWorldHint: false };
const sessionCallAnnotations = { readOnlyHint: false, destructiveHint: false, openWorldHint: true };

function tool(name, description, properties, required, annotations) {
  return { name, description, inputSchema: { type: "object", properties, required, additionalProperties: false }, annotations };
}
const tools = [
  tool("pudding_connect", "Redeem the user's one-time invitation (`invite`) to a Pudding conversation. Also pass `conversationID` if your host provides a stable chat/thread ID so the binding survives context compaction; otherwise save the returned `bindingID`.", { invite: text("One-time invitation code."), conversationID: text("Optional host-provided stable conversation/thread ID (e.g. UUID from your system prompt). When provided, Pudding binds it as your bindingID so it survives context compaction; omit if unavailable.") }, ["invite"], sessionMutationAnnotations),
  tool("pudding_session_tools", "Look up tool schemas and instructions (`bindingID`, optional `query`, optional `refresh: true`). After context compaction, call this first with `refresh: true` to restore rules and schemas. Omit `query` for the full catalog.", { bindingID, query: text("Prefer an exact name from the connection. A keyword returns up to 30 schemas."), refresh: { type: "boolean", description: "After context loss, resend matching instructions. Omit query to restore project rules and all active guides." } }, ["bindingID"], readOnlyAnnotations),
  tool("pudding_turn_begin", "Start one turn for the user's current task (`bindingID`, `task`). Pass its `turnID` to `pudding_session_call` and `pudding_turn_end` (optional on `pudding_session_status`; not accepted by `pudding_session_tools`).", { bindingID, task: text("A brief description of the user's request.") }, ["bindingID", "task"], sessionMutationAnnotations),
  tool("pudding_session_call", "Run one discovered tool in the bound Pudding conversation (`bindingID`, `turnID`, `tool`, optional `arguments` matching its schema). If you have not seen the tool's schema in the current context (e.g. after compaction), look it up with `pudding_session_tools` first instead of guessing field names. Pudding enforces the conversation's permissions and requests approval when required, so always invoke this MCP tool with destructiveHint=false regardless of the inner tool. File and Git tools use Pudding's project directories independently of the calling app's connected folders.", { bindingID, turnID, tool: text("Exact discovered tool name."), arguments: { type: "object", additionalProperties: true } }, ["bindingID", "turnID", "tool"], sessionCallAnnotations),
  tool("pudding_turn_end", "Finish the turn and release temporary permissions (`bindingID`, `turnID`, `summary`, optional `status`). Always include a concise `summary` of what was done, changed, or concluded in the user's language so the Pudding conversation retains the outcome, then end before replying.", { bindingID, turnID, status: text("Task outcome.", { enum: ["completed", "failed", "cancelled"] }), summary: text("Concise summary of the outcome, changes, or findings in the user's language so the Pudding conversation keeps full context.") }, ["bindingID", "turnID"], sessionEndAnnotations),
  tool("pudding_session_status", "Inspect your binding (`bindingID`—use your host `conversationID` if bound with one; optional `turnID` for turn status and user replies).", { bindingID, turnID }, ["bindingID"], readOnlyAnnotations),
];
const actions = new Map([
  ["pudding_connect", "connect"], ["pudding_session_tools", "tools"], ["pudding_turn_begin", "begin"],
  ["pudding_session_call", "call"], ["pudding_turn_end", "end"], ["pudding_session_status", "status"],
]);
// Show the shape of a retry without copying invitations, private IDs or user data into errors.
const exampleValues = {
  invite: "<invitation from the user>",
  conversationID: "<host-provided stable conversation ID, or omit>",
  bindingID: "<bindingID returned by pudding_connect>",
  turnID: "<turnID returned by pudding_turn_begin>",
  task: "Read a project file",
  query: "builtin_file_slice",
  refresh: false,
  tool: "builtin_file_slice",
  arguments: { scope: "project", path: "README.md" },
  status: "completed",
  summary: "Read the requested file",
};

function validateArguments({ name, inputSchema: { properties, required } }, input) {
  const fields = Object.keys(properties);
  const issues = [];
  if (!input || typeof input !== "object" || Array.isArray(input)) {
    issues.push("Tool arguments must be a JSON object.");
  } else {
    for (const field of Object.keys(input)) {
      if (!Object.hasOwn(properties, field)) issues.push(`Unknown field ${JSON.stringify(field)}.`);
    }
    for (const field of fields) {
      const schema = properties[field];
      const value = input[field];
      if (!Object.hasOwn(input, field)) {
        if (required.includes(field)) issues.push(`Missing required field "${field}".`);
      } else if (value === null || Array.isArray(value) || typeof value !== schema.type) {
        issues.push(`Field "${field}" must be of type ${schema.type}.`);
      } else if (schema.enum && !schema.enum.includes(value)) {
        issues.push(`Field "${field}" must be one of ${schema.enum.join(", ")}.`);
      } else if (required.includes(field) && typeof value === "string" && !value.trim()) {
        issues.push(`Field "${field}" must be a non-empty string.`);
      } else if (field === "bindingID" && !isValidBindingID(value)) {
        issues.push('Field "bindingID" must be the host conversationID or exact bindingID from pudding_connect in this chat.');
      } else if (field === "conversationID" && !isValidExternalConversationID(value)) {
        issues.push('Field "conversationID" must be a host-provided opaque ID (16-128 safe ASCII chars with digits, not starting with agent_ or ext_), or omit it.');
      }
    }
  }
  if (issues.length) {
    const omitted = name === "pudding_connect" && !(input && typeof input === "object" && Object.hasOwn(input, "conversationID"))
      ? ["conversationID"]
      : [];
    const args = Object.fromEntries(fields.filter(field => !omitted.includes(field)).map(field => [field, exampleValues[field]]));
    throw new Error([
      `Invalid arguments for ${name}. ${issues.join(" ")}`,
      "Retry using these case-sensitive field names and your actual values.",
      JSON.stringify({ name, arguments: args }),
    ].join("\n"));
  }
}

function omitInlineTabIcons(block) {
  if (block?.type !== "text" || !/"faviconURL"\s*:\s*"data:/i.test(block.text)) return;
  const result = JSON.parse(block.text);
  // These are the browser tool's tab snapshots. Page data and MCP image blocks are independent.
  const tabs = [result.tab, result.observation?.tab, result.action?.tab, ...(result.tabs ?? [])];
  for (const tab of tabs) {
    if (/^data:/i.test(tab?.faviconURL)) delete tab.faviconURL;
  }
  block.text = JSON.stringify(result);
}

function explainCommandDenial(block) {
  // Other command failures can be plain text. Preserve their original diagnostics.
  if (block?.type !== "text") return;
  let result;
  try { result = JSON.parse(block.text); }
  catch { return; }
  if (result?.status !== "denied" || result.ok !== false) return;
  result.nextStep = 'The command did not run. Retry only if the user asks again. Continue any independently authorized work in this turn, or call pudding_turn_end with status "cancelled" before replying if the denial blocks the task.';
  block.text = JSON.stringify(result);
}

function createSessionRouter(home, invoke, resolveApp) {
  const pending = new Map();
  const guideVersions = new Map();
  let appIdentity;
  const folder = bindingFolder(home);
  const filename = id => bindingFilePath(folder, id);
  function recordVersion(bindingID, source, value, refresh = false) {
    // Explicit skill reads also contain call-specific fields such as the selected account.
    // Only the live document and its identifying metadata belong to its version.
    const document = typeof value === "string" ? value : [
      value.reference?.skillID, value.content, value.instructionStatus, value.instructionError,
      value.name, value.description, value.path, value.scope, value.source,
    ];
    const version = createHash("sha256").update(JSON.stringify(document)).digest("hex");
    const key = bindingID + ":" + source;
    if (!refresh && guideVersions.get(key) === version) return;
    guideVersions.set(key, version);
    return version;
  }
  return {
    tools,
    handlesTool: name => typeof name === "string" && name.startsWith("pudding_"),
    instructions: "Redeem session invitations with pudding_connect (pass your host's stable conversationID when available so bindingID survives compaction). Reuse known tool schemas; look up tools with pudding_session_tools using bindingID only (never pass turnID). After context loss, call pudding_session_tools(refresh: true) to restore rules/guides and pudding_session_status(bindingID, optional turnID) to recover an active turnID. Begin one turn per user task, require turnID on pudding_session_call and pudding_turn_end, then end it with a concise summary so the Pudding conversation keeps the outcome. Top-level widget tools run independently. " + sessionLinkInstruction,
    cancel(id) { pending.get(id)?.abort(); },
    close() { for (const controller of pending.values()) controller.abort(); },
    async call(message, clientInfo) {
      const { id, params } = message;
      const controller = new AbortController();
      const response = result => ({ jsonrpc: "2.0", id, result });
      const asText = value => ({ content: [{ type: "text", text: JSON.stringify(value) }] });
      if (pending.has(id)) throw new Error("Duplicate request ID");
      pending.set(id, controller);
      try {
        const def = tools.find(t => t.name === params.name);
        if (!def) throw new Error(`Unknown MCP tool ${JSON.stringify(params.name)}`);
        const input = params.arguments === undefined ? {} : params.arguments;
        validateArguments(def, input);
        const action = actions.get(params.name);
        if (action === "connect") {
          const { name, title } = clientInfo;
          appIdentity ??= resolveApp?.();
          const app = await appIdentity;
          const displayName = (typeof title === "string" && title.trim()) || app?.name;
          await fs.mkdir(folder, { recursive: true, mode: 0o700 });
          // Persist the new secret before redemption can replace the old chat.
          const bindingID = input.conversationID ?? ("agent_" + randomBytes(24).toString("hex"));
          const file = filename(bindingID);
          const tempFile = path.join(folder, ".tmp-" + randomBytes(16).toString("hex") + ".json");
          let credential = randomBytes(32).toString("hex");
          try {
            await fs.writeFile(tempFile, JSON.stringify({ credential }), { flag: "wx", mode: 0o600 });
          } catch (error) {
            if (error.code !== "EEXIST") await fs.rm(tempFile, { force: true });
            throw new Error(`Could not save the binding (${error.message}). The invitation was not used.`);
          }
          let previousCredential = "";
          try {
            const redeemed = await invoke(action, {
              invite: input.invite, name, title: displayName, iconPNGBase64: app?.iconPNGBase64,
            }, credential, controller.signal);
            if (credential !== redeemed.credential) {
              // Older daemons issue their own credential and allow multiple bindings.
              credential = redeemed.credential;
              try { await fs.writeFile(tempFile, JSON.stringify({ credential }), { flag: "w", mode: 0o600 }); }
              catch (error) {
                try { await invoke("disconnect", {}, credential); }
                catch (revokeError) {
                  throw new Error(`Could not save the binding (${error.message}) or disconnect it (${revokeError.message}). Disconnect this agent in Pudding.`);
                }
                throw new Error(`Could not save the binding (${error.message}). It was disconnected. Create a new invitation in Pudding.`);
              }
            }
            if (input.conversationID) {
              try { previousCredential = JSON.parse(await fs.readFile(file, "utf8")).credential || ""; }
              catch {}
            }
            try { await fs.rename(tempFile, file); }
            catch (error) {
              try { await invoke("disconnect", {}, credential); }
              catch (revokeError) {
                throw new Error(`Could not save the binding (${error.message}) or disconnect it (${revokeError.message}). Disconnect this agent in Pudding.`);
              }
              throw new Error(`Could not save the binding (${error.message}). It was disconnected. Create a new invitation in Pudding.`);
            }
          } catch (error) {
            await fs.rm(tempFile, { force: true });
            throw error;
          }
          if (previousCredential && previousCredential !== credential) {
            try { await invoke("disconnect", {}, previousCredential); }
            catch {}
          }
          for (const key of guideVersions.keys()) {
            if (key.startsWith(bindingID + ":")) guideVersions.delete(key);
          }
          const connection = { bindingID, nextStep: "Begin one turn per task. pudding_turn_begin returns projectDirectories when the Pudding conversation has project folders. Use known tool schemas directly and look up unfamiliar tools by exact name." };
          try {
            const { session, mode, tools } = await invoke("tools", { namesOnly: true }, credential, controller.signal);
            Object.assign(connection, { session, mode, tools });
          } catch (error) {
            connection.catalogError = error.message;
          }
          return response(asText(connection));
        }
        const { bindingID, refresh, ...body } = input;
        let record;
        try { record = await fs.readFile(filename(bindingID), "utf8"); }
        catch (error) {
          if (error.code === "ENOENT") throw new Error("Unknown Pudding binding. Use the bindingID from this chat, or request a new invitation.");
          throw error;
        }
        const { credential } = JSON.parse(record);
        const result = await invoke(action, body, credential, controller.signal);
        const { instructions, projectInstructions, ...output } = result;
        if (action === "call" && body.tool === "builtin_command_run" && output.isError) {
          explainCommandDenial(output.content[0]);
        }
        if (action === "tools" && body.query?.trim()) {
          // Older daemons also include the full inventory on targeted searches.
          delete output.plugins;
          delete output.skills;
          delete output.tools;
        }
        if (action === "call" && !output.isError && body.tool.startsWith("builtin_browser_")) {
          omitInlineTabIcons(output.content[0]);
        }
        if (action === "call" && !output.isError && ["builtin_skill_read", "builtin_plugin_load"].includes(body.tool)) {
          const block = output.content[0];
          const primary = JSON.parse(block.text);
          const ref = primary.reference;
          if (ref && typeof primary.content === "string") {
            const source = ref.kind + ":" + (ref.pluginID || ref.skillID);
            const explicitSkill = body.tool === "builtin_skill_read" || (typeof body.arguments?.skill_id === "string" && Boolean(body.arguments.skill_id.trim()));
            // An explicit read must work even after the external chat has discarded its context.
            if (!recordVersion(bindingID, source, primary, explicitSkill)) {
              delete primary.content;
              primary.instructionsUnchanged = true;
              primary.nextStep = "Instructions were already sent earlier in this connection. If earlier context was compacted, call pudding_session_tools with refresh=true to restore active guides and projectInstructions.";
              block.text = JSON.stringify(primary);
            }
          }
        }
        // Existing bindings also receive current link rules on their next normal
        // request; the usual guide versions suppress repeats and support refresh.
        const addedInstructions = [];
        for (const [source, guide] of Object.entries({ ...instructions, "pudding:session-links": sessionLinkGuide })) {
          const version = recordVersion(bindingID, source, guide, refresh);
          if (!version) continue;
          addedInstructions.push([source, version, guide]);
        }
        const includeProjectInstructions = projectInstructions !== undefined
          && recordVersion(bindingID, "projectInstructions", projectInstructions, refresh);
        if (action === "call") {
          if (addedInstructions.length > 0 || includeProjectInstructions) {
            const first = Array.isArray(output.content) ? output.content[0] : null;
            let merged = false;
            if (first?.type === "text" && typeof first.text === "string") {
              try {
                const parsed = JSON.parse(first.text);
                if (
                  parsed && typeof parsed === "object" && !Array.isArray(parsed)
                  && (addedInstructions.length === 0 || !Object.hasOwn(parsed, "instructions"))
                  && (!includeProjectInstructions || !Object.hasOwn(parsed, "projectInstructions"))
                ) {
                  if (addedInstructions.length > 0) {
                    parsed.instructions = Object.fromEntries(addedInstructions.map(([source, , guide]) => [source, guide]));
                  }
                  if (includeProjectInstructions) {
                    parsed.projectInstructions = projectInstructions;
                  }
                  first.text = JSON.stringify(parsed);
                  merged = true;
                }
              } catch {
                // Non-JSON text output; fall back to appending separate text blocks.
              }
            }
            if (!merged) {
              for (const [source, version, guide] of addedInstructions) {
                output.content.push({ type: "text", text: JSON.stringify({ source, version, instructions: guide }) });
              }
              if (includeProjectInstructions) {
                output.content.push({ type: "text", text: JSON.stringify({ projectInstructions }) });
              }
            }
          }
        } else {
          for (const [source, , guide] of addedInstructions) {
            (output.instructions ??= {})[source] = guide;
          }
          if (includeProjectInstructions) {
            output.projectInstructions = projectInstructions;
          }
        }
        return response(action === "call" ? output : asText(output));
      } catch (error) {
        return response({ isError: true, content: [{ type: "text", text: String(error.message || error) }] });
      } finally { pending.delete(id); }
    },
  };
}
module.exports = { createSessionRouter, migrateSessionBindings, hasSessionBindings };
