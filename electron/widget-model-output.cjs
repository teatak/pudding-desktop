// Kept self-contained so this validator can also run in the untrusted SDK.
function validateModelOutput(spec) {
  if (!spec || spec.version !== 1 || !Array.isArray(spec.textFields) || spec.textFields.length > 64) throw new Error('Invalid modelOutput declaration');
  const pointer = value => {
    if (typeof value !== 'string' || Array.from(value).length > 4096 || (value !== '' && !value.startsWith('/')) || /~(?![01])/u.test(value)) throw new Error('Invalid modelOutput JSON pointer');
  };
  for (const field of spec.textFields) {
    pointer(field.path);
    if (field.each !== undefined) pointer(field.each);
    if (field.title !== undefined && (typeof field.title !== 'string' || Array.from(field.title).length > 256 || /[\u0000-\u001f\u007f-\u009f]/u.test(field.title))) throw new Error('Invalid modelOutput title');
    if (field.optional !== undefined && typeof field.optional !== 'boolean') throw new Error('Invalid modelOutput optional flag');
    if (field.overflow !== undefined && field.overflow !== 'excerpt' && field.overflow !== 'whole') throw new Error('Invalid modelOutput overflow policy');
  }
}
module.exports = { validateModelOutput };
