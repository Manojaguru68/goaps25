const zlib = require("zlib");

// CRC32 table for PNG chunk checksums
const CRC_TABLE = (() => {
  const t = new Uint32Array(256);
  for (let n = 0; n < 256; n++) {
    let c = n;
    for (let k = 0; k < 8; k++) {
      c = c & 1 ? 0xedb88320 ^ (c >>> 1) : c >>> 1;
    }
    t[n] = c >>> 0;
  }
  return t;
})();

function crc32(buf) {
  let c = 0xffffffff;
  for (let i = 0; i < buf.length; i++) {
    c = CRC_TABLE[(c ^ buf[i]) & 0xff] ^ (c >>> 8);
  }
  return (c ^ 0xffffffff) >>> 0;
}

function pngChunk(type, data) {
  const typeBuf = Buffer.from(type, "ascii");
  const len = Buffer.alloc(4);
  len.writeUInt32BE(data.length, 0);
  const crcInput = Buffer.concat([typeBuf, data]);
  const crcBuf = Buffer.alloc(4);
  crcBuf.writeUInt32BE(crc32(crcInput), 0);
  return Buffer.concat([len, typeBuf, data, crcBuf]);
}

function encodePNG(width, height, rgbBuffer) {
  const sig = Buffer.from([137, 80, 78, 71, 13, 10, 26, 10]);
  const ihdr = Buffer.alloc(13);
  ihdr.writeUInt32BE(width, 0);
  ihdr.writeUInt32BE(height, 4);
  ihdr[8] = 8; // bit depth
  ihdr[9] = 2; // RGB
  ihdr[10] = 0;
  ihdr[11] = 0;
  ihdr[12] = 0;

  const stride = width * 3;
  const raw = Buffer.alloc((stride + 1) * height);
  for (let y = 0; y < height; y++) {
    const rowStart = y * (stride + 1);
    raw[rowStart] = 0; // filter None
    rgbBuffer.copy(raw, rowStart + 1, y * stride, (y + 1) * stride);
  }
  const idat = zlib.deflateSync(raw);
  return Buffer.concat([
    sig,
    pngChunk("IHDR", ihdr),
    pngChunk("IDAT", idat),
    pngChunk("IEND", Buffer.alloc(0)),
  ]);
}

// 5x7 crisp bitmap font for captcha & placeholder avatars
const FONT5X7 = {
  "0": ["01110", "10001", "10011", "10101", "11001", "10001", "01110"],
  "1": ["00100", "01100", "00100", "00100", "00100", "00100", "01110"],
  "2": ["01110", "10001", "00001", "00110", "01000", "10000", "11111"],
  "3": ["11110", "00001", "00001", "01110", "00001", "00001", "11110"],
  "4": ["00010", "00110", "01010", "10010", "11111", "00010", "00010"],
  "5": ["11111", "10000", "11110", "00001", "00001", "10001", "01110"],
  "6": ["00110", "01000", "10000", "11110", "10001", "10001", "01110"],
  "7": ["11111", "00001", "00010", "00100", "01000", "01000", "01000"],
  "8": ["01110", "10001", "10001", "01110", "10001", "10001", "01110"],
  "9": ["01110", "10001", "10001", "01111", "00001", "00010", "01100"],
  "+": ["00000", "00100", "00100", "11111", "00100", "00100", "00000"],
  "-": ["00000", "00000", "00000", "11111", "00000", "00000", "00000"],
  "=": ["00000", "00000", "11111", "00000", "11111", "00000", "00000"],
  " ": ["00000", "00000", "00000", "00000", "00000", "00000", "00000"],
};

function setPixel(buf, w, h, x, y, r, g, b) {
  if (x < 0 || y < 0 || x >= w || y >= h) return;
  const idx = (y * w + x) * 3;
  buf[idx] = r;
  buf[idx + 1] = g;
  buf[idx + 2] = b;
}

// Render 110x40 black box with white slanted math text & diagonal strike line matching live GOAPS 2025
function renderCaptchaPNG(expr) {
  const w = 110;
  const h = 40;
  const buf = Buffer.alloc(w * h * 3, 0); // pure black background

  const scale = 3;
  let cursorX = 10;
  const baseY = 10;

  for (const ch of expr) {
    const glyph = FONT5X7[ch] || FONT5X7[" "];
    if (ch === " ") {
      cursorX += 5;
      continue;
    }
    for (let gy = 0; gy < 7; gy++) {
      for (let gx = 0; gx < 5; gx++) {
        if (glyph[gy][gx] === "1") {
          // slight italic slant to match GOAPS captcha style
          const slant = Math.round((6 - gy) * 0.4);
          for (let sy = 0; sy < scale; sy++) {
            for (let sx = 0; sx < scale; sx++) {
              setPixel(buf, w, h, cursorX + gx * scale + slant + sx, baseY + gy * scale + sy, 255, 255, 255);
            }
          }
        }
      }
    }
    cursorX += ch === "+" || ch === "-" || ch === "=" ? 17 : 18;
  }

  // Subtle white diagonal line across top-left like live GOAPS captcha
  for (let i = 0; i < 40; i++) {
    setPixel(buf, w, h, 34 - i, i, 255, 255, 255);
    setPixel(buf, w, h, 35 - i, i, 255, 255, 255);
  }

  return encodePNG(w, h, buf);
}

// Placeholder candidate photograph PNG (200x240 passport style)
function renderDemoPhotoPNG(isScribe = false) {
  const w = 200;
  const h = 240;
  const buf = Buffer.alloc(w * h * 3);
  const bg = isScribe ? [238, 242, 247] : [244, 247, 241];
  for (let y = 0; y < h; y++) {
    for (let x = 0; x < w; x++) {
      setPixel(buf, w, h, x, y, bg[0], bg[1], bg[2]);
    }
  }
  const cx = 100;
  // Shoulders
  const coat = isScribe ? [45, 72, 102] : [44, 58, 19];
  for (let y = 148; y < h; y++) {
    for (let x = 34; x < 166; x++) {
      const dx = (x - cx) / 66;
      const dy = (y - 238) / 90;
      if (dx * dx + dy * dy <= 1.0) {
        setPixel(buf, w, h, x, y, coat[0], coat[1], coat[2]);
      }
    }
  }
  // Collar shirt
  for (let y = 146; y < 178; y++) {
    for (let x = 82; x < 118; x++) {
      if (Math.abs(x - cx) < 18 - (y - 146) * 0.4) {
        setPixel(buf, w, h, x, y, 255, 255, 255);
      }
    }
  }
  // Neck & head
  for (let y = 122; y < 156; y++) {
    for (let x = 86; x < 114; x++) {
      setPixel(buf, w, h, x, y, 212, 166, 134);
    }
  }
  for (let y = 50; y < 138; y++) {
    for (let x = 58; x < 142; x++) {
      const dx = (x - cx) / 36;
      const dy = (y - 94) / 42;
      if (dx * dx + dy * dy <= 1.0) {
        if (y < 76) {
          setPixel(buf, w, h, x, y, 36, 30, 28);
        } else {
          setPixel(buf, w, h, x, y, 224, 178, 144);
        }
      }
    }
  }
  // Border
  for (let x = 0; x < w; x++) {
    setPixel(buf, w, h, x, 0, 180, 190, 175);
    setPixel(buf, w, h, x, h - 1, 180, 190, 175);
  }
  for (let y = 0; y < h; y++) {
    setPixel(buf, w, h, 0, y, 180, 190, 175);
    setPixel(buf, w, h, w - 1, y, 180, 190, 175);
  }
  return encodePNG(w, h, buf);
}

// Placeholder signature PNG (240x80)
function renderDemoSignPNG(isScribe = false) {
  const w = 240;
  const h = 80;
  const buf = Buffer.alloc(w * h * 3, 255);
  const ink = isScribe ? [25, 45, 110] : [18, 28, 65];
  // Smooth stylized cursive stroke
  for (let t = 0; t <= 900; t++) {
    const u = t / 900;
    const x = Math.round(28 + u * 182 + Math.sin(u * 26) * 8);
    const y = Math.round(44 - Math.sin(u * 19) * 16 - Math.cos(u * 7) * 5);
    for (let dy = -1; dy <= 1; dy++) {
      for (let dx = -1; dx <= 1; dx++) {
        setPixel(buf, w, h, x + dx, y + dy, ink[0], ink[1], ink[2]);
      }
    }
  }
  // Underline flourish
  for (let x = 36; x < 204; x++) {
    const y = Math.round(62 - Math.sin(((x - 36) / 168) * Math.PI) * 4);
    setPixel(buf, w, h, x, y, ink[0], ink[1], ink[2]);
    setPixel(buf, w, h, x, y + 1, ink[0], ink[1], ink[2]);
  }
  return encodePNG(w, h, buf);
}

function jpegSize(buf) {
  if (!buf || buf.length < 4 || buf[0] !== 0xff || buf[1] !== 0xd8) return null;
  let i = 2;
  while (i + 8 < buf.length) {
    if (buf[i] !== 0xff) {
      i++;
      continue;
    }
    while (i < buf.length && buf[i] === 0xff) i++;
    if (i >= buf.length) break;
    const marker = buf[i++];
    if (marker === 0xd8 || marker === 0xd9) continue;
    if (marker === 0x01 || (marker >= 0xd0 && marker <= 0xd7)) continue;
    if (i + 1 >= buf.length) break;
    const len = buf.readUInt16BE(i);
    if (marker >= 0xc0 && marker <= 0xc3 && i + 6 < buf.length) {
      return { h: buf.readUInt16BE(i + 3), w: buf.readUInt16BE(i + 5), components: buf[i + 7] };
    }
    i += len;
  }
  return null;
}

function pdfEscape(str) {
  return String(str || "")
    .replace(/\\/g, "\\\\")
    .replace(/\(/g, "\\(")
    .replace(/\)/g, "\\)")
    .replace(/[^\x20-\x7e]/g, " ");
}

// Pure-Node clean A4 PDF generator (Helvetica + bordered header + structured lines)
function generatePDF({
  title,
  subtitle,
  lines = [],
  footer = "GATE 2025 - Organising Institute: Indian Institute of Technology Roorkee",
  images = [],
}) {
  const cmds = [];
  // Header banner
  cmds.push("0.173 0.227 0.075 rg"); // #2c3a13
  cmds.push("36 746 523 56 re f");
  cmds.push("1 1 1 rg");
  cmds.push("BT /F2 15 Tf 48 782 Td (" + pdfEscape(title) + ") Tj ET");
  cmds.push("BT /F1 10 Tf 48 762 Td (" + pdfEscape(subtitle) + ") Tj ET");

  // Outer content border
  cmds.push("0.173 0.227 0.075 RG 1 w");
  cmds.push("36 72 523 664 re S");

  // Body lines
  cmds.push("0 0 0 rg");
  let y = 714;
  for (const item of lines) {
    if (y < 92) break;
    if (item && typeof item === "object" && item.heading) {
      cmds.push("0.922 0.953 0.867 rg"); // #ebf3dd
      cmds.push(`44 ${y - 6} 507 20 re f`);
      cmds.push("0.118 0.157 0.047 rg");
      cmds.push(`BT /F2 11 Tf 52 ${y} Td (${pdfEscape(item.heading)}) Tj ET`);
      cmds.push("0 0 0 rg");
      y -= 28;
    } else if (item && typeof item === "object" && "label" in item) {
      cmds.push(`BT /F2 10 Tf 52 ${y} Td (${pdfEscape(item.label)}) Tj ET`);
      cmds.push(`BT /F1 10 Tf 230 ${y} Td (${pdfEscape(item.value)}) Tj ET`);
      y -= 18;
    } else {
      const text = String(item || "");
      cmds.push(`BT /F1 10 Tf 52 ${y} Td (${pdfEscape(text)}) Tj ET`);
      y -= 16;
    }
  }

  // Footer
  cmds.push("0.35 0.35 0.35 rg");
  cmds.push(`BT /F1 9 Tf 36 52 Td (${pdfEscape(footer)}) Tj ET`);

  const imgs = (images || []).filter((im) => im && im.data && im.data.length && im.w && im.h);
  imgs.forEach((im, idx) => {
    cmds.push("0.173 0.227 0.075 RG 0.8 w");
    cmds.push(`${im.x - 1} ${im.y - 1} ${im.dw + 2} ${im.dh + 2} re S`);
    cmds.push(`q ${im.dw} 0 0 ${im.dh} ${im.x} ${im.y} cm /Im${idx + 1} Do Q`);
  });

  const stream = Buffer.from(cmds.join("\n"), "ascii");
  const xobjectRefs = imgs.map((_, idx) => `/Im${idx + 1} ${7 + idx} 0 R`).join(" ");
  const xobjectDict = imgs.length ? ` /XObject << ${xobjectRefs} >>` : "";
  const objects = [
    Buffer.from("1 0 obj\n<< /Type /Catalog /Pages 2 0 R >>\nendobj\n", "ascii"),
    Buffer.from("2 0 obj\n<< /Type /Pages /Kids [3 0 R] /Count 1 >>\nendobj\n", "ascii"),
    Buffer.from(
      `3 0 obj\n<< /Type /Page /Parent 2 0 R /MediaBox [0 0 595 842] /Resources << /Font << /F1 4 0 R /F2 5 0 R >>${xobjectDict} >> /Contents 6 0 R >>\nendobj\n`,
      "ascii"
    ),
    Buffer.from("4 0 obj\n<< /Type /Font /Subtype /Type1 /BaseFont /Helvetica >>\nendobj\n", "ascii"),
    Buffer.from("5 0 obj\n<< /Type /Font /Subtype /Type1 /BaseFont /Helvetica-Bold >>\nendobj\n", "ascii"),
    Buffer.concat([
      Buffer.from(`6 0 obj\n<< /Length ${stream.length} >>\nstream\n`, "ascii"),
      stream,
      Buffer.from("\nendstream\nendobj\n", "ascii"),
    ]),
  ];
  imgs.forEach((im, idx) => {
    objects.push(
      Buffer.concat([
        Buffer.from(
          `${7 + idx} 0 obj\n<< /Type /XObject /Subtype /Image /Width ${im.w} /Height ${im.h} /ColorSpace /DeviceRGB /BitsPerComponent 8 /Filter /DCTDecode /Length ${im.data.length} >>\nstream\n`,
          "ascii"
        ),
        im.data,
        Buffer.from("\nendstream\nendobj\n", "ascii"),
      ])
    );
  });

  let pdf = Buffer.from("%PDF-1.4\n", "ascii");
  const offsets = [0];
  for (const obj of objects) {
    offsets.push(pdf.length);
    pdf = Buffer.concat([pdf, obj]);
  }
  let xref = `xref\n0 ${objects.length + 1}\n0000000000 65535 f \n`;
  for (let i = 1; i < offsets.length; i++) {
    xref += String(offsets[i]).padStart(10, "0") + " 00000 n \n";
  }
  xref += `trailer\n<< /Size ${objects.length + 1} /Root 1 0 R >>\nstartxref\n${pdf.length}\n%%EOF\n`;
  return Buffer.concat([pdf, Buffer.from(xref, "ascii")]);
}

module.exports = {
  renderCaptchaPNG,
  renderDemoPhotoPNG,
  renderDemoSignPNG,
  generatePDF,
  jpegSize,
};
