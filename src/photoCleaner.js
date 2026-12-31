// Gets a receipt photo ready to be read: evens out shadows and glare, and cuts
// out a straightened close-up of one line of text.

export async function openPhoto(blob, maxSide) {
  const url = URL.createObjectURL(blob);
  try {
    const img = new Image();
    img.src = url;
    await img.decode();
    const scale = Math.min(1, maxSide / Math.max(img.naturalWidth, img.naturalHeight));
    return resize(img, img.naturalWidth * scale, img.naturalHeight * scale);
  } finally {
    URL.revokeObjectURL(url);
  }
}

function blank(w, h) {
  const c = document.createElement("canvas");
  c.width = Math.max(1, Math.round(w));
  c.height = Math.max(1, Math.round(h));
  return c;
}

export function resize(source, w, h) {
  const c = blank(w, h);
  c.getContext("2d").drawImage(source, 0, 0, c.width, c.height);
  return c;
}

export function turn(photo, degrees) {
  const c = blank(photo.width, photo.height);
  const ctx = c.getContext("2d");
  ctx.fillStyle = "#777";
  ctx.fillRect(0, 0, c.width, c.height);
  ctx.translate(c.width / 2, c.height / 2);
  ctx.rotate((degrees * Math.PI) / 180);
  ctx.drawImage(photo, -c.width / 2, -c.height / 2);
  return c;
}

// Compares every dot with the brightness right around it instead of the whole
// photo, so grey print under a shadow comes out as dark as print in the light.
// `reach` is how far around to look, `dark` is how dark counts as fully black.
export function evenOut(canvas, reach, dark) {
  const ctx = canvas.getContext("2d");
  const { width: w, height: h } = canvas;
  const image = ctx.getImageData(0, 0, w, h);
  const px = image.data;
  const grey = new Float32Array(w * h);
  for (let i = 0; i < grey.length; i++) grey[i] = 0.3 * px[4 * i] + 0.59 * px[4 * i + 1] + 0.11 * px[4 * i + 2];
  const sums = new Float64Array((w + 1) * (h + 1));
  for (let y = 0; y < h; y++) {
    let row = 0;
    for (let x = 0; x < w; x++) {
      row += grey[y * w + x];
      sums[(y + 1) * (w + 1) + x + 1] = sums[y * (w + 1) + x + 1] + row;
    }
  }
  for (let y = 0; y < h; y++) {
    const top = Math.max(0, y - reach) * (w + 1), bottom = Math.min(h, y + reach + 1) * (w + 1);
    const rows = (bottom - top) / (w + 1);
    for (let x = 0; x < w; x++) {
      const left = Math.max(0, x - reach), right = Math.min(w, x + reach + 1);
      const around = (sums[bottom + right] - sums[top + right] - sums[bottom + left] + sums[top + left]) / (rows * (right - left));
      const i = 4 * (y * w + x);
      px[i] = px[i + 1] = px[i + 2] = ((grey[y * w + x] / Math.max(around, 1) - dark) / (1 - dark)) * 255;
    }
  }
  ctx.putImageData(image, 0, 0);
  return canvas;
}

// wide: extra room on the right, for faded last digits that were missed.
// box: { left, top, right, bottom, slope } on `photo`. size: height of the text
// in the close-up.
export function closeUp(photo, box, { size, blur, dark, wide }) {
  const h = box.bottom - box.top;
  const right = box.right + h * wide;
  const zoom = size / h;
  const c = blank((right - box.left + h * 2.4) * zoom, h * 2 * zoom);
  const ctx = c.getContext("2d");
  ctx.fillStyle = "#999";
  ctx.fillRect(0, 0, c.width, c.height);
  ctx.imageSmoothingQuality = "high";
  if (blur) ctx.filter = `blur(${blur}px)`;
  ctx.translate(c.width / 2, c.height / 2);
  ctx.rotate(-Math.atan(box.slope || 0));
  ctx.scale(zoom, zoom);
  ctx.drawImage(photo, -(box.left + right) / 2, -(box.top + box.bottom) / 2 - (box.slope || 0) * h);
  return evenOut(c, Math.round(size * 1.2), dark);
}

// How readable a photo is, as one number. Only good for comparing two photos of
// the same receipt. Looks for crisp edges (print in focus) in every part of the
// picture, and takes marks off for parts that are washed out or nearly black.
export function photoQuality(canvas) {
  const { width: w, height: h } = canvas;
  const px = canvas.getContext("2d").getImageData(0, 0, w, h).data;
  const raw = new Float32Array(w * h);
  for (let i = 0; i < raw.length; i++) raw[i] = 0.3 * px[4 * i] + 0.59 * px[4 * i + 1] + 0.11 * px[4 * i + 2];
  // Average each dot with its neighbours, or the grain in a dark photo looks
  // like crisp print
  const grey = new Float32Array(w * h);
  for (let y = 1; y < h - 1; y++) {
    for (let x = 1; x < w - 1; x++) {
      const i = y * w + x;
      grey[i] = (raw[i - w - 1] + raw[i - w] + raw[i - w + 1] + raw[i - 1] + raw[i] + raw[i + 1] + raw[i + w - 1] + raw[i + w] + raw[i + w + 1]) / 9;
    }
  }
  const size = Math.max(16, Math.round(Math.max(w, h) / 24));
  const edges = [];
  let lost = 0;
  for (let top = 2; top + size < h - 1; top += size) {
    for (let left = 2; left + size < w - 1; left += size) {
      let steep = 0, bright = 0, white = 0;
      for (let y = top; y < top + size; y++) {
        for (let x = left; x < left + size; x++) {
          const i = y * w + x;
          // Two dots apart, so camera grain counts for less than real print
          const dx = grey[i + 1] - grey[i - 1], dy = grey[i + w] - grey[i - w];
          const e = dx * dx + dy * dy;
          if (e > 400) steep += e; // weaker than this is grain, not print
          bright += grey[i];
          if (grey[i] > 250) white++;
        }
      }
      const dots = size * size;
      if (white / dots > 0.6 || bright / dots < 18) lost++;
      edges.push(steep / dots);
    }
  }
  if (!edges.length) return 0;
  // The busiest half of the picture. A receipt that fills the frame beats a far one.
  const print = edges.sort((a, b) => b - a).slice(0, Math.ceil(edges.length / 2));
  return Math.sqrt(print.reduce((a, b) => a + b, 0) / print.length) * (1 - 0.7 * (lost / edges.length));
}
