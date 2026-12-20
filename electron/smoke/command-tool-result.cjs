const assert = require('node:assert/strict');

// The provider receives JSON metadata followed by any referenced text blocks.
function commandResult(content) {
  const result = JSON.parse(content.split('\n', 1)[0]);
  const ref = result.stdout?.$text_ref;
  if (ref) {
    const block = content.split(`\n--- text ${ref} | "/stdout"`)[1];
    const end = `\n--- end text ${ref} ---`;
    assert.ok(block?.includes(end), 'missing referenced command stdout');
    result.stdout = block.slice(block.indexOf('\n') + 1, block.indexOf(end));
  }
  return result;
}

module.exports = { commandResult };
