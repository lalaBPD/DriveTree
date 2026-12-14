import { spawnSync } from 'node:child_process';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import zlib from 'node:zlib';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const rootDir = path.resolve(__dirname, '..');
const buildDir = path.join(rootDir, 'build');
const iconPath = path.join(buildDir, 'icon.ico');
const csPath = path.join(rootDir, 'launcher', 'DriveTreeLauncher.cs');
const outExePath = path.join(rootDir, 'DriveTree.exe');

// Standard CRC32 table for PNG chunks
const CRC_TABLE = (() => {
  const table = new Uint32Array(256);
  for (let n = 0; n < 256; n += 1) {
    let c = n;
    for (let k = 0; k < 8; k += 1) {
      c = (c & 1) !== 0 ? 0xedb88320 ^ (c >>> 1) : c >>> 1;
    }
    table[n] = c >>> 0;
  }
  return table;
})();

function crc32(buf) {
  let c = 0xffffffff;
  for (let i = 0; i < buf.length; i += 1) {
    c = CRC_TABLE[(c ^ buf[i]) & 0xff] ^ (c >>> 8);
  }
  return (c ^ 0xffffffff) >>> 0;
}

function makePngChunk(type, data) {
  const lenBuf = Buffer.alloc(4);
  lenBuf.writeUInt32BE(data.length, 0);
  const typeBuf = Buffer.from(type, 'ascii');
  const crcBuf = Buffer.alloc(4);
  const crcVal = crc32(Buffer.concat([typeBuf, data]));
  crcBuf.writeUInt32BE(crcVal, 0);
  return Buffer.concat([lenBuf, typeBuf, data, crcBuf]);
}

function signedDistRoundedRect(x, y, cx, cy, halfW, halfH, r) {
  const dx = Math.abs(x - cx) - halfW + r;
  const dy = Math.abs(y - cy) - halfH + r;
  const outDist = Math.hypot(Math.max(dx, 0), Math.max(dy, 0));
  const inDist = Math.min(Math.max(dx, dy), 0);
  return outDist + inDist - r;
}

function isInsideLetterD(x, y) {
  // Coordinates centered around (32, 32) on a 64x64 canvas
  const left = 21;
  const top = 16;
  const bottom = 48;
  const stemRight = 28;
  const cy = 32;

  if (y < top || y > bottom || x < left) return false;
  // Vertical stem
  if (x <= stemRight) return true;

  // Outer and inner semi-ellipses forming the curved bowl of 'D'
  const outerRx = 16;
  const outerRy = 16;
  const innerRx = 9;
  const innerRy = 9.5;
  const dx = x - stemRight;
  const dy = y - cy;

  const inOuter = (dx * dx) / (outerRx * outerRx) + (dy * dy) / (outerRy * outerRy) <= 1.0;
  const inInner = (dx * dx) / (innerRx * innerRx) + (dy * dy) / (innerRy * innerRy) <= 1.0;
  return inOuter && !inInner;
}

function generateIconPng(size = 64) {
  const stride = size * 4 + 1;
  const raw = Buffer.alloc(stride * size);

  for (let y = 0; y < size; y += 1) {
    const rowOffset = y * stride;
    raw[rowOffset] = 0; // PNG filter type 0 (None)
    for (let x = 0; x < size; x += 1) {
      const pxOffset = rowOffset + 1 + x * 4;
      const d = signedDistRoundedRect(x + 0.5, y + 0.5, size / 2, size / 2, 29, 29, 13);

      // Anti-aliased outer rounded square alpha
      const bgAlpha = Math.max(0, Math.min(1, 0.5 - d));
      if (bgAlpha <= 0) {
        raw[pxOffset] = 0;
        raw[pxOffset + 1] = 0;
        raw[pxOffset + 2] = 0;
        raw[pxOffset + 3] = 0;
        continue;
      }

      // Blue (#3b82f6) to Purple (#8b5cf6) diagonal gradient
      const t = Math.max(0, Math.min(1, (x + y) / (size * 2)));
      let r = Math.round(59 * (1 - t) + 139 * t);
      let g = Math.round(130 * (1 - t) + 92 * t);
      let b = Math.round(246 * (1 - t) + 246 * t);

      // 4x4 supersampling for crisp white 'D' glyph
      let cov = 0;
      for (let sy = 0; sy < 4; sy += 1) {
        for (let sx = 0; sx < 4; sx += 1) {
          if (isInsideLetterD(x + (sx + 0.5) / 4, y + (sy + 0.5) / 4)) {
            cov += 1;
          }
        }
      }
      const fgAlpha = cov / 16;
      if (fgAlpha > 0) {
        r = Math.round(r * (1 - fgAlpha) + 255 * fgAlpha);
        g = Math.round(g * (1 - fgAlpha) + 255 * fgAlpha);
        b = Math.round(b * (1 - fgAlpha) + 255 * fgAlpha);
      }

      raw[pxOffset] = r;
      raw[pxOffset + 1] = g;
      raw[pxOffset + 2] = b;
      raw[pxOffset + 3] = Math.round(bgAlpha * 255);
    }
  }

  const signature = Buffer.from([137, 80, 78, 71, 13, 10, 26, 10]);
  const ihdr = Buffer.alloc(13);
  ihdr.writeUInt32BE(size, 0);
  ihdr.writeUInt32BE(size, 4);
  ihdr[8] = 8; // bit depth
  ihdr[9] = 6; // RGBA
  ihdr[10] = 0;
  ihdr[11] = 0;
  ihdr[12] = 0;

  const idat = zlib.deflateSync(raw, { level: 9 });
  return Buffer.concat([
    signature,
    makePngChunk('IHDR', ihdr),
    makePngChunk('IDAT', idat),
    makePngChunk('IEND', Buffer.alloc(0)),
  ]);
}

function writePngIco(destPath) {
  const png = generateIconPng(64);
  const header = Buffer.alloc(6);
  header.writeUInt16LE(0, 0); // reserved
  header.writeUInt16LE(1, 2); // type = ICO
  header.writeUInt16LE(1, 4); // count = 1

  const entry = Buffer.alloc(16);
  entry[0] = 64; // width
  entry[1] = 64; // height
  entry[2] = 0; // palette count
  entry[3] = 0; // reserved
  entry.writeUInt16LE(1, 4); // color planes
  entry.writeUInt16LE(32, 6); // bpp
  entry.writeUInt32LE(png.length, 8); // image size
  entry.writeUInt32LE(22, 12); // offset (6 + 16)

  fs.mkdirSync(path.dirname(destPath), { recursive: true });
  fs.writeFileSync(destPath, Buffer.concat([header, entry, png]));
}

function main() {
  if (process.platform !== 'win32') {
    throw new Error('DriveTree.exe launcher builder only supports Windows.');
  }

  console.log('[DriveTree] Generating build/icon.ico...');
  writePngIco(iconPath);

  const cscPath = 'C:\\Windows\\Microsoft.NET\\Framework64\\v4.0.30319\\csc.exe';
  if (!fs.existsSync(cscPath)) {
    throw new Error(`找不到 .NET 编译器: ${cscPath}`);
  }
  if (!fs.existsSync(csPath)) {
    throw new Error(`找不到启动器源码: ${csPath}`);
  }

  console.log('[DriveTree] Compiling DriveTree.exe...');
  const res = spawnSync(
    cscPath,
    [
      '/nologo',
      '/target:winexe',
      '/optimize+',
      `/win32icon:${iconPath}`,
      `/out:${outExePath}`,
      '/r:System.Windows.Forms.dll',
      csPath,
    ],
    { cwd: rootDir, encoding: 'utf-8' }
  );

  if (res.stdout) process.stdout.write(res.stdout);
  if (res.stderr) process.stderr.write(res.stderr);

  if (res.status !== 0) {
    process.exit(res.status ?? 1);
  }
  console.log(`[DriveTree] Launcher built successfully: ${outExePath}`);
}

main();
