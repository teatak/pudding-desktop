// Transaction boundaries are independent of Electron so cancellation, partial
// preparation failures and system shutdown can be verified without an update.
async function installStoreUpdate({ store, owner, prepare, restore, onInstalling, onProgress, record, clearRecord, completed, unknown, isEnding }) {
  const operation = await store.prepareInstall(owner, onProgress);
  let prepared = false, installed = false;
  try {
    if (!operation.metadata) return "no-update";
    prepared = true; // restore also covers a partially failed preparation.
    if (await prepare() === false) return "canceled";
    await record(operation.metadata);
    onInstalling(operation.metadata.requiresConfirmation);
    const result = await operation.commit();
    if (result === "completed") {
      installed = true;
      await completed();
    }
    return result;
  } catch (error) {
    if (isEnding()) return "pending";
    if (error.code === "STORE_UPDATE_UNKNOWN") {
      installed = true; // Do not relaunch old processes into a possibly updating package.
      await unknown(error);
      return "pending";
    }
    throw error;
  } finally {
    await operation.dispose();
    if (!installed && !isEnding()) {
      try { await clearRecord(); }
      finally { if (prepared) await restore(); }
    }
  }
}

module.exports = { installStoreUpdate };
