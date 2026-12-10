/* MOBI / AZW3 解析：解析 PalmDOC 压缩文本，尽力还原可读的 HTML 正文 */
const Mobi = (() => {
  const be16 = (b, o) => (b[o] << 8) | b[o + 1];
  const be32 = (b, o) => ((b[o] << 24) >>> 0) + (b[o + 1] << 16) + (b[o + 2] << 8) + b[o + 3];

  function recordOffsets(u8) {
    const count = be16(u8, 76);
    if (count < 2 || count > 65535) throw new Error('不是有效的 MOBI 文件');
    const offs = [];
    for (let i = 0; i < count; i++) offs.push(be32(u8, 78 + i * 8));
    offs.push(u8.length);
    return offs;
  }

  function findSig(u8, from, to, sig) {
    const end = Math.min(to, from + 1024) - sig.length;
    for (let i = from; i <= end; i++) {
      let ok = true;
      for (let k = 0; k < sig.length; k++) {
        if (u8[i + k] !== sig.charCodeAt(k)) { ok = false; break; }
      }
      if (ok) return i;
    }
    return -1;
  }

  function exthValue(u8, start, len) {
    return new TextDecoder('utf-8').decode(u8.subarray(start, start + len)).replace(/\0/g, '').trim();
  }

  function parseHeader(u8, start, end) {
    if (end - start < 64) return null;
    const mobiPos = findSig(u8, start, end, 'MOBI');
    if (mobiPos < 0) return null;
    const headerLen = be32(u8, mobiPos + 4);
    const h = {
      compression: be16(u8, start),
      textLength: be32(u8, start + 4),
      textCount: be16(u8, start + 8),
      encryption: be16(u8, start + 12),
      encoding: be32(u8, mobiPos + 12) || 65001,
      version: be32(u8, mobiPos + 20),
      title: '',
      author: '',
      boundary: null
    };
    const exth = mobiPos + headerLen;
    if (headerLen > 0 && exth + 12 <= end && u8[exth] === 0x45 && u8[exth + 1] === 0x58 && u8[exth + 2] === 0x54 && u8[exth + 3] === 0x48) {
      const exthLen = be32(u8, exth + 4);
      const count = be32(u8, exth + 8);
      let p = exth + 12;
      for (let i = 0; i < count && p + 8 <= end; i++) {
        const type = be32(u8, p);
        const len = be32(u8, p + 4);
        if (len < 8 || p + len > end) break;
        const dataStart = p + 8;
        const dataLen = len - 8;
        if (type === 503) h.title = exthValue(u8, dataStart, dataLen);
        else if (type === 100) h.author = exthValue(u8, dataStart, dataLen).replace(/[;；]\s*$/, '');
        else if (type === 121 && dataLen >= 4) h.boundary = be32(u8, dataStart);
        p += len;
      }
    }
    return h;
  }

  function decompress(src, out, start, end) {
    let i = start;
    while (i < end) {
      const c = src[i++];
      if (c === 0) {
        out.push(0);
      } else if (c <= 8) {
        for (let k = 0; k < c && i < end; k++) out.push(src[i++]);
      } else if (c <= 0x7f) {
        out.push(c);
      } else if (c <= 0xbf) {
        if (i >= end) break;
        const pair = (c << 8) | src[i++];
        const dist = (pair >> 3) & 0x7ff;
        const len = (pair & 7) + 3;
        if (dist === 0) continue;
        let from = out.length - dist;
        for (let k = 0; k < len; k++) {
          out.push(from >= 0 ? out[from] : 0);
          from++;
        }
      } else {
        out.push(0x20);
        out.push(c ^ 0x80);
      }
    }
  }

  const escape = s => s.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;');

  function sanitize(html) {
    const doc = new DOMParser().parseFromString(html, 'text/html');
    doc.querySelectorAll('script,style,head,meta,link,iframe,object,embed,audio,video,svg').forEach(n => n.remove());
    doc.querySelectorAll('*').forEach(el => {
      Array.from(el.attributes).forEach(attr => {
        if (/^on/i.test(attr.name)) el.removeAttribute(attr.name);
        if ((attr.name === 'href' || attr.name === 'src') && /^\s*javascript:/i.test(attr.value)) el.removeAttribute(attr.name);
      });
    });
    doc.querySelectorAll('img').forEach(img => {
      img.removeAttribute('src');
      img.removeAttribute('srcset');
      img.style.display = 'none';
    });
    return doc.body ? doc.body.innerHTML : html;
  }

  function extract(arrayBuffer) {
    const u8 = new Uint8Array(arrayBuffer);
    if (u8.length < 200) throw new Error('文件内容不完整，无法解析');
    const offs = recordOffsets(u8);
    let header = parseHeader(u8, offs[0], offs[1]);
    if (!header) throw new Error('无法识别该文件，可能不是标准 MOBI / AZW3');
    if (header.encryption && header.encryption !== 0) throw new Error('该文件带有 DRM 保护，无法解析');

    let textStart = 1;
    if (header.boundary && header.boundary < offs.length - 2) {
      const kf8 = parseHeader(u8, offs[header.boundary], offs[header.boundary + 1]);
      if (kf8 && kf8.textCount > 0) {
        header = kf8;
        textStart = header.boundary + 1;
      }
    }

    const count = Math.min(header.textCount, offs.length - 1 - textStart);
    if (count <= 0) throw new Error('未找到书籍正文');

    const out = [];
    for (let i = 0; i < count; i++) {
      const s = offs[textStart + i];
      const e = offs[textStart + i + 1];
      if (e <= s) continue;
      if (header.compression === 2) decompress(u8, out, s, e);
      else if (header.compression === 1) for (let k = s; k < e; k++) out.push(u8[k]);
      else throw new Error('暂不支持该文件的压缩格式');
    }

    let bytes = new Uint8Array(out);
    if (header.textLength > 0 && bytes.length > header.textLength) bytes = bytes.subarray(0, header.textLength);
    // 去掉记录末尾的填充 0
    let endPos = bytes.length;
    while (endPos > 0 && bytes[endPos - 1] === 0) endPos--;
    bytes = bytes.subarray(0, endPos);

    const label = header.encoding === 1252 ? 'windows-1252' : 'utf-8';
    let text;
    try { text = new TextDecoder(label).decode(bytes); }
    catch (e) { text = new TextDecoder('utf-8').decode(bytes); }

    text = text.replace(/\u0000/g, '').replace(/\ufeff/g, '');
    const bad = (text.match(/\ufffd/g) || []).length;
    if (text.length < 20 || bad > text.length * 0.02) {
      throw new Error('该文件排版较特殊，暂时无法解析，建议转换为 EPUB 后再导入');
    }

    const looksHtml = /<\s*(html|body|p|div|br|span|h[1-6])\b/i.test(text);
    const html = looksHtml
      ? sanitize(text)
      : '<div style="white-space:pre-wrap">' + escape(text) + '</div>';

    return { title: header.title, author: header.author, html, text };
  }

  return { extract };
})();