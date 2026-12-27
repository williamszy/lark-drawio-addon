import { BlockitClient } from '@lark-opdev/block-docs-addon-api';
import { deflateRaw, inflateRaw } from 'pako';

/**
 * 云文档小组件官方客户端，封装了与文档宿主通信的全部 API
 * 文档：https://open.feishu.cn/document/client-docs/docs-add-on/docs-add-on-introduction
 */
export const DocMiniApp = new BlockitClient().initAPI();

/**
 * Record（文档数据）中的数据形态：
 * {
 *   v: 4,                 // 数据结构版本号
 *   z: 'base64(deflate(xml))',  // drawio 源 XML 经 deflate 压缩后的 base64 文本
 *   updatedAt: 1700000000000
 * }
 *
 * 历史版本：v1 为 png（xmlpng）、v2 为 svg（xmlsvg）、v3 为未压缩 xml，读取时均兼容。
 * v4 在 v3 纯文本的基础上加 deflate 压缩（drawio XML 压缩率通常 5~20 倍），
 * 文档内的预览由 drawio 官方 viewer 库在前端实时渲染（解压后喂入）。
 */
export const RECORD_VERSION = 4;

const textEncoder = new TextEncoder();
const textDecoder = new TextDecoder();

/** XML 文本 → deflate 压缩 → base64（存储用） */
export function compressXml(xml) {
  const bytes = deflateRaw(textEncoder.encode(xml));
  let bin = '';
  const CHUNK = 0x8000;
  for (let i = 0; i < bytes.length; i += CHUNK) {
    bin += String.fromCharCode.apply(null, bytes.subarray(i, i + CHUNK));
  }
  return btoa(bin);
}

/** base64 → deflate 解压 → XML 文本（读取用） */
export function decompressXml(z) {
  const bin = atob(z);
  const bytes = new Uint8Array(bin.length);
  for (let i = 0; i < bin.length; i++) bytes[i] = bin.charCodeAt(i);
  return textDecoder.decode(inflateRaw(bytes));
}

/** 生成用 app.diagrams.net 完整版直接打开该图的链接（drawio 官方 #R 压缩格式） */
export function buildAppUrl(xml) {
  // drawio 兼容格式：encodeURIComponent(xml) → raw deflate → base64 → URI 编码
  const bytes = deflateRaw(encodeURIComponent(xml));
  let bin = '';
  const CHUNK = 0x8000;
  for (let i = 0; i < bytes.length; i += CHUNK) {
    bin += String.fromCharCode.apply(null, bytes.subarray(i, i + CHUNK));
  }
  return 'https://app.diagrams.net/#R' + encodeURIComponent(btoa(bin));
}

/** 读取当前块的 Record，失败时返回空对象 */
export async function loadRecord() {
  try {
    const data = await DocMiniApp.Record.getRecord();
    return data && typeof data === 'object' ? data : {};
  } catch (e) {
    console.warn('[drawio] getRecord failed', e);
    return {};
  }
}

/** 用 drawio XML 文本（压缩后）整体替换 Record，返回存储体积（字符数）；压缩失败时降级为明文 v3 */
export async function saveRecord(xml) {
  let value;
  try {
    value = { v: RECORD_VERSION, z: compressXml(xml), updatedAt: Date.now() };
  } catch (e) {
    console.warn('[drawio] compress failed, fallback to plain xml', e);
    value = { v: 3, xml, updatedAt: Date.now() };
  }
  await DocMiniApp.Record.setRecord([
    {
      type: 'replace',
      data: { path: [], value },
    },
  ]);
  return value.z ? value.z.length : xml.length;
}

/** 从 Record 中取 drawio XML 文本（v4 解压，兼容 v3 明文） */
export function getXml(data) {
  if (data && typeof data.z === 'string' && data.z) {
    try {
      return decompressXml(data.z);
    } catch (e) {
      console.warn('[drawio] decompress failed', e);
      return '';
    }
  }
  return pickXml(data);
}

/** 从 Record 中取 drawio XML 文本（v3） */
export function pickXml(data) {
  return data && typeof data.xml === 'string' ? data.xml : '';
}

/** 从 Record 中取出历史版本（v1 png / v2 svg）的图像数据，用于兼容 */
export function pickImage(data) {
  if (!data || typeof data !== 'object') return { kind: null, dataUrl: '' };
  if (typeof data.svg === 'string' && data.svg) return { kind: 'svg', dataUrl: data.svg };
  if (typeof data.png === 'string' && data.png) return { kind: 'png', dataUrl: data.png };
  return { kind: null, dataUrl: '' };
}

/** dataURL（base64）解码为 UTF-8 文本（用于把历史 SVG 源文本喂回 drawio 编辑器） */
export function dataUrlToText(dataUrl) {
  const base64 = String(dataUrl).split(',')[1] || '';
  const bytes = Uint8Array.from(atob(base64), (c) => c.charCodeAt(0));
  return new TextDecoder('utf-8').decode(bytes);
}

/** 顶部提示，失败时静默降级为 console */
export async function toast(message, type = 'info', duration = 3000) {
  try {
    // 官方参数：{ type, message, duration }，type 可选 loading/info/success/warning/error
    await DocMiniApp.View.Action.showMessage({ type, message, duration });
  } catch (e) {
    console.log('[drawio] toast:', message);
  }
}
