# Widget data and UI

## Define the package

The final source needs `widget.json` and a TSX entry that default-exports a React component. Include local TS/TSX, CSS, JSON and SVG files only as needed. Do not add npm scripts, host configuration, secrets or invented test data to the delivered widget.

A local-only widget can start with:

```json
{"schemaVersion":1,"sdkVersion":"1","entry":"src/App.tsx","sources":{},"operations":{}}
```

For external data, sources name installed plugin endpoints and operations describe exact requests. This structure is illustrative; replace it using the service's actual API:

```json
{
  "schemaVersion": 1, "sdkVersion": "1", "entry": "src/App.tsx",
  "sources": {"primary":{"pluginID":"installed-plugin-id","endpoint":"exact-endpoint-name"}},
  "operations": {
    "list": {
      "source":"primary", "kind":"rest", "effectHint":"read",
      "description":"List matching records",
      "inputSchema":{"type":"object","properties":{"status":{"type":"string","enum":["open","closed"]}},"required":["status"],"additionalProperties":false},
      "request":{"method":"GET","path":"/items","query":{"status":{"$input":"/status"}}},
      "result":{"rows":"/items","total":"/total"}
    }
  }
}
```

JSON Pointer expressions select input values; they are not executable templates. A dynamic path uses `path:"/items/{id}"` and `pathParams:{id:{$input:"/id"}}`. IDs may be strings or safe integers. GraphQL operations use kind graphql with fixed request.document and optional operationName/variables. `result.schema` validates response shape; `result.success:{pointer:"/success",equals:true}` checks business success.

The manifest schema subset supports object/array/string/number/integer/boolean/null; properties, required, explicit boolean additionalProperties, items, enum, length/item bounds and minimum/maximum. Do not use $ref, anyOf or unsupported keywords.

## Build the interface

The host provides React, React DOM, TanStack Query, react-hook-form, Zod, Recharts, lucide-react, `@pudding/widget` and `@pudding/ui`. It mounts the default export in a QueryClientProvider. Import local CSS explicitly. Tailwind scans literal class names; there is no widget-owned package manager or runtime Tailwind configuration.

`@pudding/ui` exports Button, Card and its child components, Input, Textarea, Badge, Table and its child components, Separator and Label. It also provides:

| Component | Props |
| --- | --- |
| Document | title?, children |
| DataTable | columns:[{key,label}], rows, title?, exportName? |
| ChartView | rows, xKey, series:[{key,label?,color?}], type:"bar" or "line", title? |

These display supplied data; they do not create native Studio Pages or Sheets. Use them where suitable, or compose custom components.

Use `useWidgetLocale()` from `@pudding/widget` for zh-CN, zh-TW and en. Translate UI text, errors, interface descriptions and notification summaries. Verify both themes and narrow panels; built-in color defaults are light. Keep loading/progress feedback in existing controls so the content does not jump. Long labels need truncation and a way to read the full text.

The host owns the document. Render a subtree, not document.open/write/writeln. Prevent native form submission and call the intended handler explicitly.

## Choose state or storage

Both stores hold a JSON object and return `{version,data}`:

| Store | Lifetime and access |
| --- | --- |
| `pudding.state` | Current page and source revision. Restored after refresh/crash/restart while that page exists; cleared on explicit tab close. Independent pages have separate state. |
| `pudding.storage` | Durable widget-item data shared by all openings of the same item. Survives closing, renaming and source upgrades. A copied item has independent data. |

For Todo, tasks belong in storage; filters and temporary edits can use state. For a game, page state can hold the current match. Neither needs a plugin connection. Each store is limited to 256 KiB.

`state.read()` is synchronous and already hydrated before module initialization. Initialize defaults only when saved data is absent. `useWidgetState()` and `state.subscribe(listener)` observe committed updates.

`storage.read({signal?})` is asynchronous. `useStorage()` returns a query result whose data is `{version,data}`; it refreshes on host changes and every five seconds while visible. `storage.subscribe(listener)` is also available. Handle loading/error before editing saved data.

Both `write({expectedVersion,data})` methods replace the complete object and return a Promise of the committed snapshot. Preserve unrelated fields. Await writes before notifications or success results. A stale version requires rereading and reconciling intent, not blind retries. After an uncertain write, read before retrying. State and storage writes are separate commits.

Old pages may keep running after a source upgrade and share storage with new pages. Preserve compatible data and unknown fields; do not make a migration that breaks those pages. Historical previews cannot write durable data. JSON values cannot contain undefined, Date instances or functions; omit missing properties or use null. Keep credentials out of widget data.

## Read and change plugin data

Use `pudding.query(operationID,params,{signal})` for a declared read. `useQuery(operationID,params,{enabled:true})` returns a TanStack Query result with `{data:upstreamJSON,fetchedAt,requestID,revisionHash,bindingVersion}` inside its data field. Read the payload through result.data?.data. Show real loading, error and pagination states; a failed query is not an empty successful result.

The query hook reads when visible and enabled, but does not schedule polling or refresh on focus, reconnect, remount or action completion. Use refetch for manual refresh or a deliberate timer. Show isFetching and fetchedAt when useful. Ordinary refresh never calls a model.

The host resolves source connections and credentials. Widget account selection is independent of chat plugin bindings. Keep drafts and durable workflow data separate by stable account identity. On an account change, clear selection and discard old responses. Never embed tokens or fetch around the source binding.

Automatic reads require REST GET without a body or a GraphQL query. Use `pudding.action(operationID,params)` for external changes. It prepares the action, asks for confirmation and returns an action record. Check its `state` field for succeeded, failed or unknown before reporting the outcome. Do not retry unknown outcomes blindly. The plugin endpoint must allow widget writes through `widget_writes:true`. `useAction(operationID)` provides a mutation hook.

The sandbox has no arbitrary fetch, daemon token, Node/Electron API, filesystem paths or host DOM access. Data images and HTTPS images can be displayed under host policy. HTTPS image requests cannot attach plugin credentials; do not put secrets in URLs. Use authorized query results for private content and an initial/placeholder if an image cannot be displayed.

Further reference: [Widget SDK](https://github.com/teatak/pudding-hub/blob/main/docs/widget-sdk.md) and [development guide](https://github.com/teatak/pudding-hub/blob/main/docs/widget-development.md).
