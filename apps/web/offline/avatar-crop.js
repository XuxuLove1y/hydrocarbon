// 头像裁切（纯函数 + 像素启发式）：
// 1) 先用透明通道求内容包围盒，避免透明留白把头像挤小/偏到一边；
// 2) 在内容上部找肤色区域估算脸部框；有脸就按「头+肩」方形裁切（含头顶头发留白）；
// 3) 找不到脸时按内容包围盒上部裁切（不再直接拿整张原图顶部硬切）。
// 服务端在线导入仍优先用 OpenCV 人脸检测；浏览器离线导入使用本模块启发式。
export function clamp(value, min, max) { return Math.max(min, Math.min(max, Number(value) || 0)); }

export function contentBoxFromAlpha(data, width, height, threshold = 16) {
  let left = width, top = height, right = -1, bottom = -1;
  for (let y = 0; y < height; y += 1) {
    for (let x = 0; x < width; x += 1) {
      const alpha = data[(y * width + x) * 4 + 3];
      if (alpha > threshold) {
        if (x < left) left = x;
        if (x > right) right = x;
        if (y < top) top = y;
        if (y > bottom) bottom = y;
      }
    }
  }
  if (right < left || bottom < top) return { left: 0, top: 0, width, height };
  return { left, top, width: right - left + 1, height: bottom - top + 1 };
}

export function isSkinPixel(r, g, b) {
  if (!(r > 95 && g > 45 && b > 25)) return false;
  if (r <= g || r <= b) return false;
  const spread = Math.max(r, g, b) - Math.min(r, g, b);
  if (spread < 18) return false;
  // 排除偏灰/纯白/高饱和衣物：肤色通常 r 明显高于 g，g 略高于 b。
  if (g < r * 0.62 || b > g * 1.25) return false;
  return true;
}

// data: RGBA 采样图（如宽 192）；只扫描内容上部，返回采样坐标的脸部框（无脸返回 null）。
export function findFaceBoxFromRGBA(data, width, height, content = null) {
  const box = content || { left: 0, top: 0, width, height };
  const yLimit = box.top + Math.round(box.height * 0.58);
  const xs = [];
  const ys = [];
  for (let y = Math.max(0, box.top); y < Math.min(height, yLimit); y += 1) {
    for (let x = Math.max(0, box.left); x < Math.min(width, box.left + box.width); x += 1) {
      const i = (y * width + x) * 4;
      if ((data[i + 3] || 0) < 40) continue;
      if (isSkinPixel(data[i], data[i + 1], data[i + 2])) { xs.push(x); ys.push(y); }
    }
  }
  const count = xs.length;
  if (count < Math.max(18, Math.round(width * height * 0.0025))) return null;
  xs.sort((a, b) => a - b); ys.sort((a, b) => a - b);
  const q = (list, ratio) => list[Math.min(list.length - 1, Math.max(0, Math.round((list.length - 1) * ratio)))];
  const x1 = q(xs, 0.08), x2 = q(xs, 0.92), y1 = q(ys, 0.08), y2 = q(ys, 0.92);
  const face = { x: x1, y: y1, width: Math.max(1, x2 - x1 + 1), height: Math.max(1, y2 - y1 + 1), count };
  if (face.width < box.width * 0.035 || face.height < box.height * 0.025) return null;
  if (face.width > box.width * 0.72 || face.height > box.height * 0.55) return null;
  const aspect = face.width / face.height;
  if (aspect < 0.4 || aspect > 2.4) return null;
  return face;
}

export function computeAvatarCrop({ width, height, content = null, face = null } = {}) {
  const W = Math.max(1, Number(width) || 0);
  const H = Math.max(1, Number(height) || 0);
  const c = content && Number(content.width) > 0 && Number(content.height) > 0
    ? (() => {
        const left = clamp(content.left, 0, W - 1);
        const top = clamp(content.top, 0, H - 1);
        const right = clamp(content.left + content.width, left + 1, W);
        const bottom = clamp(content.top + content.height, top + 1, H);
        return { left, top, width: right - left, height: bottom - top };
      })()
    : { left: 0, top: 0, width: W, height: H };
  let side = 1;
  let sx = c.left;
  let sy = c.top;
  if (face && Number(face.width) > 0 && Number(face.height) > 0) {
    const fw = Number(face.width);
    const fh = Number(face.height);
    const faceCx = Number(face.x) + fw / 2;
    // 头肩头像：宽约 2.4 个头宽 / 2.7 个头高，至少覆盖内容宽 34%；上限为内容短边。
    side = Math.max(fw * 2.4, fh * 2.7, c.width * 0.34, c.height * 0.2);
    side = Math.min(side, c.width, c.height);
    sx = clamp(faceCx - side / 2, c.left, c.left + c.width - side);
    // 头顶留头发 + 少量呼吸空间；贴近内容顶时自然贴顶。
    sy = clamp(Number(face.y) - fh * 0.82, c.top, c.top + c.height - side);
  } else {
    side = Math.max(1, Math.min(c.width * 0.64, c.height * 0.44));
    sx = c.left + (c.width - side) / 2;
    sy = c.top + Math.min(c.height - side, Math.max(0, c.height * 0.02));
  }
  side = Math.max(1, Math.min(side, c.width, c.height));
  sx = clamp(sx, c.left, c.left + c.width - side);
  sy = clamp(sy, c.top, c.top + c.height - side);
  return { sx: Math.round(sx), sy: Math.round(sy), side: Math.round(side), faceFound: Boolean(face), content: c };
}
