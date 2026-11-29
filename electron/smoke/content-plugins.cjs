// Uses the runner's isolated daemon; verifies the real catalog and flat plugin UI.
const assert = require('node:assert/strict');
const groups = [
  ['artifact','内容库',['builtin_artifact_list','builtin_artifact_open']],
  ['page-authoring','Page 创作',['builtin_page_create','builtin_page_read','builtin_page_edit']],
  ['sheet-authoring','表格创作',['builtin_sheet_create','builtin_sheet_read','builtin_sheet_edit']],
];

async function verifyCatalog(api) {
  const catalog = (await api('/plugins')).plugins;
  for (const [id,,tools] of groups) {
    const plugin = catalog.find(p=>p.id===id);
    assert.ok(plugin?.enabled);
    assert.deepEqual(plugin.tools.map(t=>t.name),tools,`${id} owns only its tools`);
    assert.equal(plugin.defaultSkillID,id);
    assert.deepEqual(plugin.skills.map(s=>s.id),[id]);
  }
  assert.equal(catalog.find(plugin=>plugin.id==='page-authoring').name,'Page Authoring');
}

module.exports = async ({api,js,waitFor,click,check,screenshot,navigate}) => {
  await verifyCatalog(api);
  await navigate({view:'plugins'});
  for (const [id,name] of groups) {
    const selector=`[data-plugins-item="${id}"]`;
    await waitFor(()=>js(`document.querySelector(${JSON.stringify(selector)})?.textContent.includes(${JSON.stringify(name)})`),`${id} is a flat plugin entry`);
  }
  assert.equal(await js(`new Set(['artifact','page-authoring','sheet-authoring'].map(id=>document.querySelector('[data-plugins-item="'+id+'"]').closest('[data-plugins-group="builtin"]'))).size`),1,'all entries share the existing built-in group');
  await click('[data-plugins-item="page-authoring"]');
  await waitFor(()=>js('document.querySelector("main")?.textContent.includes("编辑 Page")'),'Page detail');
  await screenshot('content-plugins-flat-markdown');
  check('separate Page/Sheet catalogs and skills; common list/open only; localized flat plugin navigation');
};

module.exports.verifyCatalog = verifyCatalog;
