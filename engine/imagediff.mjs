// Where two pictures of the same size differ.
//
// Used to answer a step with only the part of the window that changed (session.mjs), and meant for comparing
// two versions of a page the same way. The comparison runs inside a browser page (a canvas reads the pixels),
// so it needs no image library.
//
// The picture is divided into small cells. A cell counts as changed when its pixels differ clearly: a few
// pixels by a lot, or all of them a little on average. One pixel a shade off (the noise of text smoothing or of
// JPEG compression) does not count.

// Runs in the page. a, b: base64 JPEG or PNG. Returns
//   { sizeChanged: true, size }                      the two are not the same size
//   { same: true, size }                             no cell changed
//   { same: false, size, cells, fraction, box: [x, y, w, h], crop }   crop: base64 JPEG of b inside the box (padded)
export const compareInPage = async ({ a, b, cell = 8, strong = 32, strongPixels = 3, mean = 8, pad = 24, quality = 0.86, type = 'jpeg' }) => {
  const load = async (b64) => {
    const img = new Image();
    await new Promise((ok, fail) => { img.onload = ok; img.onerror = () => fail(new Error('a picture could not be decoded')); img.src = `data:image/${type};base64,${b64}`; });
    return img;
  };
  const [ia, ib] = [await load(a), await load(b)];
  const W = ib.naturalWidth, H = ib.naturalHeight;
  if (ia.naturalWidth !== W || ia.naturalHeight !== H) return { sizeChanged: true, size: [W, H] };
  const pixels = (img) => {
    const c = Object.assign(document.createElement('canvas'), { width: W, height: H });
    const x = c.getContext('2d', { willReadFrequently: true });
    x.drawImage(img, 0, 0);
    return { canvas: c, data: x.getImageData(0, 0, W, H).data };
  };
  const A = pixels(ia).data, B = pixels(ib);
  const cols = Math.ceil(W / cell), rows = Math.ceil(H / cell);
  let cells = 0, x0 = cols, y0 = rows, x1 = -1, y1 = -1;
  for (let cy = 0; cy < rows; cy++) {
    for (let cx = 0; cx < cols; cx++) {
      let sum = 0, big = 0, n = 0;
      const yEnd = Math.min(H, (cy + 1) * cell), xEnd = Math.min(W, (cx + 1) * cell);
      for (let y = cy * cell; y < yEnd; y++) {
        for (let x = cx * cell, i = (y * W + x) * 4; x < xEnd; x++, i += 4) {
          const d = (Math.abs(A[i] - B.data[i]) + Math.abs(A[i + 1] - B.data[i + 1]) + Math.abs(A[i + 2] - B.data[i + 2])) / 3;
          sum += d; n++;
          if (d > strong) big++;
        }
      }
      if (big >= strongPixels || sum / n > mean) {
        cells++;
        if (cx < x0) x0 = cx; if (cx > x1) x1 = cx; if (cy < y0) y0 = cy; if (cy > y1) y1 = cy;
      }
    }
  }
  if (!cells) return { same: true, size: [W, H] };
  const x = Math.max(0, x0 * cell - pad), y = Math.max(0, y0 * cell - pad);
  const w = Math.min(W, (x1 + 1) * cell + pad) - x, h = Math.min(H, (y1 + 1) * cell + pad) - y;
  const out = Object.assign(document.createElement('canvas'), { width: w, height: h });
  out.getContext('2d').drawImage(B.canvas, x, y, w, h, 0, 0, w, h);
  return { same: false, size: [W, H], cells, fraction: cells / (cols * rows), box: [x, y, w, h], crop: out.toDataURL('image/jpeg', quality).split(',')[1] };
};

// From Node: compare two picture files' bytes using a browser page (any page of a Chromium, Firefox or WebKit).
export async function compareImages(page, a, b, opts = {}) {
  const r = await page.evaluate(compareInPage, { a: a.toString('base64'), b: b.toString('base64'), ...opts });
  if (r.crop) r.crop = Buffer.from(r.crop, 'base64');
  return r;
}
