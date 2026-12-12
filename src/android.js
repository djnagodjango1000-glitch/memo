// The APK serves bundled assets at this private HTTPS origin in its WebView.
export const inAndroidApp = location.origin === "https://appassets.androidplatform.net";

export function saveAndroidZip(bytes) {
  const start = window.prompt("tsuzuri-export:start", "");
  if (start === "cancel") return false;
  if (start !== "ok") throw Error("保存先を開けませんでした");
  for (let i = 0; i < bytes.length; i += 32768) {
    const chunk = btoa(String.fromCharCode(...bytes.subarray(i, i + 32768)));
    if (window.prompt("tsuzuri-export:write", chunk) !== "ok")
      throw Error("ZIPの書き込みに失敗しました");
  }
  if (window.prompt("tsuzuri-export:end", "") !== "ok")
    throw Error("ZIPの保存を完了できませんでした");
  return true;
}
