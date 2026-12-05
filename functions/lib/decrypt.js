// ============================================================================
// TVBox 配置解密库
// 与 https://bjq.catvod.site/（配置编辑器 - TVBox/猫影视）的解密逻辑保持一致
// ============================================================================
//
// 说明：该网页是纯前端页面，真正的解密在它的后端接口：
//   POST /api/decrypt          { url }      → { ok, data }        （按 URL 拉取并解密）
//   POST /api/decrypt/upload   { content }  → { ok, type, data }  （上传文本解密）
// 拿到的 data 再由前端 Cn(My(text)) 做一次宽松 JSON 修复，然后用 _y/wy 补全
// "./" "../" 相对地址，最后美化输出。本文件按同样的流程用纯浏览器 API 实现。
//
// 与原 decrypt.js 的差异（实测结果，逐条验证过）：
//   ✔ 支持：2423 自解密格式；`**` 编码标记格式（base64**…）；
//           图片隐写（图片二进制 + ** + Base64，如饭太硬）；纯 JSON
//           （含整行 // 与 # 注释、尾随逗号、BOM）。
//   ✘ 不支持：裸 Base64、Gzip+Base64、十六进制 JSON、data: URL、
//             块注释、行尾（非整行）注释。
//   ⚙ 以上“不支持”的格式可以用 { lenient: true } 开启兜底（默认关闭，
//     严格模式仍与网页逐字节一致；见第六节）。
//   ✘ 不再使用旧版“猜”的固定 key（1234567890123456 / tvbox1234567890 …）。
//   ✘ 不再按字段名（url/link/pic…）把任意相对地址补成绝对地址，
//     只处理以 "./" 或 "../" 开头的字符串（和网页的 wy 完全一致）。
//
// 2423 格式（旧版理解是错的，这里是网页实际使用的算法）：
//
//   2423 <hex(key)> 2324 <hex(cipher)> <hex(iv)>
//   │    │           │    │              └ 最后 26 个 hex 字符 = 13 字节 IV
//   │    │           │    └ 密文
//   │    │           └ 分隔符（"#$" 的 hex，即 0x23 0x24）
//   │    └ key（"$#" 之后、"#$" 之前）
//   └ 前缀（"$#" 的 hex，即 0x24 0x23）
//
//   · key / iv 先 hex→字节→UTF-8 字符串，再右补 '0'（0x30）到 16 字节，
//     超过 16 字节则截断到 16 字节；
//   · AES-128-CBC + PKCS#7 解密；
//   · 解密结果如果仍然以 2423 开头，最多再解一层（网页实测最多连续解密 2 层）。
//
// `**` 编码标记格式（例如 https://8815.kstore.vip/tvbox/wmz）：
//
//   <base64(编码名)> ** <base64(内容)> [ ** <base64(内容)> … ]
//
//   · 编码名通常是 base64 / base32 / base16（大小写不敏感）；
//   · 标记后的各段逐段 Base64 解码并首尾相接；
//   · 兼容 URL-safe 与缺失的 = 填充，非 Base64 字符会被忽略；
//   · 例：\nYmFzZTY0**eyJzcGlkZXIiOiJodHRwczovG… （YmFzZTY0 = "base64"）
//
// 图片隐写格式（例如 http://www.饭太硬.net/tv ）：
//
//   <JPEG/PNG/GIF/BMP/WEBP 图片二进制> ** <base64(JSON)>
//
//   · 取最后一个 "**" 之后的内容做 Base64 解码即可；
//   · 用 fetch 时建议传 arrayBuffer()（字节）给本库，识别最稳；
//     传 text() 的字符串也能识别（二进制字节会变成 U+FFFD，据此判断）。
//
// 典型用法：
//   import { decryptAndProcess } from './decrypt.js';
//   const text = await (await fetch(configUrl)).text();
//   const json = await decryptAndProcess(text, configUrl);   // 美化后的 JSON 字符串
//
// 一步到位（自动带 TVBox/okhttp User-Agent，适合 Node / QuickJS / TVBox 运行时）：
//   import { fetchAndProcess } from './decrypt.js';
//   const json = await fetchAndProcess('http://fish.y456y.com/');
//
// 注意：不少站点对浏览器 UA 返回 HTML、对 okhttp UA 才返回配置 JSON
// （fish.y456y.com 就是如此）；浏览器里改不了 User-Agent，请用代理或后端转发。
//
// 需要兼容网页不认、但 TVBox 生态里常见的 Base64 / Gzip / hex / `**` 图片隐写时：
//   const json = await decryptAndProcess(text, configUrl, { lenient: true });
//
// 只想拿到“网页后端返回的那段 data”而不做前端补全/美化：
//   const data = await decryptConfigText(text);
//   const data2 = await decryptConfigText(text, { lenient: true });
// ============================================================================

const PAD_BYTE = 0x30; // '0'，key/iv 不足 16 字节时右侧补齐用的字符
const PAD_LEN = 16;
const IV_HEX_LEN = 26; // 13 个字符的 IV（hex 表示固定 26 位）
const URL_SLASH_SLASH = '___URL_SLASH_SLASH___'; // 清理注释时用来保护 http(s)://
const DECRYPT_FAILED = '解密失败或格式不支持';
const HTML_ERROR =
  '返回的是 HTML 页面，不是配置文件；请用 TVBox/okhttp 的 User-Agent 请求（可改用 fetchAndProcess）';
// 很多站点对浏览器 UA 返回网页、对 okhttp 之类的 UA 才返回配置 JSON（如 fish.y456y.com）
const DEFAULT_USER_AGENT = 'okhttp/3.15.0';

/* ---------------------------------------------------------------------------
 * 基础工具
 * ------------------------------------------------------------------------- */

/** 十六进制字符串 → Uint8Array（允许前后空白，忽略大小写） */
export function hexToBytes(hex) {
  const h = String(hex).replace(/\s+/g, '');
  if (h.length % 2 !== 0) throw new Error('hex 长度为奇数');
  if (!/^[0-9a-fA-F]*$/.test(h)) throw new Error('包含非十六进制字符');
  const out = new Uint8Array(h.length / 2);
  for (let i = 0; i < out.length; i++) {
    out[i] = parseInt(h.substr(i * 2, 2), 16);
  }
  return out;
}

/** Uint8Array → 十六进制字符串 */
export function bytesToHex(bytes) {
  return Array.from(bytes, (b) => b.toString(16).padStart(2, '0')).join('');
}

/** 把字符串 / Uint8Array / ArrayBuffer 统一转成文本 */
function toText(input) {
  if (typeof input === 'string') return input;
  if (input instanceof Uint8Array) return new TextDecoder('utf-8').decode(input);
  if (input instanceof ArrayBuffer) return new TextDecoder('utf-8').decode(new Uint8Array(input));
  return String(input ?? '');
}

/** 去掉 UTF-8 BOM */
function stripBom(text) {
  return text.charCodeAt(0) === 0xfeff ? text.slice(1) : text;
}

/**
 * key / iv 规整：截断到 16 字节，不足 16 字节右侧补 '0'（0x30）。
 * 与网页一致 —— 实测 6、8、16、17、20 字符的 key 都能解开。
 */
function normalizeKeyIv(bytes) {
  const out = new Uint8Array(PAD_LEN).fill(PAD_BYTE);
  out.set(bytes.subarray(0, PAD_LEN), 0);
  return out;
}

/** AES-128-CBC 解密（WebCrypto 会自动去掉 PKCS#7 填充） */
async function aes128CbcDecrypt(cipherBytes, keyBytes, ivBytes) {
  const cryptoKey = await crypto.subtle.importKey(
    'raw',
    keyBytes,
    { name: 'AES-CBC' },
    false,
    ['decrypt'],
  );
  const plain = await crypto.subtle.decrypt(
    { name: 'AES-CBC', iv: ivBytes },
    cryptoKey,
    cipherBytes,
  );
  return new Uint8Array(plain);
}

/* ---------------------------------------------------------------------------
 * 一、2423 自解密格式
 * ------------------------------------------------------------------------- */

/**
 * 判断一段文本是不是 2423 加密格式（已 trim、已去 BOM）。
 */
export function is2423(text) {
  return /^2423/i.test(text);
}

/**
 * 解密一层 2423（解密失败会抛错）。
 * @param {string} text 形如 2423<hex(key)>2324<hex(cipher)><hex(iv)>
 * @returns {Promise<string>} UTF-8 明文（已 trim）
 */
export async function decrypt2423Once(text) {
  const s = stripBom(toText(text)).trim();
  if (!is2423(s)) throw new Error('不是 2423 格式');

  // 注意：分隔符只在 2423 之后找第一个，且整段 hex 中间不能有换行/空格
  const sep = s.indexOf('2324', 4);
  if (sep < 0) throw new Error('缺少 2324 分隔符');

  const keyHex = s.slice(4, sep);
  const rest = s.slice(sep + 4);
  if (rest.length <= IV_HEX_LEN) throw new Error('密文长度不足');
  if (rest.length % 2 !== 0) throw new Error('密文 hex 长度为奇数');

  // IV 固定取最后 26 个 hex 字符（13 字节），剩余部分才是密文
  const ivHex = rest.slice(-IV_HEX_LEN);
  const cipherHex = rest.slice(0, -IV_HEX_LEN);

  const key = normalizeKeyIv(hexToBytes(keyHex));
  const iv = normalizeKeyIv(hexToBytes(ivHex));
  const cipherBytes = hexToBytes(cipherHex);
  if (cipherBytes.length === 0 || cipherBytes.length % 16 !== 0) {
    throw new Error('密文长度不是 16 的倍数');
  }

  const plainBytes = await aes128CbcDecrypt(cipherBytes, key, iv);
  return new TextDecoder('utf-8').decode(plainBytes).trim();
}

/**
 * 连续解密 2423，最多 maxPass 层（网页实测为 2 层）。
 * 若 maxPass 层解完仍以 2423 开头，则原样返回（网页也是把这段文本直接吐出来）。
 */
export async function decrypt2423Config(text, maxPass = 2) {
  let s = stripBom(toText(text)).trim();
  for (let pass = 0; pass < maxPass && is2423(s); pass++) {
    s = await decrypt2423Once(s);
  }
  return s;
}

/* ---------------------------------------------------------------------------
 * 二、`**` 编码标记格式（实测网页确实支持，最初探测时漏掉了）
 *
 *     <base64(编码名)> ** <base64(内容)> [ ** <base64(内容)> … ]
 *
 *   · 编码名一般是 base64 / base32 / base16（大小写不敏感）；
 *   · 标记之后可以有任意多段，逐段 Base64 解码后首尾相接；
 *   · 各段兼容 URL-safe（- _）与缺失的 = 填充，非 Base64 字符会被忽略；
 *   · 若第一段解码出来不是 base 开头的编码名，则要求它是合法 JSON，
 *     此时网页只返回最后一段的解码结果；
 *   · 例如：\nYmFzZTY0**eyJzcGlkZXIiOiJodHRwczovG…
 *           （YmFzZTY0 是 "base64" 的 Base64）
 * ------------------------------------------------------------------------- */

const CODEC_MARKER = /^base(16|32|64)/;

/** 宽松 Base64 解码：忽略非 Base64 字符，兼容 URL-safe 与缺失填充 */
function decodeBase64Loose(text) {
  let s = String(text).replace(/\s+/g, '').replace(/-/g, '+').replace(/_/g, '/');
  s = s.replace(/[^A-Za-z0-9+/=]/g, '').replace(/=+$/, '');
  const mod = s.length % 4;
  if (mod === 1) throw new Error('Base64 长度不合法');
  if (mod) s += '='.repeat(4 - mod);
  const bin = atob(s);
  const bytes = new Uint8Array(bin.length);
  for (let i = 0; i < bin.length; i++) bytes[i] = bin.charCodeAt(i);
  return new TextDecoder('utf-8').decode(bytes).trim();
}

/**
 * 解析 `**` 编码标记格式；不匹配时返回 null（不抛错）。
 * @param {string} text
 * @returns {string|null}
 */
export function decodeEncodedSegments(text) {
  const s = stripBom(toText(text)).trim();
  if (!s.includes('**')) return null;

  const parts = s.split('**').map((p) => p.trim());
  if (parts.length < 2 || !parts[0]) return null;

  let decoded;
  try {
    decoded = parts.map(decodeBase64Loose);
  } catch {
    return null;
  }

  // 标准写法：第一段是编码名（base64 / base32 / base16），后面全部是内容
  if (CODEC_MARKER.test(decoded[0].toLowerCase())) {
    const payload = decoded.slice(1).join('');
    return payload || null;
  }

  // 没有编码名：第一段必须是合法 JSON，网页只返回最后一段
  if (tryJsonParse(decoded[0]).ok) return decoded[decoded.length - 1] || null;

  return null;
}

/* ---------------------------------------------------------------------------
 * 二·附、图片隐写：图片二进制 + "**" + Base64（饭太硬等接口）
 *     网页遇到图片配置也能解（它按 Content-Type/魔数识别），这里按魔数 + 文本特征识别。
 *     · 传 Uint8Array/ArrayBuffer 时按图片魔数（JPEG/PNG/GIF/BMP/WEBP）判断；
 *     · 传字符串时（fetch().text() 的结果）二进制字节会变成 U+FFFD，
 *       因此看到 "**" 前面有替换字符就按图片隐写处理。
 * ------------------------------------------------------------------------- */

/** 判断字节流是不是常见图片格式 */
export function imageKind(bytes) {
  if (!bytes || bytes.length < 12) return null;
  const b = bytes;
  if (b[0] === 0xff && b[1] === 0xd8 && b[2] === 0xff) return 'jpeg';
  if (b[0] === 0x89 && b[1] === 0x50 && b[2] === 0x4e && b[3] === 0x47) return 'png';
  if (b[0] === 0x47 && b[1] === 0x49 && b[2] === 0x46) return 'gif';
  if (b[0] === 0x42 && b[1] === 0x4d) return 'bmp';
  if (b[0] === 0x52 && b[1] === 0x49 && b[2] === 0x46 && b[3] === 0x46 &&
      b[8] === 0x57 && b[9] === 0x45 && b[10] === 0x42 && b[11] === 0x50) return 'webp';
  return null;
}

/** 从图片字节里取最后一个 "**" 之后的内容并 Base64 解码 */
function extractImagePayloadFromBytes(bytes) {
  for (let i = bytes.length - 2; i >= 0; i--) {
    if (bytes[i] === 0x2a && bytes[i + 1] === 0x2a) {
      const tail = new TextDecoder('utf-8').decode(bytes.subarray(i + 2)).trim();
      if (!tail) return null;
      try {
        return decodeBase64Loose(tail) || null;
      } catch {
        return null;
      }
    }
  }
  return null;
}

/** 从“被当成文本读进来”的图片里取 "**" 之后的内容 */
function extractImagePayloadFromText(text) {
  const idx = text.lastIndexOf('**');
  if (idx < 0) return null;
  const tail = text.slice(idx + 2).trim();
  if (!tail) return null;
  try {
    return decodeBase64Loose(tail) || null;
  } catch {
    return null;
  }
}

/**
 * 图片隐写提取；不是图片返回 null。
 * 网页在图片分支会先去注释、再 JSON.parse + 紧凑序列化（与 `**` 编码标记分支不同），
 * 这里保持一致。
 * @param {string} text 文本形式的内容
 * @param {Uint8Array|null} bytes 原始字节（如果调用方给的是字节）
 */
export function extractImagePayload(text, bytes = null) {
  let decoded = null;
  if (bytes && imageKind(bytes)) {
    decoded = extractImagePayloadFromBytes(bytes);
  }
  // fetch().text() 读二进制图片时，无效字节会变成 U+FFFD
  if (decoded === null && text.includes('\uFFFD') && text.includes('**')) {
    decoded = extractImagePayloadFromText(text);
  }
  if (decoded === null) return null;

  // 与网页一致：去注释 / 尾随逗号后重新序列化成紧凑 JSON
  const parsed = tryJsonParse(cleanConfigText(decoded));
  return parsed.ok ? JSON.stringify(parsed.value) : decoded;
}

/* ---------------------------------------------------------------------------
 * 三、纯文本 JSON 的清理（与网页后端一致）
 *     · 删除整行注释：一行去掉左侧空白后以 // 或 # 开头 → 整行删除
 *     · 删除尾随逗号：,}  ,]  （允许中间有空白）
 *     · 行尾注释（{"a":1} // x）与块注释都不支持
 * ------------------------------------------------------------------------- */

/** 网页后端的 JSON 清理逻辑 */
export function cleanConfigText(text) {
  const lines = stripBom(toText(text))
    .split('\n')
    .filter((line) => {
      const t = line.trimStart();
      return !t.startsWith('//') && !t.startsWith('#');
    });
  return lines
    .join('\n')
    .replace(/,(\s*[}\]])/g, '$1')
    .trim();
}

function tryJsonParse(text) {
  try {
    return { ok: true, value: JSON.parse(text) };
  } catch {
    return { ok: false, value: undefined };
  }
}

/**
 * 严格模式核心逻辑（= 网页后端 /api/decrypt）：
 *   1. 去 BOM + trim；
 *   2. 以 2423 开头 → AES 解密（最多 2 层），解密结果原样返回（不再做 JSON 清理）；
 *   3. 图片隐写（图片二进制 + ** + Base64）→ 取 ** 之后的 Base64 解码；
 *   4. `**` 编码标记格式（base64**…）→ 逐段 Base64 解码；
 *   5. 否则先直接 JSON.parse，成功就原样返回；
 *   6. 失败再按 cleanConfigText 清理后解析，成功返回清理后的文本；
 *   7. 仍失败 → 抛错（网页返回“解密失败或格式不支持”）。
 */
async function decodeStrictText(text, bytes = null) {
  // 2423：解密后直接返回，网页不做后续 JSON 校验（解出来不是 JSON 也照样返回）
  if (is2423(text)) {
    try {
      return await decrypt2423Config(text);
    } catch (err) {
      throw new Error(DECRYPT_FAILED, { cause: err });
    }
  }

  // 图片隐写（饭太硬等）
  const imagePayload = extractImagePayload(text, bytes);
  if (imagePayload !== null) return imagePayload;

  // 明显是网页（有些站点对浏览器 UA 返回 HTML，对 okhttp UA 才返回配置）
  if (/^<(!doctype\s+html|html[\s>])/i.test(text)) throw new Error(HTML_ERROR);

  // `**` 编码标记格式（base64**…），解密结果同样原样返回
  const segments = decodeEncodedSegments(text);
  if (segments !== null) return segments;

  if (tryJsonParse(text).ok) return text;

  const cleaned = cleanConfigText(text);
  if (tryJsonParse(cleaned).ok) return cleaned;

  throw new Error(DECRYPT_FAILED);
}

/**
 * 解密配置文本。
 *
 * 默认严格模式，行为和网页完全一致；传 `{ lenient: true }` 时，严格模式失败后
 * 会再尝试网页并不支持、但 TVBox 生态里常见的几种格式（见第六节）作为兜底。
 *
 * 提示：图片隐写（饭太硬等）用 `await res.arrayBuffer()` 传字节最稳；
 * 用 `res.text()` 得到字符串也能识别（二进制会变成 U+FFFD）。
 *
 * @param {string|Uint8Array|ArrayBuffer} rawText 配置原文
 * @param {{lenient?: boolean}} [options]
 * @returns {Promise<string>} 解密 / 清理后的文本
 */
export async function decryptConfigText(rawText, options = {}) {
  const bytes =
    rawText instanceof Uint8Array
      ? rawText
      : rawText instanceof ArrayBuffer
        ? new Uint8Array(rawText)
        : null;
  const text = stripBom(toText(rawText)).trim();
  if (!text) throw new Error('内容为空');

  try {
    return await decodeStrictText(text, bytes);
  } catch (err) {
    if (!options || !options.lenient) throw err;

    // 宽松模式：原始字节本身就是 gzip 的情况
    if (bytes && isGzip(bytes)) {
      try {
        const got = await finalizeLenientCandidate(await bytesToConfigText(bytes));
        if (got) return got;
      } catch {
        /* 继续尝试其它方式 */
      }
    }

    const got = await decodeLenientText(text);
    if (got) return got;
    throw err;
  }
}


/* ---------------------------------------------------------------------------
 * 四、宽松 JSON 修复（网页前端 Cn / My 的等价实现）
 *     网页拿到后端 data 后还会再修一次，因此像尾随逗号、单引号、
 *     行内注释、JSON 后面的多余文字都能被修掉。
 *     下面三个函数是从网页 bundle 中 1:1 移植的算法。
 * ------------------------------------------------------------------------- */

/** 删除整行注释（与网页 zy 一致） */
function stripCommentLines(text) {
  return text
    .split('\n')
    .filter((line) => {
      const t = line.trimStart();
      return !t.startsWith('//') && !t.startsWith('#');
    })
    .join('\n');
}

/** 删除行内 // 注释（与网页 Oy 一致，能识别字符串里的 // 和 // { ... }） */
function stripInlineComments(text) {
  let out = '';
  let i = 0;
  const len = text.length;
  let inString = false;
  let quote = '';
  let skipDepth = 0;

  while (i < len) {
    const ch = text[i];

    // 跳过 // 后面被注释掉的整个 { ... } 对象
    if (skipDepth > 0) {
      if (ch === '{') {
        skipDepth += 1;
      } else if (ch === '}') {
        skipDepth -= 1;
        if (skipDepth === 0) {
          i += 1;
          while (i < len && (text[i] === ',' || text[i] === ' ' || text[i] === '\t')) i += 1;
          if (i < len && out.length > 0) {
            const prev = out[out.length - 1];
            const next = text[i];
            if ((prev === '}' || prev === ']') && (next === '{' || next === '[' || next === '"')) {
              out += ',';
            }
          }
          continue;
        }
      }
      i += 1;
      continue;
    }

    // 字符串内部：原样保留
    if (inString) {
      if (ch === '\\' && i + 1 < len) {
        out += ch + text[i + 1];
        i += 2;
        continue;
      }
      if (ch === quote) {
        inString = false;
        out += ch;
        i += 1;
        continue;
      }
      out += ch;
      i += 1;
      continue;
    }

    // 字符串开始
    if ((ch === '"' || ch === "'") && (i === 0 || text[i - 1] !== '\\')) {
      inString = true;
      quote = ch;
      out += ch;
      i += 1;
      continue;
    }

    // 行内 // 注释
    if (ch === '/' && i + 1 < len && text[i + 1] === '/') {
      i += 2;
      while (i < len && (text[i] === ' ' || text[i] === '\t')) i += 1;
      // // { ... } 这种“注释掉一个对象”的写法
      if (i < len && text[i] === '{') {
        skipDepth = 1;
        i += 1;
        while (out.length > 0 && /[,\s]/.test(out[out.length - 1])) out = out.slice(0, -1);
        continue;
      }
      while (i < len && text[i] !== '\n') i += 1;
      if (i < len) {
        out += '\n';
        i += 1;
      }
      continue;
    }

    out += ch;
    i += 1;
  }
  return out;
}

/** 单引号字符串 → 双引号字符串（与网页 Ay 一致） */
function singleToDoubleQuotes(text) {
  let out = '';
  let i = 0;
  const len = text.length;
  let inString = false;

  while (i < len) {
    const ch = text[i];
    if (inString) {
      if (ch === '\\' && i + 1 < len) {
        out += ch + text[i + 1];
        i += 2;
        continue;
      }
      if (ch === '"') {
        inString = false;
        out += ch;
        i += 1;
        continue;
      }
      out += ch;
      i += 1;
      continue;
    }
    if (ch === '"') {
      inString = true;
      out += ch;
      i += 1;
      continue;
    }
    if (ch === "'") {
      i += 1;
      let value = '';
      while (i < len) {
        if (text[i] === '\\' && i + 1 < len) {
          value += text[i] + text[i + 1];
          i += 2;
          continue;
        }
        if (text[i] === "'") {
          i += 1;
          break;
        }
        value += text[i] === '"' ? '\\"' : text[i];
        i += 1;
      }
      out += `"${value}"`;
      continue;
    }
    out += ch;
    i += 1;
  }
  return out;
}

/**
 * 宽松修复 JSON 文本（网页 My 的等价实现）：
 * 删注释 → 保护 http(s):// → 删行内注释 → 还原 http:// → 单引号转双引号
 * → 截断到最后一个 } / ] → 去尾随逗号。
 */
export function repairConfigText(text) {
  if (typeof text !== 'string') return text;
  let s = stripCommentLines(text).trim();
  s = s.replace(/https?:\/\//g, (m) => m.replace('//', URL_SLASH_SLASH));
  s = stripInlineComments(s);
  s = s.split(URL_SLASH_SLASH).join('//');
  s = singleToDoubleQuotes(s);
  const end = Math.max(s.lastIndexOf('}'), s.lastIndexOf(']'));
  if (end >= 0) s = s.slice(0, end + 1);
  return s.replace(/,(\s*[}\]])/g, '$1');
}

/**
 * 解析配置文本（网页 Cn 的等价实现）。
 * @returns {{ok: boolean, value: any}} 失败时 ok=false
 */
export function parseConfig(text) {
  if (typeof text !== 'string' || !text.trim()) return { ok: false, value: null };
  const direct = tryJsonParse(text.trim());
  if (direct.ok) return direct;
  const repaired = tryJsonParse(repairConfigText(text));
  return repaired;
}

/* ---------------------------------------------------------------------------
 * 五、地址补全（网页 _y / wy 的等价实现）
 *     只处理以 "./" 或 "../" 开头的字符串，其它相对地址（如 jar/x.jar）保持原样。
 * ------------------------------------------------------------------------- */

/** 由配置 URL 推出所在目录（网页 _y） */
export function baseDirOf(sourceUrl) {
  if (sourceUrl == null || typeof sourceUrl !== 'string' || !sourceUrl.trim()) return '';
  const s = sourceUrl.trim();
  try {
    const url = new URL(s);
    const path = url.pathname || '/';
    const dir = path === '/' ? '' : path.replace(/\/[^/]*$/, '');
    return url.origin + dir + '/';
  } catch {
    return s.endsWith('/') ? s : s + '/';
  }
}

/** 递归把 "./" "../" 相对地址补成绝对地址（网页 wy） */
export function resolveRelativeUrls(value, baseDir) {
  if (baseDir == null || typeof baseDir !== 'string' || !baseDir.trim()) return value;
  const base = baseDir.trim().endsWith('/') ? baseDir.trim() : baseDir.trim() + '/';

  const walk = (node) => {
    if (typeof node === 'string') {
      if (/^https?:\/\//i.test(node)) return node;
      if (node.startsWith('./') || node.startsWith('../')) {
        try {
          return new URL(node, base).href;
        } catch {
          return node;
        }
      }
      return node;
    }
    if (Array.isArray(node)) return node.map(walk);
    if (node !== null && typeof node === 'object') {
      const out = {};
      for (const key of Object.keys(node)) out[key] = walk(node[key]);
      return out;
    }
    return node;
  };

  return walk(value);
}

/* ---------------------------------------------------------------------------
 * 六、【可选】宽松模式：网页不支持的格式（默认关闭，不影响严格模式）
 *     仅在 decryptConfigText(raw, { lenient: true }) 时作为兜底尝试：
 *       · data:...;base64,... 前缀
 *       · Base64 / Base64URL
 *       · Gzip（原始字节或 Base64 后的 gzip）
 *       · 纯十六进制 JSON
 *       · `**` 分隔的多仓文本 / 图片隐写（图片二进制 + ** + Base64）
 *     只接受最终能解析成 JSON 的结果，避免把乱码当成配置返回。
 * ------------------------------------------------------------------------- */

const MAX_LENIENT_DEPTH = 3;

function isGzip(bytes) {
  return bytes.length >= 2 && bytes[0] === 0x1f && bytes[1] === 0x8b;
}

async function gunzipBytes(bytes) {
  if (typeof DecompressionStream === 'undefined') throw new Error('当前环境不支持 gzip 解压');
  const stream = new DecompressionStream('gzip');
  const writer = stream.writable.getWriter();
  await writer.write(bytes);
  await writer.close();
  const buf = await new Response(stream.readable).arrayBuffer();
  return new Uint8Array(buf);
}

/** 字节 → 文本，自动识别 gzip 魔数 1f 8b 并解压 */
async function bytesToConfigText(bytes) {
  let data = bytes;
  if (isGzip(data)) {
    try {
      data = await gunzipBytes(data);
    } catch {
      /* 解压失败就按原文处理 */
    }
  }
  return new TextDecoder('utf-8').decode(data).trim();
}

/** Base64 / Base64URL → 字节（宽松模式用） */
export function base64ToBytes(text) {
  let s = String(text).replace(/\s+/g, '').replace(/-/g, '+').replace(/_/g, '/');
  const mod = s.length % 4;
  if (mod === 1) throw new Error('Base64 长度不合法');
  if (mod) s += '='.repeat(4 - mod);
  if (!/^[A-Za-z0-9+/]+={0,2}$/.test(s)) throw new Error('包含非 Base64 字符');
  const bin = atob(s);
  const out = new Uint8Array(bin.length);
  for (let i = 0; i < bin.length; i++) out[i] = bin.charCodeAt(i);
  return out;
}

/** 宽松模式候选结果：必须能落到 JSON 才算成功 */
async function finalizeLenientCandidate(text) {
  let s = stripBom(String(text)).trim();
  if (!s) return null;
  try {
    if (is2423(s)) s = await decrypt2423Config(s);
    if (tryJsonParse(s).ok) return s;
    const cleaned = cleanConfigText(s);
    if (tryJsonParse(cleaned).ok) return cleaned;
  } catch {
    /* 不是有效候选 */
  }
  return null;
}

/**
 * 宽松解码：依次尝试 Base64 / Gzip / hex / `**` 分隔，返回 JSON 文本或 null。
 * @param {string|Uint8Array} rawText
 * @param {number} [depth] 内部递归深度
 * @returns {Promise<string|null>}
 */
export async function decodeLenientText(rawText, depth = 0) {
  const s = stripBom(toText(rawText)).trim();
  if (!s) return null;

  // 1) 本身就能用（含 2423 与网页的清理规则）
  const direct = await finalizeLenientCandidate(s);
  if (direct) return direct;

  // 2) data:...;base64, 前缀
  const dataUrl = /^data:[^,]*;base64,/i.exec(s);
  const b64Text = dataUrl ? s.slice(dataUrl[0].length) : s;

  // 3) Base64 / Gzip+Base64
  if (b64Text.length >= 8) {
    try {
      const got = await finalizeLenientCandidate(await bytesToConfigText(base64ToBytes(b64Text)));
      if (got) return got;
    } catch {
      /* 继续尝试其它方式 */
    }
  }

  // 4) 纯十六进制
  if (/^[0-9a-fA-F]+$/.test(s) && s.length % 2 === 0) {
    try {
      const got = await finalizeLenientCandidate(await bytesToConfigText(hexToBytes(s)));
      if (got) return got;
    } catch {
      /* 继续尝试其它方式 */
    }
  }

  // 5) `**` 分隔：多仓文本 / 图片隐写（有效载荷通常在最后，从后往前试）
  if (depth < MAX_LENIENT_DEPTH && s.includes('**')) {
    const parts = s
      .split('**')
      .map((p) => p.trim())
      .filter((p) => p.length >= 8);
    for (let i = parts.length - 1; i >= 0; i--) {
      const got = await decodeLenientText(parts[i], depth + 1);
      if (got) return got;
    }
  }

  return null;
}

/* ---------------------------------------------------------------------------
 * 七、主入口：与网页“粘贴/上传配置 → 解密 → 显示 JSON”的结果保持一致
 * ------------------------------------------------------------------------- */

/**
 * 解密并处理 TVBox 配置。
 * @param {string|Uint8Array} rawText 配置原文（fetch 到的文本 / 上传的文件内容）
 * @param {string} [sourceUrl] 配置来源 URL，用于补全 "./" "../" 相对地址
 * @param {{lenient?: boolean}} [options] 传 { lenient: true } 时开启网页不支持格式的兜底
 * @returns {Promise<string>} 美化后的 JSON；若解密结果不是 JSON，则原样返回该文本
 * @throws {Error} 内容既不是 2423 也不是可解析的 JSON 时抛出“解密失败或格式不支持”
 */
export async function decryptAndProcess(rawText, sourceUrl, options = {}) {
  // 1. 后端逻辑：2423 解密 / JSON 清理（options.lenient 时附带宽松兜底）
  const decrypted = await decryptConfigText(rawText, options);

  // 2. 前端逻辑：宽松解析（不是 JSON 就原样展示）
  const parsed = parseConfig(decrypted);
  if (!parsed.ok) return decrypted;

  // 3. 前端逻辑：补全 "./" "../" 相对地址
  const resolved = sourceUrl ? resolveRelativeUrls(parsed.value, baseDirOf(sourceUrl)) : parsed.value;

  // 4. 美化输出
  return JSON.stringify(resolved, null, 2);
}

/* ---------------------------------------------------------------------------
 * 八、带请求的便捷入口
 *     很多站点对浏览器 UA 返回 HTML 页面、对 okhttp 之类 UA 才返回配置
 *     （如 fish.y456y.com），所以这里默认带 TVBox/okhttp 的 User-Agent。
 *     注意：浏览器里 User-Agent 是禁止修改的请求头，这两个函数适合
 *     Node / QuickJS / TVBox JS 运行时；纯浏览器环境请走自己的代理。
 * ------------------------------------------------------------------------- */

/** 用合适的 UA 取回原始字节 */
async function fetchConfigBytes(url, userAgent, fetchOptions = {}) {
  const headers = {
    accept: 'application/json, text/plain, */*',
    ...(fetchOptions.headers || {}),
  };
  const ua = userAgent === null ? null : userAgent || DEFAULT_USER_AGENT;
  if (ua) headers['user-agent'] = ua;

  const res = await fetch(url, {
    redirect: 'follow',
    ...fetchOptions,
    headers,
  });
  if (!res.ok) throw new Error(`请求失败：HTTP ${res.status} ${url}`);
  return new Uint8Array(await res.arrayBuffer());
}

/**
 * 请求配置地址并解密（返回解密后的原始文本）。
 * @param {string} url 配置地址
 * @param {{userAgent?: string|null, fetchOptions?: RequestInit, lenient?: boolean}} [options]
 * @returns {Promise<string>}
 */
export async function fetchConfigText(url, options = {}) {
  const { userAgent, fetchOptions, ...decodeOptions } = options || {};
  const bytes = await fetchConfigBytes(url, userAgent, fetchOptions);
  return decryptConfigText(bytes, decodeOptions);
}

/**
 * 请求配置地址、解密、补全相对地址并美化输出（一步到位）。
 * @param {string} url 配置地址
 * @param {{userAgent?: string|null, fetchOptions?: RequestInit, lenient?: boolean}} [options]
 * @returns {Promise<string>} 美化后的 JSON
 */
export async function fetchAndProcess(url, options = {}) {
  const { userAgent, fetchOptions, ...decodeOptions } = options || {};
  const bytes = await fetchConfigBytes(url, userAgent, fetchOptions);
  return decryptAndProcess(bytes, url, decodeOptions);
}

export default decryptAndProcess;
