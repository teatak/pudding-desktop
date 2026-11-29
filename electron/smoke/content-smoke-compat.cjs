// Explicit compatibility for existing opt-in smoke invocations, not source aliases.
function normalizeContentSmokeEnvironment(env) {
  for (const suffix of ['PROFILES', 'PROFILE', 'MODEL', 'REASONING', 'COMPACT']) {
    const current = `PUDDING_PAGE_${suffix}`, legacy = `PUDDING_NOTE_${suffix}`;
    if (env[current] === undefined && env[legacy] !== undefined) env[current] = env[legacy];
  }
  const scenarios = {
    tables: 'sheets',
    'note-stream-edit': 'page-stream-edit',
    'note-insert-stream': 'page-insert-stream',
    'note-stream-live': 'page-stream-live',
  };
  const scenario = env.PUDDING_SMOKE_SCENARIO;
  if (Object.hasOwn(scenarios, scenario)) env.PUDDING_SMOKE_SCENARIO = scenarios[scenario];
}
module.exports = { normalizeContentSmokeEnvironment };
