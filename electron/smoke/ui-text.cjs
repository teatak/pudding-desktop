// Read the running renderer's translations instead of duplicating UI copy in
// native interaction tests. JSON quoting keeps selectors safe for quoted labels.
module.exports = async (js, keys) => {
  const text = await js(`import('/src/i18n/index.ts').then(({translate})=>Object.fromEntries(Object.entries(${JSON.stringify(keys)}).map(([name,key])=>{const value=translate(key);if(value===key)throw Error('Missing smoke translation: '+key);return [name,value]})))`);
  return {
    text,
    aria: Object.fromEntries(Object.entries(text).map(([name, value]) => [name, `[aria-label=${JSON.stringify(value)}]`])),
  };
};
