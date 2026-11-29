const { ipcRenderer } = require("electron");
const channel = "pudding:startup-recovery";
ipcRenderer.on(channel, (_event, model) => {
  document.documentElement.lang = model.locale;
  document.title = model.title;
  for (const key of ["title", "message", "hint", "detail", "retry", "update", "status", "download", "logs"]) {
    document.getElementById(key).textContent = model[key];
  }
  document.getElementById("retry").disabled = model.retryDisabled;
  document.getElementById("update").disabled = model.updateDisabled;
});
window.addEventListener("DOMContentLoaded", () => {
  for (const action of ["retry", "update", "download", "logs"]) {
    document.getElementById(action).addEventListener("click", () => {
      void ipcRenderer.invoke(channel, action).catch(error => { document.getElementById("status").textContent = error.message; });
    });
  }
});
