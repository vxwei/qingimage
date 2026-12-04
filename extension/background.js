"use strict";
importScripts("lib.js");

// 打码编辑页的图不再经 service worker 内存暂存：弹窗把图做成 blob: URL
// （字符串，可走扩展消息），后台只负责用 ?src=<blob URL> 打开编辑页，编辑页
// 自己 fetch 取图。Blob 不能走 chrome.runtime.sendMessage（会变成空对象），
// 1.1 的空白页就是这么来的。
// 右键菜单不走 blob: URL：SW 里建的 blob: URL 在 Edge 里打不开编辑页
// （1.1.1 只修了弹窗那路，右键这路漏了；同一张图直接上传能走通、打码
// 打不开，坏的正是 SW 建 blob: URL 再开编辑页这一步），改把原图地址直接
// 传给编辑页，编辑页自己按原地址取图——取图和直接上传是同一路 fetch，
// 能直接传就能取到。

chrome.runtime.onInstalled.addListener(() => {
  chrome.contextMenus.create({
    id: "qing-upload-image",
    title: "上传图片到图床",
    contexts: ["image"],
  });
  chrome.contextMenus.create({
    id: "qing-mosaic-image",
    title: "打马赛克后上传到图床",
    contexts: ["image"],
  });
});

chrome.runtime.onMessage.addListener((msg, sender, sendResponse) => {
  if (msg && msg.type === "qing-set-pending-mosaic") {
    const q = "?src=" + encodeURIComponent(msg.url || "") +
      "&name=" + encodeURIComponent(msg.name || "image.png");
    chrome.tabs.create({ url: chrome.runtime.getURL("mosaic.html") + q });
    sendResponse({ ok: true });
    return false;
  }
  return false;
});

function notify(title, message) {
  chrome.notifications.create({
    type: "basic",
    iconUrl: "icons/icon128.png",
    title,
    message,
    // 通知一直留着等他点掉，别闪一下就没了——右键操作全靠这条反馈
    requireInteraction: true,
  });
}

async function copyText(text) {
  return qCopyText(text);
}

async function uploadBlobDirect(blob, filename) {
  const text = await qUploadBlob(blob, filename);
  if (await copyText(text)) notify("上传成功，链接已复制 ✓", text);
  else notify("上传成功，但复制失败（链接在下面）", text);
  return text;
}

chrome.contextMenus.onClicked.addListener(async (info) => {
  if (!info.srcUrl) return;
  const cfg = await qGetConfig();
  if (!cfg.token) {
    notify("轻图床助手", "还没有设置 token，先打开扩展设置填入 PicGo token");
    chrome.runtime.openOptionsPage();
    return;
  }
  try {
    const resp = await fetch(info.srcUrl);
    if (!resp.ok) throw new Error("取图失败 HTTP " + resp.status);
    const blob = await resp.blob();
    if (!blob.type.startsWith("image/")) throw new Error("这不是图片");
    if (info.menuItemId === "qing-mosaic-image") {
      if (!qIsMosaicable(blob)) {
        // GIF 动图、AVIF 等进不了编辑器，直接上传，一次通知说明
        const text = await qUploadBlob(blob, qMosaicName(info.srcUrl, blob.type));
        if (await copyText(text)) notify("这张图不支持打码，已直接上传，链接已复制 ✓", text);
        else notify("这张图不支持打码，已直接上传，但复制失败", text);
        return;
      }
      // 编辑页自己按原图地址取图，不在 SW 里建 blob: URL（那路打不开编辑页）
      const name = qMosaicName(info.srcUrl, blob.type);
      if (info.srcUrl.startsWith("data:") || info.srcUrl.length > 2000) {
        const text = await qUploadBlob(blob, name);
        if (await copyText(text)) notify("打不开编辑页，已直接上传，链接已复制 ✓", text);
        else notify("打不开编辑页，已直接上传，但复制失败", text);
        return;
      }
      try {
        const q = "?src=" + encodeURIComponent(info.srcUrl) +
          "&name=" + encodeURIComponent(name);
        await chrome.tabs.create({ url: chrome.runtime.getURL("mosaic.html") + q });
      } catch (e) {
        // 打不开编辑页也别静默无反应：直接上传，通知里说清楚
        const text = await qUploadBlob(blob, name);
        if (await copyText(text)) notify("打不开编辑页，已直接上传，链接已复制 ✓", text);
        else notify("打不开编辑页，已直接上传，但复制失败", text);
      }
      return;
    }
    if (info.menuItemId === "qing-upload-image") {
      await uploadBlobDirect(blob, qMosaicName(info.srcUrl, blob.type));
    }
  } catch (e) {
    notify("上传失败", e.message);
  }
});
