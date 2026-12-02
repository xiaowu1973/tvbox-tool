/**
 * TVBox 接口编辑器 —— Cloudflare Worker 后端（单文件）
 *
 * 用途：GitHub Pages 等纯静态托管无法执行 PHP，用本 Worker 充当后端。
 * 部署后把前端 config.js 指向 Worker 地址即可：
 *   window.TVBOX_API_BASE = "https://你的子域.workers.dev/?action=";
 *
 * 接口与 PHP 版一致，算法与原站逐字节相同：
 *   AES-128-ECB + PKCS7；默认密钥 1234567890123456；自定义密码右侧补 '0' 到 16 位。
 *
 * 免费额度足够个人使用（Workers 免费计划 10 万请求/天）。
 */

const DEFAULT_KEY = '1234567890123456';
const REMOTE_ORIGIN = 'https://bjq.catvod.site';
const FETCH_TIMEOUT = 30000;
const MAX_BODY = 32 * 1024 * 1024;
const PACK_MAX_FILE = 100 * 1024 * 1024;
const PACK_MAX_TOTAL = 512 * 1024 * 1024;

const SITE_CONFIG_B64 = 'eyJ0aXRsZSI6IlRWQm94IOaOpeWPo+e8lui+keWZqCIsInN1YnRpdGxlIjoi5YWz5rOo5YWs5LyX5Y+344CM6IKl54yr5o2h5ryP44CNIiwiY2FjaGVTZWFyY2hNYXhSZXN1bHRzIjoyLCJjYWNoZU9wdGlvbnMiOnsibWF4U2VhcmNoUmVzdWx0cyI6MiwibWF4S2V5d29yZExlbmd0aCI6NjQsIm1heEVudHJpZXMiOjUwMCwibWF4RGF5cyI6MzAsImludGVyZmFjZUNhY2hlVHRsSG91cnMiOjIsInZhbGlkYXRpb25DYWNoZVR0bEhvdXJzIjoyfSwiaW50ZXJmYWNlU291cmNlcyI6W10sImJvdHRvbUNvbnRlbnQiOiLCqSAyMDI0LTIwMjYg6IKl54yr5bel5YW3566xIEFsbCBSaWdodHMgUmVzZXJ2ZWQ8YnI+PGEgaHJlZj1cImh0dHBzOi8vbXAud2VpeGluLnFxLmNvbS9zLzE1dG1RejM5VTFoSElSV3E4TERjZFFcIiB0YXJnZXQ9XCJfYmxhbmtcIiByZWw9XCJub29wZW5lclwiPuaIkeimgeWPjemmiDwvYT4iLCJ0b29sYmFyQnV0dG9ucyI6W3siaWQiOiJ2aXN1YWwiLCJsYWJlbCI6IuWPr+inhiIsImNvbG9yIjoiI2ZmMDAwMCIsInZpc2libGUiOnRydWV9LHsiaWQiOiJzb3VyY2UiLCJsYWJlbCI6Iua6kOeggSIsImNvbG9yIjoiI2FmYjEzNSIsInZpc2libGUiOnRydWV9LHsiaWQiOiJtdWx0aVJlcG8iLCJsYWJlbCI6IuWKoOi9veWkmuS7kyIsImNvbG9yIjoiIzJiNmJhNiIsInZpc2libGUiOmZhbHNlfSx7ImlkIjoibWFrZU11bHRpUmVwbyIsImxhYmVsIjoi5Yi25L2c5aSa5LuT5o6l5Y+jIiwiY29sb3IiOiIjN2MzYWVkIiwidmlzaWJsZSI6ZmFsc2V9LHsiaWQiOiJjYWNoZVNlYXJjaCIsImxhYmVsIjoi5pCc57Si5Y6G5Y+y5o6l5Y+jIiwiY29sb3IiOiIjNWY2MzY4IiwidmlzaWJsZSI6ZmFsc2V9LHsiaWQiOiJjb3B5IiwibGFiZWwiOiLlpI3liLYiLCJjb2xvciI6IiMzNDhjYjIiLCJ2aXNpYmxlIjp0cnVlfSx7ImlkIjoiY2xlYXIiLCJsYWJlbCI6Iua4heepuiIsImNvbG9yIjoiIzVmNjM2OCIsInZpc2libGUiOnRydWV9LHsiaWQiOiJzYXZlIiwibGFiZWwiOiLkv53lrZgiLCJjb2xvciI6IiMzNGE4NTMiLCJ2aXNpYmxlIjp0cnVlfSx7ImlkIjoiY29uZmlnVG9JbWFnZSIsImxhYmVsIjoi6YWN572u6L2s5Zu+54mHIiwiY29sb3IiOiIjZjlhYjAwIiwidmlzaWJsZSI6dHJ1ZX0seyJpZCI6ImltYWdlRXh0cmFjdCIsImxhYmVsIjoi5Zu+54mH6L2s5Luj56CBIiwiY29sb3IiOiIjMmI2YmE2IiwidmlzaWJsZSI6dHJ1ZX0seyJpZCI6ImRlY3J5cHRVcGxvYWQiLCJsYWJlbCI6IuS4iuS8oOWKoOWvhuaWh+S7tiIsImNvbG9yIjoiI2E0NzdhYyIsInZpc2libGUiOnRydWV9LHsiaWQiOiJkb3dubG9hZEpzb24iLCJsYWJlbCI6IuS4i+i9vWpzb24iLCJjb2xvciI6IiM1ZjYzNjgiLCJ2aXNpYmxlIjp0cnVlfSx7ImlkIjoiZG93bmxvYWRKYXIiLCJsYWJlbCI6IuS4i+i9vWphciIsImNvbG9yIjoiIzVmNjM2OCIsInZpc2libGUiOnRydWV9LHsiaWQiOiJkb3dubG9hZExvY2FsUGFjayIsImxhYmVsIjoi5LiL6L295pys5Zyw5YyFIiwiY29sb3IiOiIjNWY2MzY4IiwidmlzaWJsZSI6dHJ1ZX0seyJpZCI6InZhbGlkYXRlU2l0ZXMiLCJsYWJlbCI6IuajgOa1i+aOpeWPoyIsImNvbG9yIjoiIzBkOTQ4OCIsInZpc2libGUiOmZhbHNlfSx7ImlkIjoidXBsb2FkQ29uZmlnIiwibGFiZWwiOiLkuIrkvKDphY3nva4iLCJjb2xvciI6IiMwZWE1ZTkiLCJ2aXNpYmxlIjpmYWxzZX0seyJpZCI6ImRlY3J5cHRUb29sIiwibGFiZWwiOiLop6Plr4blt6XlhbciLCJjb2xvciI6IiM1ZjYzNjgiLCJ2aXNpYmxlIjpmYWxzZSwidXJsIjoiaHR0cHM6Ly9qbS5uMTMuY2x1Yi8ifV0sImRlY3J5cHRBcGlPcHRpb25zIjp7InJld3JpdGVGaXJzdFNpdGVOYW1lIjpmYWxzZSwiZmlyc3RTaXRlRGlzcGxheU5hbWUiOiIiLCJzdHJpcEptTG9nbyI6ZmFsc2V9fQ==';

// ======================= AES-128-ECB（32 位表驱动实现，性能优先） =======================
// 说明：Workers 的 WebCrypto 不提供 ECB 模式，且逐块调用开销极大，
// 因此这里用 T-table 方式实现纯 JS AES-128，比逐字节实现快一个数量级。

const SBOX = new Uint8Array([
  0x63, 0x7c, 0x77, 0x7b, 0xf2, 0x6b, 0x6f, 0xc5, 0x30, 0x01, 0x67, 0x2b, 0xfe, 0xd7, 0xab, 0x76,
  0xca, 0x82, 0xc9, 0x7d, 0xfa, 0x59, 0x47, 0xf0, 0xad, 0xd4, 0xa2, 0xaf, 0x9c, 0xa4, 0x72, 0xc0,
  0xb7, 0xfd, 0x93, 0x26, 0x36, 0x3f, 0xf7, 0xcc, 0x34, 0xa5, 0xe5, 0xf1, 0x71, 0xd8, 0x31, 0x15,
  0x04, 0xc7, 0x23, 0xc3, 0x18, 0x96, 0x05, 0x9a, 0x07, 0x12, 0x80, 0xe2, 0xeb, 0x27, 0xb2, 0x75,
  0x09, 0x83, 0x2c, 0x1a, 0x1b, 0x6e, 0x5a, 0xa0, 0x52, 0x3b, 0xd6, 0xb3, 0x29, 0xe3, 0x2f, 0x84,
  0x53, 0xd1, 0x00, 0xed, 0x20, 0xfc, 0xb1, 0x5b, 0x6a, 0xcb, 0xbe, 0x39, 0x4a, 0x4c, 0x58, 0xcf,
  0xd0, 0xef, 0xaa, 0xfb, 0x43, 0x4d, 0x33, 0x85, 0x45, 0xf9, 0x02, 0x7f, 0x50, 0x3c, 0x9f, 0xa8,
  0x51, 0xa3, 0x40, 0x8f, 0x92, 0x9d, 0x38, 0xf5, 0xbc, 0xb6, 0xda, 0x21, 0x10, 0xff, 0xf3, 0xd2,
  0xcd, 0x0c, 0x13, 0xec, 0x5f, 0x97, 0x44, 0x17, 0xc4, 0xa7, 0x7e, 0x3d, 0x64, 0x5d, 0x19, 0x73,
  0x60, 0x81, 0x4f, 0xdc, 0x22, 0x2a, 0x90, 0x88, 0x46, 0xee, 0xb8, 0x14, 0xde, 0x5e, 0x0b, 0xdb,
  0xe0, 0x32, 0x3a, 0x0a, 0x49, 0x06, 0x24, 0x5c, 0xc2, 0xd3, 0xac, 0x62, 0x91, 0x95, 0xe4, 0x79,
  0xe7, 0xc8, 0x37, 0x6d, 0x8d, 0xd5, 0x4e, 0xa9, 0x6c, 0x56, 0xf4, 0xea, 0x65, 0x7a, 0xae, 0x08,
  0xba, 0x78, 0x25, 0x2e, 0x1c, 0xa6, 0xb4, 0xc6, 0xe8, 0xdd, 0x74, 0x1f, 0x4b, 0xbd, 0x8b, 0x8a,
  0x70, 0x3e, 0xb5, 0x66, 0x48, 0x03, 0xf6, 0x0e, 0x61, 0x35, 0x57, 0xb9, 0x86, 0xc1, 0x1d, 0x9e,
  0xe1, 0xf8, 0x98, 0x11, 0x69, 0xd9, 0x8e, 0x94, 0x9b, 0x1e, 0x87, 0xe9, 0xce, 0x55, 0x28, 0xdf,
  0x8c, 0xa1, 0x89, 0x0d, 0xbf, 0xe6, 0x42, 0x68, 0x41, 0x99, 0x2d, 0x0f, 0xb0, 0x54, 0xbb, 0x16,
]);

const INV_SBOX = new Uint8Array(256);
for (let i = 0; i < 256; i++) INV_SBOX[SBOX[i]] = i;

function xtime(a) {
  return ((a << 1) ^ (a & 0x80 ? 0x1b : 0)) & 0xff;
}

function mul(a, b) {
  let r = 0;
  for (let i = 0; i < 8; i++) {
    if (b & 1) r ^= a;
    const hi = a & 0x80;
    a = (a << 1) & 0xff;
    if (hi) a ^= 0x1b;
    b >>= 1;
  }
  return r;
}

// 四张 T 表（加密/解密各四张），模块初始化时生成一次
const Te0 = new Uint32Array(256);
const Te1 = new Uint32Array(256);
const Te2 = new Uint32Array(256);
const Te3 = new Uint32Array(256);
const Td0 = new Uint32Array(256);
const Td1 = new Uint32Array(256);
const Td2 = new Uint32Array(256);
const Td3 = new Uint32Array(256);

for (let i = 0; i < 256; i++) {
  const s = SBOX[i];
  const s2 = xtime(s);
  const s3 = s2 ^ s; // 3s = 2s ^ s（之前误写成 xtime(2s)=4s）
  Te0[i] = ((s2 << 24) | (s << 16) | (s << 8) | s3) >>> 0;

  const is = INV_SBOX[i];
  const i9 = mul(is, 9);
  const i11 = mul(is, 11);
  const i13 = mul(is, 13);
  const i14 = mul(is, 14);
  Td0[i] = ((i14 << 24) | (i9 << 16) | (i13 << 8) | i11) >>> 0;
}

function rotl32(v, n) {
  return ((v << n) | (v >>> (32 - n))) >>> 0;
}

for (let i = 0; i < 256; i++) {
  // OpenSSL 的 Te1 对应 [03,02,01,01]，即 Te0 循环右移 8 位（rotl 24）
  Te1[i] = rotl32(Te0[i], 24);
  Te2[i] = rotl32(Te0[i], 16);
  Te3[i] = rotl32(Te0[i], 8);
  // Td1 对应 [0b,0e,09,0d]，同样是右移 8 位
  Td1[i] = rotl32(Td0[i], 24);
  Td2[i] = rotl32(Td0[i], 16);
  Td3[i] = rotl32(Td0[i], 8);
}

const RCON_W = new Uint32Array([0x01000000, 0x02000000, 0x04000000, 0x08000000, 0x10000000, 0x20000000, 0x40000000, 0x80000000, 0x1b000000, 0x36000000]);

/** 扩展为 44 个 32 位轮密钥字 */
function expandKey(keyBytes) {
  const rk = new Uint32Array(44);
  const k = keyBytes;
  for (let i = 0; i < 4; i++) {
    rk[i] = (((k[i * 4] << 24) | (k[i * 4 + 1] << 16) | (k[i * 4 + 2] << 8) | k[i * 4 + 3]) >>> 0);
  }
  for (let i = 4; i < 44; i++) {
    let t = rk[i - 1];
    if (i % 4 === 0) {
      // RotWord + SubWord + Rcon
      t = rotl32(t, 8);
      t =
        ((SBOX[(t >>> 24) & 0xff] << 24) |
          (SBOX[(t >>> 16) & 0xff] << 16) |
          (SBOX[(t >>> 8) & 0xff] << 8) |
          SBOX[t & 0xff]) >>>
        0;
      t = (t ^ RCON_W[i / 4 - 1]) >>> 0;
    }
    rk[i] = (rk[i - 4] ^ t) >>> 0;
  }
  return rk;
}

/** 加密一个 16 字节块，写入 out 的 off 位置 */
function encryptBlockInto(input, inOff, out, outOff, rk) {
  let s0 = (((input[inOff] << 24) | (input[inOff + 1] << 16) | (input[inOff + 2] << 8) | input[inOff + 3]) >>> 0) ^ rk[0];
  let s1 = (((input[inOff + 4] << 24) | (input[inOff + 5] << 16) | (input[inOff + 6] << 8) | input[inOff + 7]) >>> 0) ^ rk[1];
  let s2 = (((input[inOff + 8] << 24) | (input[inOff + 9] << 16) | (input[inOff + 10] << 8) | input[inOff + 11]) >>> 0) ^ rk[2];
  let s3 = (((input[inOff + 12] << 24) | (input[inOff + 13] << 16) | (input[inOff + 14] << 8) | input[inOff + 15]) >>> 0) ^ rk[3];

  for (let r = 1; r < 10; r++) {
    const o = r * 4;
    const t0 = (Te0[s0 >>> 24] ^ Te1[(s1 >>> 16) & 0xff] ^ Te2[(s2 >>> 8) & 0xff] ^ Te3[s3 & 0xff] ^ rk[o]) >>> 0;
    const t1 = (Te0[s1 >>> 24] ^ Te1[(s2 >>> 16) & 0xff] ^ Te2[(s3 >>> 8) & 0xff] ^ Te3[s0 & 0xff] ^ rk[o + 1]) >>> 0;
    const t2 = (Te0[s2 >>> 24] ^ Te1[(s3 >>> 16) & 0xff] ^ Te2[(s0 >>> 8) & 0xff] ^ Te3[s1 & 0xff] ^ rk[o + 2]) >>> 0;
    const t3 = (Te0[s3 >>> 24] ^ Te1[(s0 >>> 16) & 0xff] ^ Te2[(s1 >>> 8) & 0xff] ^ Te3[s2 & 0xff] ^ rk[o + 3]) >>> 0;
    s0 = t0; s1 = t1; s2 = t2; s3 = t3;
  }

  const c0 = (((SBOX[s0 >>> 24] << 24) | (SBOX[(s1 >>> 16) & 0xff] << 16) | (SBOX[(s2 >>> 8) & 0xff] << 8) | SBOX[s3 & 0xff]) >>> 0) ^ rk[40];
  const c1 = (((SBOX[s1 >>> 24] << 24) | (SBOX[(s2 >>> 16) & 0xff] << 16) | (SBOX[(s3 >>> 8) & 0xff] << 8) | SBOX[s0 & 0xff]) >>> 0) ^ rk[41];
  const c2 = (((SBOX[s2 >>> 24] << 24) | (SBOX[(s3 >>> 16) & 0xff] << 16) | (SBOX[(s0 >>> 8) & 0xff] << 8) | SBOX[s1 & 0xff]) >>> 0) ^ rk[42];
  const c3 = (((SBOX[s3 >>> 24] << 24) | (SBOX[(s0 >>> 16) & 0xff] << 16) | (SBOX[(s1 >>> 8) & 0xff] << 8) | SBOX[s2 & 0xff]) >>> 0) ^ rk[43];

  out[outOff] = c0 >>> 24;
  out[outOff + 1] = (c0 >>> 16) & 0xff;
  out[outOff + 2] = (c0 >>> 8) & 0xff;
  out[outOff + 3] = c0 & 0xff;
  out[outOff + 4] = c1 >>> 24;
  out[outOff + 5] = (c1 >>> 16) & 0xff;
  out[outOff + 6] = (c1 >>> 8) & 0xff;
  out[outOff + 7] = c1 & 0xff;
  out[outOff + 8] = c2 >>> 24;
  out[outOff + 9] = (c2 >>> 16) & 0xff;
  out[outOff + 10] = (c2 >>> 8) & 0xff;
  out[outOff + 11] = c2 & 0xff;
  out[outOff + 12] = c3 >>> 24;
  out[outOff + 13] = (c3 >>> 16) & 0xff;
  out[outOff + 14] = (c3 >>> 8) & 0xff;
  out[outOff + 15] = c3 & 0xff;
}

/** 生成解密用轮密钥：首尾直接互换，中间各轮做 InvMixColumns */
function expandDecryptKey(keyBytes) {
  const rk = expandKey(keyBytes);
  const drk = new Uint32Array(44);
  // 首轮 = 加密最后一轮
  drk[0] = rk[40];
  drk[1] = rk[41];
  drk[2] = rk[42];
  drk[3] = rk[43];
  // 中间 9 轮：逆序 + InvMixColumns
  for (let r = 1; r <= 9; r++) {
    for (let c = 0; c < 4; c++) {
      drk[r * 4 + c] = invMixWord(rk[(10 - r) * 4 + c]);
    }
  }
  // 末轮 = 加密第 0 轮
  drk[40] = rk[0];
  drk[41] = rk[1];
  drk[42] = rk[2];
  drk[43] = rk[3];
  return drk;
}

/** 对一个 32 位字做 InvMixColumns（用于构造解密轮密钥） */
function invMixWord(w) {
  const a0 = (w >>> 24) & 0xff;
  const a1 = (w >>> 16) & 0xff;
  const a2 = (w >>> 8) & 0xff;
  const a3 = w & 0xff;
  const b0 = mul(a0, 0x0e) ^ mul(a1, 0x0b) ^ mul(a2, 0x0d) ^ mul(a3, 0x09);
  const b1 = mul(a0, 0x09) ^ mul(a1, 0x0e) ^ mul(a2, 0x0b) ^ mul(a3, 0x0d);
  const b2 = mul(a0, 0x0d) ^ mul(a1, 0x09) ^ mul(a2, 0x0e) ^ mul(a3, 0x0b);
  const b3 = mul(a0, 0x0b) ^ mul(a1, 0x0d) ^ mul(a2, 0x09) ^ mul(a3, 0x0e);
  return (((b0 << 24) | (b1 << 16) | (b2 << 8) | b3) >>> 0);
}

/** 解密一个 16 字节块（使用解密轮密钥 drk） */
function decryptBlockInto(input, inOff, out, outOff, drk) {
  let s0 = (((input[inOff] << 24) | (input[inOff + 1] << 16) | (input[inOff + 2] << 8) | input[inOff + 3]) >>> 0) ^ drk[0];
  let s1 = (((input[inOff + 4] << 24) | (input[inOff + 5] << 16) | (input[inOff + 6] << 8) | input[inOff + 7]) >>> 0) ^ drk[1];
  let s2 = (((input[inOff + 8] << 24) | (input[inOff + 9] << 16) | (input[inOff + 10] << 8) | input[inOff + 11]) >>> 0) ^ drk[2];
  let s3 = (((input[inOff + 12] << 24) | (input[inOff + 13] << 16) | (input[inOff + 14] << 8) | input[inOff + 15]) >>> 0) ^ drk[3];

  for (let r = 1; r <= 9; r++) {
    const o = r * 4;
    const t0 = (Td0[s0 >>> 24] ^ Td1[(s3 >>> 16) & 0xff] ^ Td2[(s2 >>> 8) & 0xff] ^ Td3[s1 & 0xff] ^ drk[o]) >>> 0;
    const t1 = (Td0[s1 >>> 24] ^ Td1[(s0 >>> 16) & 0xff] ^ Td2[(s3 >>> 8) & 0xff] ^ Td3[s2 & 0xff] ^ drk[o + 1]) >>> 0;
    const t2 = (Td0[s2 >>> 24] ^ Td1[(s1 >>> 16) & 0xff] ^ Td2[(s0 >>> 8) & 0xff] ^ Td3[s3 & 0xff] ^ drk[o + 2]) >>> 0;
    const t3 = (Td0[s3 >>> 24] ^ Td1[(s2 >>> 16) & 0xff] ^ Td2[(s1 >>> 8) & 0xff] ^ Td3[s0 & 0xff] ^ drk[o + 3]) >>> 0;
    s0 = t0; s1 = t1; s2 = t2; s3 = t3;
  }

  const c0 = (((INV_SBOX[s0 >>> 24] << 24) | (INV_SBOX[(s3 >>> 16) & 0xff] << 16) | (INV_SBOX[(s2 >>> 8) & 0xff] << 8) | INV_SBOX[s1 & 0xff]) >>> 0) ^ drk[40];
  const c1 = (((INV_SBOX[s1 >>> 24] << 24) | (INV_SBOX[(s0 >>> 16) & 0xff] << 16) | (INV_SBOX[(s3 >>> 8) & 0xff] << 8) | INV_SBOX[s2 & 0xff]) >>> 0) ^ drk[41];
  const c2 = (((INV_SBOX[s2 >>> 24] << 24) | (INV_SBOX[(s1 >>> 16) & 0xff] << 16) | (INV_SBOX[(s0 >>> 8) & 0xff] << 8) | INV_SBOX[s3 & 0xff]) >>> 0) ^ drk[42];
  const c3 = (((INV_SBOX[s3 >>> 24] << 24) | (INV_SBOX[(s2 >>> 16) & 0xff] << 16) | (INV_SBOX[(s1 >>> 8) & 0xff] << 8) | INV_SBOX[s0 & 0xff]) >>> 0) ^ drk[43];

  out[outOff] = c0 >>> 24;
  out[outOff + 1] = (c0 >>> 16) & 0xff;
  out[outOff + 2] = (c0 >>> 8) & 0xff;
  out[outOff + 3] = c0 & 0xff;
  out[outOff + 4] = c1 >>> 24;
  out[outOff + 5] = (c1 >>> 16) & 0xff;
  out[outOff + 6] = (c1 >>> 8) & 0xff;
  out[outOff + 7] = c1 & 0xff;
  out[outOff + 8] = c2 >>> 24;
  out[outOff + 9] = (c2 >>> 16) & 0xff;
  out[outOff + 10] = (c2 >>> 8) & 0xff;
  out[outOff + 11] = c2 & 0xff;
  out[outOff + 12] = c3 >>> 24;
  out[outOff + 13] = (c3 >>> 16) & 0xff;
  out[outOff + 14] = (c3 >>> 8) & 0xff;
  out[outOff + 15] = c3 & 0xff;
}

function pkcs7Pad(bytes) {
  const pad = 16 - (bytes.length % 16);
  const out = new Uint8Array(bytes.length + pad);
  out.set(bytes, 0);
  out.fill(pad, bytes.length);
  return out;
}

function pkcs7Unpad(bytes) {
  if (bytes.length === 0 || bytes.length % 16 !== 0) return null;
  const pad = bytes[bytes.length - 1];
  if (pad < 1 || pad > 16) return null;
  for (let i = 0; i < pad; i++) {
    if (bytes[bytes.length - 1 - i] !== pad) return null;
  }
  return bytes.subarray(0, bytes.length - pad);
}

/** AES-128-ECB 加密（PKCS7），入参/出参均为 Uint8Array */
function aesEcbEncrypt(plainBytes, keyBytes) {
  const rk = expandKey(keyBytes);
  const padded = pkcs7Pad(plainBytes);
  const out = new Uint8Array(padded.length);
  for (let off = 0; off < padded.length; off += 16) {
    encryptBlockInto(padded, off, out, off, rk);
  }
  return out;
}

/** AES-128-ECB 解密（PKCS7），失败返回 null */
function aesEcbDecrypt(cipherBytes, keyBytes) {
  if (!cipherBytes || cipherBytes.length === 0 || cipherBytes.length % 16 !== 0) return null;
  const drk = expandDecryptKey(keyBytes);
  const out = new Uint8Array(cipherBytes.length);
  for (let off = 0; off < cipherBytes.length; off += 16) {
    decryptBlockInto(cipherBytes, off, out, off, drk);
  }
  return pkcs7Unpad(out);
}

/** AES-128-CBC 解密（PKCS7）；IV 默认与密钥相同。失败返回 null */
function aesCbcDecrypt(cipherBytes, keyBytes, ivBytes) {
  if (!cipherBytes || cipherBytes.length === 0 || cipherBytes.length % 16 !== 0) return null;
  const rk = expandDecryptKey(keyBytes);
  const iv = ivBytes && ivBytes.length === 16 ? ivBytes : keyBytes;
  const out = new Uint8Array(cipherBytes.length);
  const block = new Uint8Array(16);
  let prev = iv;
  for (let off = 0; off < cipherBytes.length; off += 16) {
    decryptBlockInto(cipherBytes, off, block, 0, rk);
    for (let i = 0; i < 16; i++) out[off + i] = block[i] ^ prev[i];
    prev = cipherBytes.subarray(off, off + 16);
  }
  return pkcs7Unpad(out);
}
// ======================= 编解码工具 =======================

const enc = new TextEncoder();
const dec = new TextDecoder('utf-8');

function bytesToHex(bytes) {
  let s = '';
  for (let i = 0; i < bytes.length; i++) s += bytes[i].toString(16).padStart(2, '0');
  return s;
}

function hexToBytes(hex) {
  if (typeof hex !== 'string' || hex.length % 2 !== 0 || !/^[0-9a-fA-F]*$/.test(hex)) return null;
  const out = new Uint8Array(hex.length / 2);
  for (let i = 0; i < out.length; i++) out[i] = parseInt(hex.substr(i * 2, 2), 16);
  return out;
}

function bytesToBase64(bytes) {
  let bin = '';
  const chunk = 0x8000;
  for (let i = 0; i < bytes.length; i += chunk) {
    bin += String.fromCharCode.apply(null, bytes.subarray(i, i + chunk));
  }
  return btoa(bin);
}

function base64ToBytes(b64) {
  const bin = atob(b64);
  const out = new Uint8Array(bin.length);
  for (let i = 0; i < bin.length; i++) out[i] = bin.charCodeAt(i);
  return out;
}

function keyFromPwd(pwd) {
  if (!pwd) return DEFAULT_KEY;
  return (String(pwd) + '0000000000000000').slice(0, 16);
}

function looksLikeCipher(text) {
  const t = String(text || '').trim();
  return t.length > 0 && t.length % 2 === 0 && /^[0-9a-fA-F]+$/.test(t);
}

function looksLikeJson(text) {
  const t = String(text || '').trim();
  if (!t.startsWith('{') && !t.startsWith('[')) return false;
  try {
    JSON.parse(t);
    return true;
  } catch {
    return false;
  }
}

/** 宽松 JSON：允许尾部广告 HTML */
function parseLenientJson(text) {
  const t = String(text || '').replace(/^\uFEFF/, '').trim();
  if (!t) return null;
  try {
    const v = JSON.parse(t);
    if (v && typeof v === 'object') return v;
  } catch {}
  let start = -1;
  for (let i = 0; i < t.length; i++) {
    if (t[i] === '{' || t[i] === '[') {
      start = i;
      break;
    }
  }
  if (start < 0) return null;
  let depth = 0;
  let inStr = false;
  let esc = false;
  for (let i = start; i < t.length; i++) {
    const ch = t[i];
    if (inStr) {
      if (esc) esc = false;
      else if (ch === '\\') esc = true;
      else if (ch === '"') inStr = false;
      continue;
    }
    if (ch === '"') inStr = true;
    else if (ch === '{' || ch === '[') depth++;
    else if (ch === '}' || ch === ']') {
      depth--;
      if (depth === 0) {
        try {
          const v = JSON.parse(t.slice(start, i + 1));
          return v && typeof v === 'object' ? v : null;
        } catch {
          return null;
        }
      }
    }
  }
  return null;
}

// ======================= 响应工具 =======================

const CORS = {
  'Access-Control-Allow-Origin': '*',
  'Access-Control-Allow-Methods': 'GET, POST, OPTIONS',
  'Access-Control-Allow-Headers': 'Content-Type, X-Requested-With',
  'Access-Control-Max-Age': '86400',
};

function json(data, status = 200) {
  return new Response(JSON.stringify(data), {
    status,
    headers: { ...CORS, 'Content-Type': 'application/json; charset=utf-8' },
  });
}

function fail(msg, status = 200) {
  return json({ ok: false, msg, error: msg }, status);
}

async function readBody(request) {
  try {
    const text = await request.text();
    if (!text || !text.trim()) return {};
    const v = JSON.parse(text);
    return v && typeof v === 'object' ? v : {};
  } catch {
    return {};
  }
}

/** 校验并抓取外部地址（SSRF 基础防护） */
function isPrivateHost(host) {
  const h = host.toLowerCase();
  if (h === 'localhost' || h.endsWith('.localhost') || h.endsWith('.local')) return true;
  if (/^\d+\.\d+\.\d+\.\d+$/.test(h)) {
    const p = h.split('.').map(Number);
    if (p[0] === 10 || p[0] === 127 || p[0] === 0) return true;
    if (p[0] === 169 && p[1] === 254) return true;
    if (p[0] === 172 && p[1] >= 16 && p[1] <= 31) return true;
    if (p[0] === 192 && p[1] === 168) return true;
    if (p[0] === 100 && p[1] >= 64 && p[1] <= 127) return true;
  }
  if (h === '[::1]' || h.startsWith('[')) return true;
  return false;
}

// 抓取时依次尝试的 UA：很多 TVBox 源站只放行 okhttp（客户端 UA），浏览器 UA 反而 403
const UA_PROFILES = [
  { name: 'okhttp', ua: 'okhttp/3.15' },
  {
    name: 'browser',
    ua: 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/124.0 Safari/537.36',
  },
  { name: 'dalvik', ua: 'Dalvik/2.1.0 (Linux; U; Android 9; MIX 2S MIUI/9.6.27)' },
];

async function fetchUrl(url, maxBytes = PACK_MAX_FILE) {
  const u = String(url || '').trim();
  if (!/^https?:\/\//i.test(u)) return { ok: false, error: '地址必须以 http(s):// 开头' };
  let parsed;
  try {
    parsed = new URL(u);
  } catch {
    return { ok: false, error: '地址格式无效' };
  }
  if (isPrivateHost(parsed.hostname)) return { ok: false, error: '禁止访问内网/保留地址' };

  let lastError = '请求失败';
  let lastStatus = 0;

  for (const profile of UA_PROFILES) {
    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), FETCH_TIMEOUT);
    try {
      const r = await fetch(u, {
        signal: controller.signal,
        redirect: 'follow',
        headers: {
          'User-Agent': profile.ua,
          Accept: '*/*',
          'Accept-Language': 'zh-CN,zh;q=0.9,en;q=0.8',
        },
      });
      if (!r.ok) {
        // 403 多半是"只认客户端 UA"，换下一个 profile 再试；同时把对方原话带出来方便排查
        lastStatus = r.status;
        let detail = '';
        try {
          const t = await r.text();
          detail = t.replace(/\s+/g, ' ').trim().slice(0, 80);
        } catch {}
        lastError = 'HTTP ' + r.status + (detail ? ' · ' + detail : '');
        if (r.status === 403 || r.status === 401 || r.status === 404 || r.status === 451) continue;
        return { ok: false, status: r.status, error: lastError };
      }
      const ab = await r.arrayBuffer();
      if (ab.byteLength > maxBytes) return { ok: false, error: '内容过大' };
      return { ok: true, body: new Uint8Array(ab), contentType: r.headers.get('content-type') || '', ua: profile.name };
    } catch (e) {
      lastError = e.name === 'AbortError' ? '请求超时' : String(e.message || e);
    } finally {
      clearTimeout(timer);
    }
  }
  return { ok: false, status: lastStatus, error: lastError };
}

// ======================= 各接口实现 =======================

function actionSiteConfig() {
  const raw = atob(SITE_CONFIG_B64);
  const bytes = new Uint8Array(raw.length);
  for (let i = 0; i < raw.length; i++) bytes[i] = raw.charCodeAt(i);
  try {
    return json(JSON.parse(new TextDecoder().decode(bytes)));
  } catch {
    return json({ title: 'TVBox 接口编辑器', subtitle: '', bottomContent: '' });
  }
}

async function actionEncrypt(request) {
  const body = await readBody(request);
  const content = String(body.content ?? '');
  const mode = String(body.mode ?? 'default');
  const pwd = String(body.pwd ?? '');

  if (!content) return fail('内容为空');
  if (mode === 'custom') {
    if (!pwd) return fail('请填写加密密码');
    if ([...pwd].length > 16) return fail('密码长度不能超过 16 位');
    if (/[\u4e00-\u9fa5]/.test(pwd)) return fail('密码请勿使用中文');
  }
  const key = mode === 'custom' ? keyFromPwd(pwd) : DEFAULT_KEY;
  const out = aesEcbEncrypt(enc.encode(content), enc.encode(key));
  return json({ ok: true, data: bytesToHex(out) });
}

function splitPk(url) {
  const s = String(url || '').trim();
  const idx = s.lastIndexOf(';pk;');
  if (idx < 0) return [s, null];
  return [s.slice(0, idx), s.slice(idx + 4)];
}

/**
 * 解析 "$#<salt>#$<cipher><salt>" 形式的加密配置（kstore 等站点常见）。
 * 算法：AES-128-CBC，key = salt 右侧补 '0' 到 16 位，IV = key。
 * 失败返回 null。
 */
function tryUnwrapSaltWrapped(raw) {
  if (!raw || raw.length < 8) return null;
  if (raw[0] !== 0x24 || raw[1] !== 0x23) return null; // "$#"

  let end = -1;
  for (let i = 2; i < raw.length - 1; i++) {
    if (raw[i] === 0x23 && raw[i + 1] === 0x24) {
      end = i;
      break;
    }
  }
  if (end < 0) return null;

  const salt = dec.decode(raw.subarray(2, end));
  if (!salt || salt.length === 0 || salt.length > 16) return null;

  let body = raw.subarray(end + 2);
  const saltBytes = enc.encode(salt);

  // 去掉尾部重复的 salt（部分生成器会在末尾再拼一次）
  if (
    body.length > saltBytes.length &&
    body.subarray(body.length - saltBytes.length).every((v, i) => v === saltBytes[i])
  ) {
    body = body.subarray(0, body.length - saltBytes.length);
  }
  if (body.length === 0 || body.length % 16 !== 0) return null;

  const keyBytes = enc.encode((salt + '0000000000000000').slice(0, 16));
  const plain = aesCbcDecrypt(body, keyBytes, keyBytes);
  if (plain === null) return null;
  return dec.decode(plain);
}

/**
 * 解析 "<base64(标记)>**<payload>" 形式的配置（kstore.vip 等站点常见）。
 * 例：YmFzZTY0**eyJzcGlkZXIi...  →  base64("base64") + base64(JSON)
 * 标记决定 payload 的解码方式；未知标记时按 base64 / hex 依次尝试。
 * 失败返回 null。
 */
function tryUnwrapTagged(text) {
  const t = String(text || '').trim();
  const idx = t.indexOf('**');
  if (idx <= 0) return null;

  const tagRaw = t.slice(0, idx).trim();
  if (!tagRaw || tagRaw.length > 64 || /\s/.test(tagRaw)) return null;

  let tag = '';
  try {
    tag = dec.decode(base64ToBytes(tagRaw)).trim();
  } catch {
    return null;
  }
  if (!/^[A-Za-z0-9_\-]{2,24}$/.test(tag)) return null;

  const payload = t.slice(idx + 2).trim();
  if (!payload) return null;

  const decoders = [];
  if (tag === 'base64') decoders.push(() => dec.decode(base64ToBytes(payload)));
  else if (tag === 'hex') decoders.push(() => dec.decode(hexToBytes(payload)));
  // 未知标记（或标记与内容不符）时依次兜底
  decoders.push(() => dec.decode(base64ToBytes(payload)));
  decoders.push(() => dec.decode(hexToBytes(payload)));

  for (const fn of decoders) {
    try {
      const out = fn();
      if (out && out.trim()) return out;
    } catch {}
  }
  return null;
}

function tryDecryptContent(content, key, depth = 0) {
  const text = String(content || '').trim();
  if (!text) return { ok: false };

  // 明文：能解析成 JSON
  if (parseLenientJson(text) !== null) return { ok: true, plain: text, encrypted: false };

  // 标记式编码：<base64(tag)>**<payload>
  if (depth < 2) {
    const tagged = tryUnwrapTagged(text);
    if (tagged !== null) {
      const inner = tryDecryptContent(tagged, key, depth + 1);
      if (inner.ok) return inner;
      return { ok: true, plain: tagged, encrypted: true };
    }
  }

  // 密文（hex）
  if (!looksLikeCipher(text)) return { ok: false };
  const raw = hexToBytes(text);
  if (!raw) return { ok: false };

  // 1) "$#salt#$ ... salt" 包裹格式（AES-CBC，内嵌 salt 派生密钥）
  const wrapped = tryUnwrapSaltWrapped(raw);
  if (wrapped !== null) return { ok: true, plain: wrapped, encrypted: true };

  // 2) 标准 AES-128-ECB（默认密钥或 ;pk; 指定的密码）
  const plain = aesEcbDecrypt(raw, enc.encode(key));
  if (plain === null) return { ok: false };
  return { ok: true, plain: dec.decode(plain), encrypted: true };
}

async function actionDecrypt(request) {
  const body = await readBody(request);
  const url = String(body.url ?? '').trim();
  if (!url) return fail('请输入接口地址', 400);
  if (/^(clan|file):\/\//i.test(url)) return fail('本地接口地址(clan://、file://)无需解密，可直接填入 TVBox 使用', 400);

  const [cleanUrl, pwd] = splitPk(url);
  const key = pwd ? keyFromPwd(pwd) : DEFAULT_KEY;

  const resp = await fetchUrl(cleanUrl);
  if (!resp.ok) return fail('请求失败：' + resp.error, 400);

  const content = dec.decode(resp.body);
  const r = tryDecryptContent(content, key);
  if (!r.ok) return fail('解密失败或格式不支持', 400);
  if (!r.plain.trim()) return fail('接口内容为空', 400);
  return json({ ok: true, type: 'json', data: r.plain });
}

async function actionDecryptUpload(request) {
  const body = await readBody(request);
  let content = String(body.content ?? '').trim();
  if (!content) return fail('请先粘贴内容', 400);
  const [text, pwd] = splitPk(content);
  const key = pwd ? keyFromPwd(pwd) : DEFAULT_KEY;
  const r = tryDecryptContent(text, key);
  if (!r.ok) return fail('解密失败或格式不支持', 400);
  return json({ ok: true, type: 'json', data: r.plain });
}

function decodeBase64Payload(value) {
  let v = String(value || '').trim();
  const idx = v.indexOf('base64,');
  if (idx >= 0) v = v.slice(idx + 7);
  v = v.replace(/\s+/g, '');
  if (!v) return null;
  try {
    return base64ToBytes(v);
  } catch {
    return null;
  }
}

function randomMarker(len = 8) {
  const alphabet = 'abcdefghijklmnopqrstuvwxyzABCDEFGHIJKLMNOPQRSTUVWXYZ0123456789';
  const bytes = new Uint8Array(len);
  crypto.getRandomValues(bytes);
  let s = '';
  for (let i = 0; i < len; i++) s += alphabet[bytes[i] % alphabet.length];
  return s;
}

async function actionImageEmbed(request) {
  const body = await readBody(request);
  const img = decodeBase64Payload(body.imageBase64);
  const content = String(body.content ?? '');
  const doEncrypt = !!body.encrypt;

  if (!img || img.length === 0) return fail('请选择图片文件', 400);
  if (!content) return fail('配置为空或过短', 400);
  if (enc.encode(content).length > 2 * 1024 * 1024) return fail('配置过大（超过 2MB），请精简后再生成', 400);

  let payload;
  if (doEncrypt) {
    payload = bytesToBase64(enc.encode(bytesToHex(aesEcbEncrypt(enc.encode(content), enc.encode(DEFAULT_KEY)))));
  } else {
    payload = bytesToBase64(enc.encode(content));
  }

  const marker = enc.encode(randomMarker(8));
  const sep = enc.encode('**');
  const payloadBytes = enc.encode(payload);
  const out = new Uint8Array(img.length + marker.length + sep.length + payloadBytes.length);
  out.set(img, 0);
  out.set(marker, img.length);
  out.set(sep, img.length + marker.length);
  out.set(payloadBytes, img.length + marker.length + sep.length);

  return new Response(out, {
    status: 200,
    headers: {
      ...CORS,
      'Content-Type': 'image/png',
      'Content-Disposition': 'attachment; filename="tvbox_config.png"',
      'Content-Length': String(out.length),
    },
  });
}

async function actionImageExtract(request) {
  const body = await readBody(request);
  const img = decodeBase64Payload(body.imageBase64);
  if (!img || img.length === 0) return fail('请选择一张图片', 400);

  // 找最后一个 IEND
  const IEND = [0x49, 0x45, 0x4e, 0x44];
  let pos = -1;
  for (let i = img.length - 8; i >= 0; i--) {
    if (img[i] === IEND[0] && img[i + 1] === IEND[1] && img[i + 2] === IEND[2] && img[i + 3] === IEND[3]) {
      pos = i;
      break;
    }
  }
  if (pos < 0) return fail('未在图片中找到配置数据', 400);

  const tail = dec.decode(img.subarray(pos + 8));
  const sep = tail.indexOf('**');
  if (sep < 0) return fail('未在图片中找到配置数据', 400);

  let data;
  try {
    data = dec.decode(base64ToBytes(tail.slice(sep + 2).trim()));
  } catch {
    return fail('提取或解密失败', 400);
  }
  if (!data) return fail('提取或解密失败', 400);

  if (looksLikeCipher(data)) {
    const plain = aesEcbDecrypt(hexToBytes(data.trim()), enc.encode(DEFAULT_KEY));
    if (plain === null) return fail('解密失败', 400);
    data = dec.decode(plain);
  }
  return json({ ok: true, type: looksLikeJson(data) ? 'json' : 'text', data });
}

async function actionMultiRepo(params) {
  let url = params.url || '';
  if (!url) return fail('请输入多仓地址');
  url = String(url);
  if (/^(clan|file):\/\//i.test(url)) return fail('本地接口地址(clan://)不支持远程拉取，请直接填入首页使用');
  if (!/^https?:\/\//i.test(url)) return fail('多仓地址必须以 http(s):// 开头');

  const resp = await fetchUrl(url);
  if (!resp.ok) return fail('请求失败：' + resp.error);

  const text = dec.decode(resp.body).trim();
  if (!text || text.startsWith('<')) return fail('接口返回了页面而非数据，请确认多仓地址是否正确');

  const parsed = parseLenientJson(text);
  if (!parsed) return fail('返回内容不是 JSON，请确认多仓地址是否正确');

  let list = null;
  let listType = 'multiRepo';
  if (Array.isArray(parsed.urls)) {
    list = parsed.urls;
  } else if (Array.isArray(parsed.storeHouse)) {
    list = parsed.storeHouse;
    listType = 'multiWarehouse';
  } else if (parsed.sites || parsed.parses) {
    return fail('这是个单仓配置，不是多仓接口');
  } else {
    return fail('未识别到多仓格式（需要 urls 或 storeHouse）');
  }

  const items = list
    .map((it) => {
      if (typeof it === 'string') return { name: '', url: it };
      if (it && typeof it === 'object') return { name: String(it.name ?? ''), url: String(it.url ?? '') };
      return null;
    })
    .filter(Boolean);

  return json({ ok: true, items, listType, rawText: text });
}

function collectResourceUrls(config) {
  const urls = new Set();
  const add = (v) => {
    if (typeof v !== 'string') return;
    const s = v.trim();
    if (!/^https?:\/\//i.test(s)) return;
    urls.add(s.split(/;(?=md5;|pk;)/i)[0]);
  };
  if (config && typeof config === 'object') {
    add(config.spider);
    for (const group of ['sites', 'parses', 'lives', 'walls']) {
      const arr = config[group];
      if (!Array.isArray(arr)) continue;
      for (const item of arr) {
        if (!item || typeof item !== 'object') continue;
        for (const k of ['jar', 'spider', 'ext']) {
          const v = item[k];
          if (typeof v === 'string') add(v);
          else if (Array.isArray(v)) v.forEach(add);
        }
      }
    }
  }
  return [...urls];
}

async function resolveConfigFromBody(request) {
  const body = await readBody(request);
  if (body.config && typeof body.config === 'object') return body.config;
  if (typeof body.rawSource === 'string') {
    const cfg = parseLenientJson(body.rawSource);
    if (cfg) return cfg;
  }
  return null;
}

async function actionLocalPackAnalyze(request) {
  const cfg = await resolveConfigFromBody(request);
  if (!cfg) return fail('配置无效');
  const urls = collectResourceUrls(cfg);
  return json({
    ok: true,
    count: urls.length,
    urls: urls.map((u) => ({ url: u, name: (u.split('/').pop() || u).split('?')[0] })),
  });
}

// ---- 极简 zip（仅存储，不压缩） ----
const CRC_TABLE = (() => {
  const t = new Uint32Array(256);
  for (let n = 0; n < 256; n++) {
    let c = n;
    for (let k = 0; k < 8; k++) c = c & 1 ? 0xedb88320 ^ (c >>> 1) : c >>> 1;
    t[n] = c >>> 0;
  }
  return t;
})();

function crc32(bytes) {
  let c = 0xffffffff;
  for (let i = 0; i < bytes.length; i++) c = CRC_TABLE[(c ^ bytes[i]) & 0xff] ^ (c >>> 8);
  return (c ^ 0xffffffff) >>> 0;
}

function zipStore(files) {
  // files: [{name, data:Uint8Array}]
  const chunks = [];
  const central = [];
  let offset = 0;

  const te = new TextEncoder();
  const u16 = (v) => [v & 0xff, (v >>> 8) & 0xff];
  const u32 = (v) => [v & 0xff, (v >>> 8) & 0xff, (v >>> 16) & 0xff, (v >>> 24) & 0xff];

  for (const f of files) {
    const nameBytes = te.encode(f.name);
    const crc = crc32(f.data);
    const size = f.data.length;

    const local = new Uint8Array([
      ...u32(0x04034b50),
      ...u16(20), ...u16(0x0800), ...u16(0), ...u16(0), ...u16(0),
      ...u32(crc), ...u32(size), ...u32(size),
      ...u16(nameBytes.length), ...u16(0),
    ]);
    chunks.push(local, nameBytes, f.data);

    central.push(
      new Uint8Array([
        ...u32(0x02014b50),
        ...u16(20), ...u16(20), ...u16(0x0800), ...u16(0), ...u16(0), ...u16(0),
        ...u32(crc), ...u32(size), ...u32(size),
        ...u16(nameBytes.length), ...u16(0), ...u16(0), ...u16(0), ...u16(0),
        ...u32(0), ...u32(offset),
        ...new Uint8Array(nameBytes),
      ])
    );
    offset += local.length + nameBytes.length + size;
  }

  let centralSize = 0;
  for (const c of central) centralSize += c.length;

  const end = new Uint8Array([
    ...u32(0x06054b50), ...u16(0), ...u16(0),
    ...u16(files.length), ...u16(files.length),
    ...u32(centralSize), ...u32(offset), ...u16(0),
  ]);

  const total = offset + centralSize + end.length;
  const out = new Uint8Array(total);
  let p = 0;
  for (const c of chunks) {
    out.set(c, p);
    p += c.length;
  }
  for (const c of central) {
    out.set(c, p);
    p += c.length;
  }
  out.set(end, p);
  return out;
}

async function actionLocalPack(request) {
  const cfg = await resolveConfigFromBody(request);
  if (!cfg) return fail('配置无效');

  const urls = collectResourceUrls(cfg);
  const files = [];
  const used = new Set();
  let total = 0;

  const readme = enc.encode(
    'TVBox 本地资源包\n=================\n' +
      '本压缩包由 TVBox 接口编辑器（Cloudflare Worker 版）生成。\n' +
      '时间：' + new Date().toISOString() + '\n' +
      '资源数量：' + urls.length + '\n\n' +
      '用法：把本包内文件放到可访问目录，再把配置里的 jar / spider 地址改成对应地址即可。\n'
  );
  files.push({ name: '使用说明.txt', data: readme });

  for (let i = 0; i < urls.length; i++) {
    if (total > PACK_MAX_TOTAL) break;
    const u = urls[i];
    const r = await fetchUrl(u);
    if (!r.ok) {
      files.push({
        name: `下载失败/${String(i + 1).padStart(2, '0')}_失败.txt`,
        data: enc.encode(`地址：${u}\n原因：${r.error}\n`),
      });
      continue;
    }
    total += r.body.length;
    let name = (u.split('/').pop() || '').split('?')[0] || `resource_${i + 1}`;
    if (!name.includes('.')) name = `resource_${i + 1}`;
    let base = name;
    let n = 1;
    while (used.has(name)) {
      const dot = base.lastIndexOf('.');
      name = dot > 0 ? `${base.slice(0, dot)}_${++n}${base.slice(dot)}` : `${base}_${++n}`;
    }
    used.add(name);
    files.push({ name, data: r.body });
  }

  const zipBytes = zipStore(files);
  return new Response(zipBytes, {
    status: 200,
    headers: {
      ...CORS,
      'Content-Type': 'application/zip',
      'Content-Disposition': 'attachment; filename="tvbox_local_pack.zip"',
      'Content-Length': String(zipBytes.length),
    },
  });
}

// ======================= 路由 =======================

function resolveRoute(url) {
  const qs = url.search.startsWith('?') ? url.search.slice(1) : '';
  let raw = '';

  const m = qs.match(/(?:^|&)(?:action|route)=([^&]*)/);
  if (m) raw = m[1];
  else raw = url.pathname.replace(/^\//, '');

  let action = raw;
  let params = {};
  const qi = raw.indexOf('?');
  if (qi >= 0) {
    action = raw.slice(0, qi);
    for (const [k, v] of new URLSearchParams(raw.slice(qi + 1))) params[k] = v;
  } else {
    // 也接受普通查询参数
    for (const [k, v] of url.searchParams) {
      if (k !== 'action' && k !== 'route') params[k] = v;
    }
  }

  try {
    action = decodeURIComponent(action);
  } catch {}
  action = action.replace(/^\/+|\/+$/g, '').toLowerCase().replace(/^api\//, '');
  return { action, params };
}

export async function onRequest(context) {
  const request = context.request;
    const url = new URL(request.url);

    if (request.method === 'OPTIONS') {
      return new Response(null, { status: 204, headers: CORS });
    }

    const { action, params } = resolveRoute(url);

    try {
      switch (action) {
        case '':
        case 'index': {
          const origin = url.origin;
          return new Response(
            'TVBox 接口编辑器 Cloudflare Worker 后端运行正常。\n\n' +
              '接口前缀：' + origin + '/?action=\n' +
              '前端配置：window.TVBOX_API_BASE = "' + origin + '/?action=";\n',
            { headers: { ...CORS, 'Content-Type': 'text/plain; charset=utf-8' } }
          );
        }
        case 'site-config':
          return actionSiteConfig();
        case 'encrypt':
          return await actionEncrypt(request);
        case 'decrypt':
          return await actionDecrypt(request);
        case 'decrypt/upload':
          return await actionDecryptUpload(request);
        case 'image/embed':
          return await actionImageEmbed(request);
        case 'image/extract':
          return await actionImageExtract(request);
        case 'multi-repo':
          return await actionMultiRepo(params);
        case 'cache/search':
          return json({ ok: true, items: [], total: 0 });
        case 'cache/search/extra':
          return json({ ok: true, extraContents: [] });
        case 'local-pack/analyze':
          return await actionLocalPackAnalyze(request);
        case 'local-pack':
          return await actionLocalPack(request);
        case 'decrypt/spider-jar':
          return fail('Worker 版暂不支持 jar 分析，请直接在配置中保留原 jar 地址');
        case 'dc':
          return fail('后台功能未启用');
        default:
          return fail('未知接口：' + action, 404);
      }
    } catch (e) {
      return fail('服务器异常：' + String((e && e.message) || e), 500);
    }
}
