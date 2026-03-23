'use strict';
/**
 * MCS LogViewer — 아이콘 생성기
 * assets/icon.png / assets/icon.ico / assets/icon.icns 자동 생성
 * 외부 의존성 없음 (macOS iconutil은 있을 경우에만 사용)
 */
const zlib  = require('zlib');
const fs    = require('fs');
const path  = require('path');
const os    = require('os');
const { execSync } = require('child_process');

const ASSETS = path.resolve(__dirname, '..', 'assets');
fs.mkdirSync(ASSETS, { recursive: true });

// ── 픽셀 헬퍼 ────────────────────────────────────────────────────
function makeCanvas(S) {
  const buf = Buffer.alloc(S * S * 4);
  const px = (x, y, r, g, b, a = 255) => {
    if (x < 0 || x >= S || y < 0 || y >= S) return;
    const i = (y * S + x) * 4;
    buf[i] = r; buf[i+1] = g; buf[i+2] = b; buf[i+3] = a;
  };
  const fill = (x0, y0, x1, y1, r, g, b, a = 255) => {
    for (let y = y0; y < y1; y++)
      for (let x = x0; x < x1; x++)
        px(x, y, r, g, b, a);
  };
  const circle = (cx, cy, rad, r, g, b, a = 255) => {
    const r2 = rad * rad;
    for (let dy = -rad; dy <= rad; dy++)
      for (let dx = -rad; dx <= rad; dx++)
        if (dx*dx + dy*dy <= r2) px(cx+dx, cy+dy, r, g, b, a);
  };
  return { buf, px, fill, circle };
}

// ── 아이콘 렌더링 (임의 크기) ─────────────────────────────────────
function renderIcon(S) {
  const { buf, px, fill, circle } = makeCanvas(S);
  const s = S / 256; // 스케일 팩터

  const sc = (v) => Math.round(v * s);

  // 배경: 다크 블루 그라디언트
  for (let y = 0; y < S; y++) {
    const t = y / (S - 1);
    for (let x = 0; x < S; x++)
      px(x, y, Math.round(15 - 3*t), Math.round(23 - 5*t), Math.round(42 - 10*t));
  }

  // 카드 치수
  const DX = sc(46), DY = sc(26), DW = sc(164), DH = sc(204);
  const RAD = Math.max(2, sc(16)), FOLD = sc(38);

  // 드롭 섀도우
  fill(DX+sc(4), DY+sc(7), DX+DW+sc(4), DY+DH+sc(7), 0, 0, 0, 38);
  fill(DX+sc(2), DY+sc(3), DX+DW+sc(2), DY+DH+sc(3), 0, 0, 0, 25);

  // 카드 본체
  for (let y = DY; y < DY+DH; y++) {
    for (let x = DX; x < DX+DW; x++) {
      if (FOLD > 0 && x >= DX+DW-FOLD && y < DY+FOLD) continue;
      let skip = false;
      if      (x < DX+RAD     && y < DY+RAD)      skip = (x-DX-RAD)**2    + (y-DY-RAD)**2    > RAD*RAD;
      else if (x >= DX+DW-RAD && y < DY+RAD)      skip = (x-DX-DW+RAD)**2 + (y-DY-RAD)**2    > RAD*RAD;
      else if (x < DX+RAD     && y >= DY+DH-RAD)  skip = (x-DX-RAD)**2    + (y-DY-DH+RAD)**2 > RAD*RAD;
      else if (x >= DX+DW-RAD && y >= DY+DH-RAD)  skip = (x-DX-DW+RAD)**2 + (y-DY-DH+RAD)**2 > RAD*RAD;
      if (!skip) px(x, y, 236, 242, 251);
    }
  }

  // dog-ear 접힘
  if (FOLD > 0) {
    for (let dy = 0; dy < FOLD; dy++)
      for (let dx = 0; dx < FOLD - dy; dx++)
        px(DX+DW-FOLD+dx, DY+dy, 192, 208, 228);
    for (let i = 0; i < FOLD; i++) {
      px(DX+DW-FOLD+i,   DY+FOLD-1-i, 148, 170, 198);
      px(DX+DW-FOLD+i+1, DY+FOLD-1-i, 148, 170, 198);
    }
  }

  // 로그 라인 (크기가 작을 때는 생략)
  if (S >= 32) {
    const LINES = [
      { y: sc(85),  dot: [ 34, 197,  94], w: sc(92)  },
      { y: sc(108), dot: [ 59, 130, 246], w: sc(72)  },
      { y: sc(131), dot: [ 34, 197,  94], w: sc(104) },
      { y: sc(154), dot: [234, 179,   8], w: sc(84)  },
      { y: sc(177), dot: [239,  68,  68], w: sc(96)  },
      { y: sc(200), dot: [239,  68,  68], w: sc(60)  },
    ];
    const DOT_R = Math.max(1, sc(6));
    const LH    = Math.max(1, sc(6));
    LINES.forEach(({ y, dot, w }) => {
      if (y <= 0 || y >= S) return;
      circle(DX+sc(16), y, DOT_R, ...dot);
      fill(DX+sc(30), y-Math.floor(LH/2), DX+sc(30)+w, y+Math.ceil(LH/2), 110, 125, 148);
      if (S >= 64) {
        fill(DX+sc(30), y+Math.ceil(LH/2)+sc(2),
             DX+sc(30)+Math.round(w*0.42), y+Math.ceil(LH/2)+sc(2)+Math.max(1,sc(3)),
             160, 172, 190);
      }
    });
  }

  return buf;
}

// ── PNG 인코딩 ────────────────────────────────────────────────────
function crc32(b) {
  const t = new Uint32Array(256);
  for (let n = 0; n < 256; n++) {
    let c = n;
    for (let k = 0; k < 8; k++) c = (c & 1) ? 0xedb88320 ^ (c >>> 1) : c >>> 1;
    t[n] = c;
  }
  let c = 0xffffffff;
  for (let i = 0; i < b.length; i++) c = t[(c ^ b[i]) & 0xff] ^ (c >>> 8);
  return (c ^ 0xffffffff) >>> 0;
}

function chunk(type, data) {
  const b = Buffer.alloc(12 + data.length);
  b.writeUInt32BE(data.length, 0);
  Buffer.from(type, 'ascii').copy(b, 4);
  data.copy(b, 8);
  b.writeUInt32BE(crc32(b.slice(4, 8 + data.length)), 8 + data.length);
  return b;
}

function encodePng(pixelBuf, S) {
  const ihdr = Buffer.alloc(13);
  ihdr.writeUInt32BE(S, 0); ihdr.writeUInt32BE(S, 4);
  ihdr[8] = 8; ihdr[9] = 6; // 8-bit RGBA

  const raw = Buffer.alloc(S * (1 + S * 4));
  for (let y = 0; y < S; y++) {
    raw[y * (1 + S*4)] = 0;
    pixelBuf.copy(raw, y * (1 + S*4) + 1, y * S * 4, (y+1) * S * 4);
  }

  return Buffer.concat([
    Buffer.from([137, 80, 78, 71, 13, 10, 26, 10]),
    chunk('IHDR', ihdr),
    chunk('IDAT', zlib.deflateSync(raw, { level: 9 })),
    chunk('IEND', Buffer.alloc(0)),
  ]);
}

function makePng(S) {
  return encodePng(renderIcon(S), S);
}

// ── ICO 생성 (PNG-in-ICO, 다중 해상도) ───────────────────────────
function makeIco() {
  const sizes = [16, 32, 48, 256];
  const pngs  = sizes.map(s => makePng(s));

  const ICO_HEADER = 6;
  const DIR_ENTRY  = 16;
  const headerSize = ICO_HEADER + DIR_ENTRY * sizes.length;

  let offset = headerSize;
  const dirs = pngs.map((png, i) => {
    const s = sizes[i];
    const dir = Buffer.alloc(DIR_ENTRY);
    dir[0] = s === 256 ? 0 : s;  // width  (0 = 256)
    dir[1] = s === 256 ? 0 : s;  // height (0 = 256)
    dir[2] = 0;   // color count
    dir[3] = 0;   // reserved
    dir.writeUInt16LE(1, 4);              // planes
    dir.writeUInt16LE(32, 6);            // bit count
    dir.writeUInt32LE(png.length, 8);   // bytes in res
    dir.writeUInt32LE(offset, 12);      // image offset
    offset += png.length;
    return dir;
  });

  const header = Buffer.alloc(ICO_HEADER);
  header.writeUInt16LE(0, 0);          // reserved
  header.writeUInt16LE(1, 2);          // type: ICO
  header.writeUInt16LE(sizes.length, 4); // count

  return Buffer.concat([header, ...dirs, ...pngs]);
}

// ── ICNS 생성 (iconutil 사용, macOS 전용) ─────────────────────────
function makeIcns() {
  const iconsetDir = path.join(os.tmpdir(), 'mcs-logviewer.iconset');
  fs.mkdirSync(iconsetDir, { recursive: true });

  // iconutil 이 요구하는 파일명 규칙
  const sizes = [
    { file: 'icon_16x16.png',       px: 16  },
    { file: 'icon_16x16@2x.png',    px: 32  },
    { file: 'icon_32x32.png',       px: 32  },
    { file: 'icon_32x32@2x.png',    px: 64  },
    { file: 'icon_128x128.png',     px: 128 },
    { file: 'icon_128x128@2x.png',  px: 256 },
    { file: 'icon_256x256.png',     px: 256 },
    { file: 'icon_256x256@2x.png',  px: 512 },
  ];

  sizes.forEach(({ file, px: s }) => {
    fs.writeFileSync(path.join(iconsetDir, file), makePng(s));
  });

  const dest = path.join(ASSETS, 'icon.icns');
  execSync(`iconutil -c icns "${iconsetDir}" -o "${dest}"`);
  fs.rmSync(iconsetDir, { recursive: true, force: true });
  return dest;
}

// ── 실행 ─────────────────────────────────────────────────────────
console.log('아이콘 생성 중...');

// PNG (256×256)
const pngPath = path.join(ASSETS, 'icon.png');
fs.writeFileSync(pngPath, makePng(256));
console.log(`  ✓ PNG  : ${pngPath}`);

// ICO (다중 해상도)
const icoPath = path.join(ASSETS, 'icon.ico');
fs.writeFileSync(icoPath, makeIco());
console.log(`  ✓ ICO  : ${icoPath}`);

// ICNS (macOS only, iconutil 사용)
if (process.platform === 'darwin') {
  try {
    const icnsPath = makeIcns();
    console.log(`  ✓ ICNS : ${icnsPath}`);
  } catch (e) {
    console.warn(`  ⚠ ICNS 생성 실패 (iconutil 오류): ${e.message}`);
    console.warn('    PNG 파일이 대신 사용됩니다.');
  }
} else {
  console.log('  ℹ ICNS : macOS 환경이 아니므로 생략');
}

console.log('완료.');
