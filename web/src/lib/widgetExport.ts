export async function saveWidgetExport(filename: string, bytes: Uint8Array, mimeType = "application/octet-stream") {
  const bridge = window.puddingElectronDesktop;
  if (!bridge) {
    const url = URL.createObjectURL(new Blob([new Uint8Array(bytes)], { type: mimeType }));
    const link = document.createElement("a");
    link.href = url; link.download = filename; document.body.append(link); link.click(); link.remove();
    window.setTimeout(() => URL.revokeObjectURL(url), 1000);
    return { saved: true };
  }
  if (!bridge.saveExport) throw new Error("Desktop export unavailable");
  let binary = "";
  for (let offset = 0; offset < bytes.length; offset += 0x8000)
    binary += String.fromCharCode(...bytes.subarray(offset, offset + 0x8000));
  return bridge.saveExport({ filename, data: btoa(binary) });
}
