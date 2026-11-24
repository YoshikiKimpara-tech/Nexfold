// Nexfold のアプリアイコン (おばけ) をドット絵の原稿から生成する。
//   node scripts/icon/gen-icon.mjs
// 出力: src-tauri/icons/{32x32,64x64,128x128,128x128@2x,icon}.png, icon.ico,
//       app-icon.png (1024×1024。`pnpm tauri icon app-icon.png` の入力用。実行後にもう一度このスクリプトを流して主要ファイルを上書きする)
// ドット絵は最近傍で整数倍に拡大するだけなので、どのサイズでもにじまない。
import { deflateSync } from "node:zlib";
import { mkdirSync, writeFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";

const here = dirname(fileURLToPath(import.meta.url));
const iconsDir = join(here, "..", "..", "src-tauri", "icons");
const outDir = join(here, "out");

// ---- 原稿 ---------------------------------------------------------------
// K 輪郭 / B フォルダ背面 / F フォルダ前面 / H 前面のハイライト
// W おばけ / L おばけの影 / E 目・口 / P ほっぺ / . 透明
const palette = {
  K: "#4a3a4a",
  B: "#e6a62a",
  F: "#fbc94a",
  H: "#ffe18c",
  W: "#ffffff",
  L: "#e9e6f5",
  E: "#2b2440",
  P: "#ffb3c6",
};

// 24×24。32 の枠に 4 ドットの余白で置く (32 / 64 / 128 / 256 / 512 / 1024 用)。
// 上下の空きは 1 行ずつ (タスクバーの枠いっぱいに見えるように。空きが多いと他のアプリより小さく見える)
const ghost24 = [
  "........................",
  "........KKKKKKKK........",
  "......KKWWWWWWWLKK......",
  ".....KWWWWWWWWWWWLK.....",
  ".....KWWWWWWWWWWWLK.....",
  "....KWWWWWWWWWWWWWLK....",
  ".KKKKWWWEEWWWWEEWWLK....",
  ".KBKKWWWEEWWWWEEWWLK....",
  ".KBKKWPPWWWWWWWWPPLKKKK.",
  ".KBKKWPPWWWEWWEWPPLKBBK.",
  ".KBKKWWWWWWWEEWWWWLKBBK.",
  ".KBBKWWWWWWWWWWWWWLKBBK.",
  ".KKKKKKKKKKKKKKKKKKKKKK.",
  ".KFHHKWWKHHHHHHKWWKHHFK.",
  ".KFFFKKKKFFFFFFKKKKFFFK.",
  ".KFFFFFFFFFFFFFFFFFFFFK.",
  ".KFFFFFFFFFFFFFFFFFFFFK.",
  ".KFFFFFFFFFFFFFFFFFFFFK.",
  ".KFFFFFFFFFFFFFFFFFFFFK.",
  ".KFFFFFFFFFFFFFFFFFFFFK.",
  ".KFFFFFFFFFFFFFFFFFFFFK.",
  ".KFFFFFFFFFFFFFFFFFFFFK.",
  ".KKKKKKKKKKKKKKKKKKKKKK.",
  "........................",
];

// 16×16。ico の 16 / 20 px 用に別描き (縮小するとつぶれるため)
const ghost16 = [
  "................",
  ".....KKKKKK.....",
  "....KWWWWWLK....",
  "...KWWWWWWWLK...",
  "...KWEEWWEEWK...",
  ".KKKWEEWWEEWKK..",
  ".KBKWPWWWWPLKBK.",
  ".KBKWWWEEWWLKBK.",
  "KKKKKKKKKKKKKKKK",
  "KFHKWWKHHKWWKHFK",
  "KFFKKKKFFKKKKFFK",
  "KFFFFFFFFFFFFFFK",
  "KFFFFFFFFFFFFFFK",
  "KFFFFFFFFFFFFFFK",
  ".KKKKKKKKKKKKKK.",
  "................",
];

// ---- 描画 ---------------------------------------------------------------
function parse(rows) {
  const n = rows.length;
  for (const [i, r] of rows.entries()) {
    if (r.length !== n) throw new Error(`row ${i}: length ${r.length} != ${n}`);
    for (const c of r) if (c !== "." && !(c in palette)) throw new Error(`row ${i}: unknown ${c}`);
  }
  return rows.map((r) => r.split(""));
}

function pad(grid, size, margin) {
  const out = Array.from({ length: size }, () => Array(size).fill("."));
  grid.forEach((row, y) => row.forEach((c, x) => (out[y + margin][x + margin] = c)));
  return out;
}

function hex(c) {
  return [1, 3, 5].map((i) => parseInt(c.slice(i, i + 2), 16));
}

function raster(grid, scale) {
  const n = grid.length;
  const size = n * scale;
  const rgba = Buffer.alloc(size * size * 4);
  for (let y = 0; y < n; y++) {
    for (let x = 0; x < n; x++) {
      const c = grid[y][x];
      if (c === ".") continue;
      const [r, g, b] = hex(palette[c]);
      for (let dy = 0; dy < scale; dy++) {
        for (let dx = 0; dx < scale; dx++) {
          const o = ((y * scale + dy) * size + x * scale + dx) * 4;
          rgba[o] = r; rgba[o + 1] = g; rgba[o + 2] = b; rgba[o + 3] = 255;
        }
      }
    }
  }
  return { size, rgba };
}

// ---- PNG / ICO エンコード -------------------------------------------------
const crcTable = new Uint32Array(256).map((_, n) => {
  let c = n;
  for (let k = 0; k < 8; k++) c = c & 1 ? 0xedb88320 ^ (c >>> 1) : c >>> 1;
  return c >>> 0;
});
function crc32(buf) {
  let c = 0xffffffff;
  for (const b of buf) c = crcTable[(c ^ b) & 0xff] ^ (c >>> 8);
  return (c ^ 0xffffffff) >>> 0;
}
function chunk(type, data) {
  const len = Buffer.alloc(4);
  len.writeUInt32BE(data.length);
  const td = Buffer.concat([Buffer.from(type, "ascii"), data]);
  const crc = Buffer.alloc(4);
  crc.writeUInt32BE(crc32(td));
  return Buffer.concat([len, td, crc]);
}
function png({ size, rgba }) {
  const ihdr = Buffer.alloc(13);
  ihdr.writeUInt32BE(size, 0);
  ihdr.writeUInt32BE(size, 4);
  ihdr[8] = 8; ihdr[9] = 6; ihdr[10] = 0; ihdr[11] = 0; ihdr[12] = 0;
  const stride = size * 4;
  const raw = Buffer.alloc((stride + 1) * size);
  for (let y = 0; y < size; y++) {
    raw[y * (stride + 1)] = 0;
    rgba.copy(raw, y * (stride + 1) + 1, y * stride, (y + 1) * stride);
  }
  return Buffer.concat([
    Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]),
    chunk("IHDR", ihdr),
    chunk("IDAT", deflateSync(raw, { level: 9 })),
    chunk("IEND", Buffer.alloc(0)),
  ]);
}
// ico の従来形式エントリ (BITMAPINFOHEADER + 32bit BGRA ボトムアップ + 1bit AND マスク)。
// 256 未満は Windows の慣例どおりこの形式にする (GDI+ や古いツールは PNG 埋め込みを読めない)
function dib({ size, rgba }) {
  const hdr = Buffer.alloc(40);
  hdr.writeUInt32LE(40, 0);
  hdr.writeInt32LE(size, 4);
  hdr.writeInt32LE(size * 2, 8); // XOR + AND の高さ
  hdr.writeUInt16LE(1, 12);
  hdr.writeUInt16LE(32, 14);
  hdr.writeUInt32LE(0, 16);
  hdr.writeUInt32LE(size * size * 4, 20);
  const xor = Buffer.alloc(size * size * 4);
  const maskStride = Math.ceil(size / 32) * 4;
  const and = Buffer.alloc(maskStride * size);
  for (let y = 0; y < size; y++) {
    const src = size - 1 - y; // ボトムアップ
    for (let x = 0; x < size; x++) {
      const i = (src * size + x) * 4;
      const o = (y * size + x) * 4;
      xor[o] = rgba[i + 2]; xor[o + 1] = rgba[i + 1]; xor[o + 2] = rgba[i]; xor[o + 3] = rgba[i + 3];
      if (rgba[i + 3] === 0) and[y * maskStride + (x >> 3)] |= 0x80 >> (x & 7);
    }
  }
  return Buffer.concat([hdr, xor, and]);
}

// entries: [{size, raster}]。256 だけ PNG 埋め込み (Vista 以降対応)、それ未満は DIB
function ico(entries) {
  const header = Buffer.alloc(6);
  header.writeUInt16LE(0, 0);
  header.writeUInt16LE(1, 2);
  header.writeUInt16LE(entries.length, 4);
  const dir = Buffer.alloc(16 * entries.length);
  let offset = 6 + dir.length;
  const blobs = [];
  entries.forEach(({ size, raster: r }, i) => {
    const data = size >= 256 ? png(r) : dib(r);
    const o = i * 16;
    dir[o] = size >= 256 ? 0 : size;
    dir[o + 1] = size >= 256 ? 0 : size;
    dir[o + 2] = 0;
    dir[o + 3] = 0;
    dir.writeUInt16LE(1, o + 4);
    dir.writeUInt16LE(32, o + 6);
    dir.writeUInt32LE(data.length, o + 8);
    dir.writeUInt32LE(offset, o + 12);
    offset += data.length;
    blobs.push(data);
  });
  return Buffer.concat([header, dir, ...blobs]);
}

// ---- 出力 ---------------------------------------------------------------
const g32 = pad(parse(ghost24), 32, 4);
const g24 = parse(ghost24);
const g16 = parse(ghost16);

const at32 = (scale) => png(raster(g32, scale));
const files = {
  "32x32.png": at32(1),
  "64x64.png": at32(2),
  "128x128.png": at32(4),
  "128x128@2x.png": at32(8),
  "icon.png": at32(16),
};
mkdirSync(outDir, { recursive: true });
for (const [name, data] of Object.entries(files)) writeFileSync(join(iconsDir, name), data);
writeFileSync(join(here, "..", "..", "app-icon.png"), at32(32));

// 先頭のエントリが Tauri の窓アイコン (tauri-codegen は entries()[0] をそのまま使い、タスクバーや Alt+Tab は
// それを拡縮して描く)。16 を先頭にするとタスクバー (100% で 24px、150% で 36px) に引き伸ばされてつぶれるので、
// 2 倍描きの 48 を先頭にする (24px へは丁度 1/2、48px はそのまま)
const icoEntries = [
  { size: 48, raster: raster(g24, 2) },
  { size: 16, raster: raster(g16, 1) },
  { size: 24, raster: raster(g24, 1) },
  { size: 32, raster: raster(g32, 1) },
  { size: 64, raster: raster(g32, 2) },
  { size: 128, raster: raster(g32, 4) },
  { size: 256, raster: raster(g32, 8) },
];
writeFileSync(join(iconsDir, "icon.ico"), ico(icoEntries));
// 確認用に ico の各サイズを個別 PNG でも出す
for (const e of icoEntries) writeFileSync(join(outDir, `ico-${e.size}.png`), png(e.raster));

console.log("wrote", Object.keys(files).join(", "), "icon.ico ->", iconsDir);
