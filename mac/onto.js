// osascript -l JavaScript onto.js SCREEN PAGE X Y OUT : lays the picture PAGE onto the picture SCREEN, X and Y from its
// top left corner, and writes OUT as a JPEG. macOS's own frameworks, nothing installed.
ObjC.import('AppKit');
function run([screen, page, x, y, out]) {
  const load = (f) => { const d = $.NSData.dataWithContentsOfFile(f), r = $.NSBitmapImageRep.imageRepWithData(d); if (r.isNil()) throw new Error('no picture: ' + f); return r; };
  const a = load(screen), b = load(page), w = Number(a.pixelsWide), h = Number(a.pixelsHigh), pw = Number(b.pixelsWide), ph = Number(b.pixelsHigh);
  const o = $.NSBitmapImageRep.alloc.initWithBitmapDataPlanesPixelsWidePixelsHighBitsPerSampleSamplesPerPixelHasAlphaIsPlanarColorSpaceNameBytesPerRowBitsPerPixel(null, w, h, 8, 4, true, false, $.NSCalibratedRGBColorSpace, 0, 0);
  $.NSGraphicsContext.saveGraphicsState;
  $.NSGraphicsContext.setCurrentContext($.NSGraphicsContext.graphicsContextWithBitmapImageRep(o));
  a.drawInRect($.NSMakeRect(0, 0, w, h));
  b.drawInRect($.NSMakeRect(Number(x), h - Number(y) - ph, pw, ph));
  $.NSGraphicsContext.restoreGraphicsState;
  const jpg = o.representationUsingTypeProperties($.NSBitmapImageFileTypeJPEG, $({ NSImageCompressionFactor: 0.85 }));
  if (!jpg.writeToFileAtomically(out, true)) throw new Error('could not write ' + out);
  return `${w}x${h}`;
}
