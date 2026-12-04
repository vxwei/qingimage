"use strict";
const $ = s => document.querySelector(s);
let format = "url";
let mosaicOn = false;

function setStatus(msg, ok) {
  const el = $("#status");
  el.textContent = msg || "";
  el.className = ok === true ? "ok" : ok === false ? "err" : "";
}

function addResult(text) {
  const d = document.createElement("div");
  d.className = "result";
  d.textContent = text;
  d.title = "点击复制";
  d.onclick = async () => {
    const ok = await qCopyText(text);
    setStatus(ok ? "已复制 ✓" : "复制失败，请手动选中链接复制", ok);
  };
  $("#results").prepend(d);
}

async function handleFiles(files) {
  const imgs = [...files].filter(f => f.type.startsWith("image/") || /\.(png|jpe?g|gif|webp|bmp|avif)$/i.test(f.name || ""));
  if (!imgs.length) { setStatus("没有可上传的图片", false); return; }
  // 单张静态图 + 开了打码开关 → 先进打码编辑页；多张、动图直接上传
  if (mosaicOn && imgs.length === 1 && qIsMosaicable(imgs[0])) {
    await openMosaicEditor(imgs[0]);
    return;
  }
  const done = [];
  for (const f of imgs) {
    setStatus("正在上传 " + (f.name || "粘贴的图片") + " …");
    try {
      const text = await qUploadBlob(f, f.name && f.name !== "image.png" ? f.name : undefined);
      done.push(text);
      addResult(text);
    } catch (e) {
      setStatus(e.message, false);
    }
  }
  if (done.length) {
    const ok = await qCopyText(done.join("\n"));
    if (ok) setStatus(done.length > 1 ? `已上传 ${done.length} 张，链接已全部复制 ✓` : "已上传，链接已复制 ✓", true);
    else setStatus("已上传，但自动复制失败——点下面的链接即可复制", false);
  }
}

const drop = $("#drop"), fileInput = $("#file");
drop.onclick = () => fileInput.click();
fileInput.onchange = () => { handleFiles(fileInput.files); fileInput.value = ""; };
["dragenter", "dragover"].forEach(ev => drop.addEventListener(ev, e => { e.preventDefault(); drop.classList.add("drag"); }));
["dragleave", "drop"].forEach(ev => drop.addEventListener(ev, e => { e.preventDefault(); drop.classList.remove("drag"); }));
drop.addEventListener("drop", e => handleFiles(e.dataTransfer.files));
document.addEventListener("paste", e => { if (e.clipboardData && e.clipboardData.files.length) handleFiles(e.clipboardData.files); });

$("#fmtSeg").querySelectorAll("button").forEach(b => {
  b.onclick = async () => {
    format = b.dataset.fmt;
    $("#fmtSeg").querySelectorAll("button").forEach(x => x.classList.toggle("on", x === b));
    await chrome.storage.local.set({ format });
  };
});
$("#openOptions").onclick = () => chrome.runtime.openOptionsPage();
$("#openSite").onclick = async () => { const c = await qGetConfig(); chrome.tabs.create({ url: c.server }); };

async function openMosaicEditor(file) {
  const c = await qGetConfig();
  if (!c.server || !c.token) {
    setStatus("还没有设置图床地址或 token：点右上角「设置」填好再打码上传", false);
    return;
  }
  // 注意：图不能以 Blob 直接走 chrome.runtime.sendMessage 传给后台——扩展消息
  // 要求 JSON 可序列化，Blob 传过去会变成空对象，编辑页就拿不到图（空白页、
  // 无报错，正是 1.1 的 bug）。改传 blob: URL 字符串，编辑页自己 fetch 取图。
  const url = URL.createObjectURL(file);
  try {
    await chrome.runtime.sendMessage({
      type: "qing-set-pending-mosaic",
      url,
      name: file.name || "image.png",
    });
  } catch (e) {
    URL.revokeObjectURL(url);
    setStatus("打不开编辑页，已直接上传", false);
    try {
      const text = await qUploadBlob(file, file.name);
      addResult(text);
      await qCopyText(text);
      setStatus("已上传，链接已复制 ✓", true);
    } catch (err) { setStatus(err.message, false); }
  }
}

$("#mosaicToggle").onchange = async e => {
  mosaicOn = e.target.checked;
  await chrome.storage.local.set({ mosaic: mosaicOn });
};

(async () => {
  const c = await qGetConfig();
  format = c.format;
  mosaicOn = !!c.mosaic;
  $("#mosaicToggle").checked = mosaicOn;
  $("#fmtSeg").querySelectorAll("button").forEach(x => x.classList.toggle("on", x.dataset.fmt === format));
  if (!c.server) setStatus("还没有设置图床地址：点右上角「设置」填入你自己的图床网址和 token", false);
  else if (!c.token) setStatus("还没有设置 token：点右上角「设置」填入图床后台的 PicGo token", false);
})();
