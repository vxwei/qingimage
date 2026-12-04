"use strict";
// Mosaic editor page for the QingImage extension.
// The image arrives in ?src=: the popup passes a blob: URL, the right-click
// menu passes the original image URL; this page fetches it and draws
// rectangles over regions to pixelate, then uploads the result with
// qUploadBlob. Processing happens only in this page; the original image
// is never uploaded.
// (Do NOT pass the image as a Blob through chrome.runtime.sendMessage:
// extension messages must be JSON-serializable and a Blob arrives as an
// empty object — that was the 1.1 bug: blank editor page, no error.)
const $ = s => document.querySelector(s);
let mz = null;

function setStatus(msg, ok) {
  const el = $("#status");
  el.textContent = msg || "";
  el.className = ok === true ? "ok" : ok === false ? "err" : "";
}

// 把 (sx,sy,sw,sh) 这块区域打成马赛克：先缩成小图再放大，关掉平滑就是颗粒
function pixelateRegion(ctx, sx, sy, sw, sh, block) {
  if (sw < 2 || sh < 2) return;
  const bw = Math.max(1, Math.round(sw / block)), bh = Math.max(1, Math.round(sh / block));
  const tmp = document.createElement("canvas");
  tmp.width = bw; tmp.height = bh;
  const tctx = tmp.getContext("2d");
  tctx.drawImage(ctx.canvas, sx, sy, sw, sh, 0, 0, bw, bh);
  ctx.imageSmoothingEnabled = false;
  ctx.drawImage(tmp, 0, 0, bw, bh, sx, sy, sw, sh);
  ctx.imageSmoothingEnabled = true;
}

function drawMosaic() {
  if (!mz) return;
  const { ctx, cv, bitmap, rects, size } = mz;
  ctx.clearRect(0, 0, cv.width, cv.height);
  ctx.drawImage(bitmap, 0, 0, cv.width, cv.height);
  ctx.lineWidth = 2;
  rects.forEach(r => {
    pixelateRegion(ctx, r.x, r.y, r.w, r.h, size);
    ctx.strokeStyle = "rgba(220,38,38,.9)";
    ctx.strokeRect(r.x + 1, r.y + 1, r.w - 2, r.h - 2);
  });
  if (mz.drag) {
    const r = normRect(mz.drag);
    ctx.strokeStyle = "rgba(220,38,38,.9)";
    ctx.setLineDash([6, 4]);
    ctx.strokeRect(r.x, r.y, r.w, r.h);
    ctx.setLineDash([]);
  }
}

function updateCount() {
  $("#count").textContent = "已框 " + (mz ? mz.rects.length : 0) + " 处";
}

function canvasPos(e) {
  const cv = $("#cv");
  const r = cv.getBoundingClientRect();
  return { x: (e.clientX - r.left) * (cv.width / r.width), y: (e.clientY - r.top) * (cv.height / r.height) };
}

function normRect(d) {
  return {
    x: Math.round(Math.min(d.x0, d.x)), y: Math.round(Math.min(d.y0, d.y)),
    w: Math.round(Math.abs(d.x - d.x0)), h: Math.round(Math.abs(d.y - d.y0))
  };
}

$("#cv").addEventListener("pointerdown", e => {
  if (!mz) return;
  e.preventDefault();
  $("#cv").setPointerCapture(e.pointerId);
  const p = canvasPos(e);
  mz.drag = { x0: p.x, y0: p.y, x: p.x, y: p.y };
});
$("#cv").addEventListener("pointermove", e => {
  if (!mz || !mz.drag) return;
  const p = canvasPos(e);
  mz.drag.x = p.x; mz.drag.y = p.y;
  drawMosaic();
});
$("#cv").addEventListener("pointerup", () => {
  if (!mz || !mz.drag) return;
  const r = normRect(mz.drag);
  mz.drag = null;
  if (r.w >= 8 && r.h >= 8) { mz.rects.push(r); updateCount(); }
  drawMosaic();
});
$("#size").oninput = e => {
  $("#sizeVal").textContent = e.target.value + "px";
  if (mz) { mz.size = +e.target.value; drawMosaic(); }
};
$("#undo").onclick = () => { if (mz) { mz.rects.pop(); updateCount(); drawMosaic(); } };
$("#clear").onclick = () => { if (mz) { mz.rects = []; updateCount(); drawMosaic(); } };
$("#closeBtn").onclick = () => window.close();
$("#resultLink").onclick = async () => {
  const ok = await qCopyText($("#resultLink").textContent);
  setStatus(ok ? "已复制 ✓" : "复制失败，请手动选中链接复制", ok);
};

async function uploadBlob(blob, name) {
  $("#apply").disabled = true;
  $("#skip").disabled = true;
  setStatus("正在上传…");
  try {
    const text = await qUploadBlob(blob, name);
    const ok = await qCopyText(text);
    $("#resultLink").textContent = text;
    $("#result").classList.remove("hidden");
    setStatus(ok ? "已上传，链接已复制 ✓" : "已上传，但自动复制失败——点下面的链接即可复制", ok);
  } catch (e) {
    setStatus(e.message, false);
    $("#apply").disabled = false;
    $("#skip").disabled = false;
  }
}

$("#skip").onclick = () => { if (mz) uploadBlob(mz.file, mz.name); };
$("#apply").onclick = async () => {
  if (!mz) return;
  const { file, name, bitmap, rects, size, scale } = mz;
  if (!rects.length) { uploadBlob(file, name); return; }
  // 全分辨率渲染：显示用的颗粒按比例放大到原图尺寸
  const full = document.createElement("canvas");
  full.width = bitmap.width; full.height = bitmap.height;
  const fctx = full.getContext("2d");
  fctx.drawImage(bitmap, 0, 0);
  rects.forEach(r => {
    pixelateRegion(fctx,
      Math.round(r.x / scale), Math.round(r.y / scale),
      Math.round(r.w / scale), Math.round(r.h / scale),
      Math.max(2, Math.round(size / scale)));
  });
  const isPng = file.type === "image/png";
  const type = isPng ? "image/png" : "image/jpeg";
  const blob = await new Promise(res => full.toBlob(res, type, 0.92));
  if (!blob) { setStatus("处理失败，请点「直接上传」", false); return; }
  const outName = name.replace(/\.[^.]+$/, "") + (isPng ? ".png" : ".jpg");
  uploadBlob(blob, outName);
};

// 从 ?src=<blob URL> 取待打码图片；任何一步失败都要在页面上报错，
// 再也不能静默白屏。
(async () => {
  const qs = new URLSearchParams(location.search);
  const src = qs.get("src");
  const fail = (msg) => {
    setStatus(msg, false);
    $("#apply").disabled = true;
    $("#skip").disabled = true;
  };
  if (!src) {
    fail("图片已过期或取不到，请回到插件弹窗重新选择");
    return;
  }
  let file = null;
  try {
    const resp = await fetch(src);
    file = await resp.blob();
    if (src.startsWith("blob:")) URL.revokeObjectURL(src);
    if (!file || !file.size || !file.type.startsWith("image/")) throw new Error("not an image");
  } catch (e) {
    fail("取不到图片，请回到插件弹窗重新选择");
    return;
  }
  const name = qs.get("name") || "image.png";
  let bitmap = null;
  try {
    bitmap = await createImageBitmap(file, { imageOrientation: "from-image" });
  } catch (e) {
    try {
      const url = URL.createObjectURL(file);
      bitmap = await new Promise((res, rej) => {
        const im = new Image();
        im.onload = () => res(im);
        im.onerror = () => rej(new Error("decode failed"));
        im.src = url;
      });
    } catch (e2) {
      fail("图片解码失败，请换一张图重试");
      return;
    }
  }
  const cv = $("#cv");
  const scale = Math.min(1, 1000 / bitmap.width, Math.round(innerHeight * 0.65) / bitmap.height);
  cv.width = Math.max(1, Math.round(bitmap.width * scale));
  cv.height = Math.max(1, Math.round(bitmap.height * scale));
  mz = { file, name, bitmap, rects: [], size: +$("#size").value || 16, scale, cv, ctx: cv.getContext("2d"), drag: null };
  updateCount();
  drawMosaic();
})();
