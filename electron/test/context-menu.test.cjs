const assert = require("node:assert/strict");
const test = require("node:test");

const { buildEditContextMenuTemplate } = require("../context-menu.cjs");

test("selected read-only text offers copy and select all", () => {
  const calls = [];
  const contents = fakeContents(calls);
  const template = buildEditContextMenuTemplate(
    contents,
    {
      editFlags: { canCopy: true, canSelectAll: true },
      isEditable: false,
      selectionText: "selected",
    },
    (key) => `text:${key}`,
    { platform: "linux" },
  );

  assert.deepEqual(
    template.map(({ label, enabled }) => ({ label, enabled })),
    [
      { label: "text:copy", enabled: true },
      { label: "text:selectAll", enabled: true },
    ],
  );
  template[0].click();
  template[1].click();
  assert.deepEqual(calls, ["copy", "selectAll"]);
});

test("editable text offers the complete edit menu with native enablement", () => {
  const calls = [];
  const contents = fakeContents(calls);
  const template = buildEditContextMenuTemplate(
    contents,
    {
      editFlags: {
        canCopy: true,
        canCut: true,
        canDelete: true,
        canPaste: false,
        canRedo: false,
        canSelectAll: true,
        canUndo: true,
      },
      isEditable: true,
    },
    undefined,
    { platform: "linux" },
  );

  assert.deepEqual(
    template.map(({ label, type, enabled }) => ({ label, type, enabled })),
    [
      { label: "undo", type: undefined, enabled: true },
      { label: "redo", type: undefined, enabled: false },
      { label: undefined, type: "separator", enabled: undefined },
      { label: "cut", type: undefined, enabled: true },
      { label: "copy", type: undefined, enabled: true },
      { label: "paste", type: undefined, enabled: false },
      { label: "pasteAndMatchStyle", type: undefined, enabled: false },
      { label: "delete", type: undefined, enabled: true },
      { label: undefined, type: "separator", enabled: undefined },
      { label: "selectAll", type: undefined, enabled: true },
    ],
  );
  template[3].click();
  assert.deepEqual(calls, ["cut"]);
});

test("editable menu can delegate commands back to a custom editor", () => {
  const calls = [];
  const template = buildEditContextMenuTemplate(
    fakeContents([]),
    {
      editFlags: { canCopy: true, canCut: true, canSelectAll: true, canUndo: true },
      isEditable: true,
    },
    undefined,
    { platform: "linux", runEditCommand: (command) => calls.push(command) },
  );

  template.find((item) => item.label === "undo").click();
  template.find((item) => item.label === "cut").click();
  assert.deepEqual(calls, ["undo", "cut"]);
});

test("blank read-only content does not open an empty menu", () => {
  assert.deepEqual(
    buildEditContextMenuTemplate(fakeContents([]), { editFlags: { canSelectAll: true }, isEditable: false }, undefined, {
      platform: "darwin",
    }),
    [],
  );
});

test("macOS selected text offers search, sharing, and speech", () => {
  const calls = [];
  const opened = [];
  const template = buildEditContextMenuTemplate(
    fakeContents(calls),
    {
      editFlags: { canCopy: true },
      isEditable: false,
      selectionText: "selected text",
    },
    (key, values) => (values?.selection ? `${key}:${values.selection}` : key),
    { platform: "darwin", openExternal: (url) => opened.push(url) },
  );

  assert.deepEqual(template.map(({ label, role, type }) => ({ label, role, type })), [
    { label: "copy", role: undefined, type: undefined },
    { label: undefined, role: undefined, type: "separator" },
    { label: "searchWithGoogle:selected text", role: undefined, type: undefined },
    { label: "share", role: "shareMenu", type: undefined },
    { label: "speech", role: undefined, type: undefined },
  ]);
  assert.deepEqual(template[3].sharingItem, { texts: ["selected text"] });
  assert.deepEqual(template[4].submenu.map(({ role }) => role), ["startSpeaking", "stopSpeaking"]);
  template[2].click();
  assert.deepEqual(opened, ["https://www.google.com/search?q=selected%20text"]);
});

test("macOS editable text offers spelling suggestions and native text submenus", () => {
  const calls = [];
  const contents = fakeContents(calls);
  contents.replaceMisspelling = (word) => calls.push(`replace:${word}`);
  contents.session = { addWordToSpellCheckerDictionary: (word) => calls.push(`dictionary:${word}`) };
  const template = buildEditContextMenuTemplate(
    contents,
    {
      dictionarySuggestions: ["pudding"],
      editFlags: {},
      isEditable: true,
      misspelledWord: "puding",
    },
    undefined,
    { platform: "darwin" },
  );

  assert.equal(template[0].label, "pudding");
  assert.equal(template[1].label, "addToDictionary");
  assert.deepEqual(template.slice(-3).map(({ label }) => label), ["spellingAndGrammar", "substitutions", "speech"]);
  assert.deepEqual(template.at(-3).submenu.map(({ role }) => role), ["toggleSpellChecker"]);
  assert.deepEqual(template.at(-2).submenu.filter(({ role }) => role).map(({ role }) => role), [
    "showSubstitutions",
    "toggleSmartQuotes",
    "toggleSmartDashes",
    "toggleTextReplacement",
  ]);
  template[0].click();
  template[1].click();
  assert.deepEqual(calls, ["replace:pudding", "dictionary:puding"]);
});

test("dev mode includes inspect element for blank and selected content", () => {
  const calls = [];
  const contents = {
    ...fakeContents([]),
    openDevTools: (options) => calls.push(`openDevTools:${options?.mode}`),
    inspectElement: (x, y) => calls.push(`inspect:${x},${y}`),
  };

  const blankTemplate = buildEditContextMenuTemplate(
    contents,
    { editFlags: { canSelectAll: true }, isEditable: false, x: 12, y: 34 },
    (key) => `text:${key}`,
    { platform: "darwin", dev: true },
  );
  assert.equal(blankTemplate.length, 1);
  assert.equal(blankTemplate[0].label, "text:inspectElement");
  blankTemplate[0].click();
  assert.deepEqual(calls, ["openDevTools:detach", "inspect:12,34"]);

  const selectedTemplate = buildEditContextMenuTemplate(
    contents,
    { editFlags: { canCopy: true, canSelectAll: true }, isEditable: false, selectionText: "hello", x: 50, y: 60 },
    (key) => `text:${key}`,
    { platform: "linux", dev: true },
  );
  assert.equal(selectedTemplate.at(-1).label, "text:inspectElement");
  assert.equal(selectedTemplate.at(-2).type, "separator");
  selectedTemplate.at(-1).click();
  assert.deepEqual(calls, ["openDevTools:detach", "inspect:12,34", "openDevTools:detach", "inspect:50,60"]);
});

test("right-clicking a web link offers open in default browser and copy link address", () => {
  const opened = [];
  const copied = [];
  const template = buildEditContextMenuTemplate(
    fakeContents([]),
    {
      editFlags: { canCopy: false, canSelectAll: true },
      isEditable: false,
      linkURL: "https://www.mixamo.com/",
      selectionText: "",
    },
    (key) => `text:${key}`,
    {
      platform: "darwin",
      openExternal: (url) => opened.push(url),
      copyText: (value) => copied.push(value),
      excludedLinkOrigins: ["http://127.0.0.1:4200"],
    },
  );

  assert.deepEqual(
    template.map(({ label, type }) => ({ label, type })),
    [
      { label: "text:openLinkInBrowser", type: undefined },
      { label: "text:copyLinkAddress", type: undefined },
    ],
  );
  template[0].click();
  template[1].click();
  assert.deepEqual(opened, ["https://www.mixamo.com/"]);
  assert.deepEqual(copied, ["https://www.mixamo.com/"]);
});

test("link actions separate cleanly from selected text and ignore non-web or internal app links", () => {
  const template = buildEditContextMenuTemplate(
    fakeContents([]),
    {
      editFlags: { canCopy: true, canSelectAll: true },
      isEditable: false,
      linkURL: "http://example.com/guide",
      selectionText: "guide",
    },
    (key) => `text:${key}`,
    {
      platform: "linux",
      openExternal: () => {},
      copyText: () => {},
    },
  );
  assert.deepEqual(
    template.map(({ label, type }) => ({ label, type })),
    [
      { label: "text:openLinkInBrowser", type: undefined },
      { label: "text:copyLinkAddress", type: undefined },
      { label: undefined, type: "separator" },
      { label: "text:copy", type: undefined },
      { label: "text:selectAll", type: undefined },
    ],
  );

  for (const linkURL of [
    "file:///Users/demo/notes.md",
    "javascript:alert(1)",
    "session://sess_123",
    "mailto:test@example.com",
    "http://127.0.0.1:4200/?session=sess_123",
  ]) {
    assert.deepEqual(
      buildEditContextMenuTemplate(
        fakeContents([]),
        { editFlags: {}, isEditable: false, linkURL },
        (key) => `text:${key}`,
        {
          platform: "darwin",
          openExternal: () => {},
          copyText: () => {},
          excludedLinkOrigins: ["http://127.0.0.1:4200"],
        },
      ),
      [],
      `ignored ${linkURL}`,
    );
  }
});

function fakeContents(calls) {
  return Object.fromEntries(
    ["undo", "redo", "cut", "copy", "paste", "pasteAndMatchStyle", "delete", "selectAll"].map((command) => [
      command,
      () => calls.push(command),
    ]),
  );
}
