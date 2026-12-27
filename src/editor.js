import './style.css';
import {
  DocMiniApp,
  loadRecord,
  saveRecord,
  getXml,
  compressXml,
  buildAppUrl,
  pickImage,
  dataUrlToText,
  toast,
} from './api';

/**
 * 全屏附属视图：内嵌 drawio 编辑器（embed mode，proto=json postMessage 协议）
 *
 * 协议要点（https://www.drawio.com/doc/faq/embed-mode）：
 * - iframe 加载完成后收到 {event:'init'}，回发 {action:'load', xml}
 * - 用户在编辑器内点击「保存」，收到 {event:'save', xml} —— xml 即当前图源文本，直接存入 Record
 * - 用户点击「退出」，收到 {event:'exit'}
 *
 * v3 起 Record 只保存 drawio XML 纯文本（最省空间），文档内预览由官方 viewer 实时渲染。
 */

// 如需私有化部署 drawio（内网/数据合规），把下面两个常量替换为自部署地址即可
const EMBED_ORIGIN = 'https://embed.diagrams.net';
const EMBED_URL =
  EMBED_ORIGIN +
  '/?embed=1&proto=json&spin=1&libraries=1&saveAndExit=0&noSaveBtn=0&noExitBtn=0&lang=zh';

// Record 上限约 500KB，预留余量（压缩后通常仅为原文的 1/5~1/20）
const MAX_STORE_BYTES = 460 * 1024;

let current = { xml: '', legacy: { kind: null, dataUrl: '' } };
let editorReady = false;
// 区分 export 事件的目的：保存（默认）或插入静态快照
let exportPurpose = null;

const rootEl = document.getElementById('root');
rootEl.className = 'editor-root';

const tip = document.createElement('div');
tip.className = 'editor-tip';

const tipText = document.createElement('span');
tipText.textContent = '💾 在编辑器中点击「保存」写回文档；点击右上角「退出」返回文档';

const tipActions = document.createElement('span');
tipActions.className = 'editor-actions';

const exportBtn = document.createElement('button');
exportBtn.className = 'editor-btn';
exportBtn.textContent = '⬇ 导出 .drawio';
exportBtn.title = '把当前图以 drawio 源文件形式下载到本地备份';
exportBtn.addEventListener('click', exportDrawio);

const importBtn = document.createElement('button');
importBtn.className = 'editor-btn';
importBtn.textContent = '⬆ 导入 .drawio';
importBtn.title = '从本地 .drawio/.xml/.svg/.png 文件载入编辑器（需再点保存写回文档）';
importBtn.addEventListener('click', () => fileInput.click());

const appBtn = document.createElement('button');
appBtn.className = 'editor-btn';
appBtn.textContent = '🔗 完整版编辑';
appBtn.title = '在 app.diagrams.net 完整版中打开当前图（编辑后可通过「导出/导入」同步回本文档）';
appBtn.addEventListener('click', openInFullApp);

const snapshotBtn = document.createElement('button');
snapshotBtn.className = 'editor-btn';
snapshotBtn.textContent = '📌 快照到文档';
snapshotBtn.title = '把当前图导出为静态图片插入到文档正文中（用于 Markdown 导出等场景）';
snapshotBtn.addEventListener('click', snapshotToDoc);

const fileInput = document.createElement('input');
fileInput.type = 'file';
fileInput.accept = '.drawio,.xml,.svg,.png';
fileInput.style.display = 'none';
fileInput.addEventListener('change', importDrawio);

tipActions.appendChild(exportBtn);
tipActions.appendChild(importBtn);
tipActions.appendChild(appBtn);
tipActions.appendChild(snapshotBtn);
tip.appendChild(tipText);
tip.appendChild(tipActions);

const frameWrap = document.createElement('div');
frameWrap.className = 'editor-frame-wrap';

const loading = document.createElement('div');
loading.className = 'editor-loading';
loading.textContent = '正在加载 drawio 编辑器…';

const frame = document.createElement('iframe');
frame.className = 'drawio-frame';
frame.setAttribute('allow', 'clipboard-read; clipboard-write');
frame.src = EMBED_URL;

frameWrap.appendChild(frame);
frameWrap.appendChild(loading);
rootEl.appendChild(tip);
rootEl.appendChild(frameWrap);

function send(msg) {
  if (frame.contentWindow) {
    frame.contentWindow.postMessage(JSON.stringify(msg), '*');
  }
}

function loadIntoEditor() {
  if (current.xml) {
    send({ action: 'load', xml: current.xml });
    return;
  }
  const { kind, dataUrl } = current.legacy;
  if (kind === 'svg') {
    // 兼容 v2 历史数据：SVG 源文本内嵌完整 drawio XML
    try {
      send({ action: 'load', xml: dataUrlToText(dataUrl) });
      return;
    } catch (e) {
      console.warn('[drawio] decode legacy svg failed, fallback to blank', e);
    }
  }
  if (kind === 'png') {
    // 兼容 v1 历史数据：PNG 内嵌 XML
    send({ action: 'load', xmlpng: dataUrl });
    return;
  }
  send({ action: 'load', xml: '' });
}

async function persist(xml) {
  try {
    if (typeof xml !== 'string' || !xml.trim()) {
      console.warn('[drawio] save event without xml');
      await toast('保存失败：编辑器未返回图形数据', 'warning');
      return;
    }
    // 存储前 deflate 压缩（drawio XML 压缩率通常 5~20 倍）
    let zLen = 0;
    try {
      zLen = compressXml(xml).length;
    } catch (e) {
      console.warn('[drawio] compress measure failed', e);
    }
    if (zLen > MAX_STORE_BYTES) {
      await toast(
        `图形过大：压缩后约 ${Math.round(zLen / 1024)}KB（原文约 ${Math.round(
          xml.length / 1024
        )}KB），超过文档存储上限，请精简后重试`,
        'warning',
        6000
      );
      return;
    }
    // setRecord 加超时保护，接口挂起时给出可见提示
    await Promise.race([
      saveRecord(xml),
      new Promise((_, reject) =>
        setTimeout(() => reject(new Error('Record.setRecord 调用超时（8s 无响应）')), 8000)
      ),
    ]);
    current.xml = xml;
    console.log('[drawio] saved, xml length:', xml.length);
    await toast('已保存到文档 ✅', 'success');
  } catch (e) {
    console.error('[drawio] saveRecord failed', e);
    const reason =
      (e && (e.message || e.msg)) ||
      (e && e.code !== undefined ? `code ${e.code}` : '') ||
      '未知错误';
    await toast(
      `保存失败：${reason}。请确认：1）你对本文档有编辑权限；2）应用已开通「创建及编辑新版文档」用户身份权限并发布生效`,
      'error',
      6000
    );
  }
}

async function exitEditor() {
  try {
    await DocMiniApp.Service.Fullscreen.exitFullscreen();
  } catch (e) {
    console.warn('[drawio] exitFullscreen failed', e);
  }
}

/** 让 drawio 导出 PNG，随后插入文档正文作为静态快照 */
function snapshotToDoc() {
  if (!editorReady) {
    toast('编辑器尚未加载完成，请稍后再试', 'warning');
    return;
  }
  exportPurpose = 'snapshot';
  send({ action: 'export', format: 'xmlpng', border: 8, spin: '正在生成快照…' });
}

/** 把导出的 PNG 以静态图片形式插入文档正文（Markdown 导出可保留） */
async function insertSnapshot(dataUrl) {
  if (typeof dataUrl !== 'string' || !dataUrl.startsWith('data:image/')) {
    await toast('快照导出失败，未获取到图片数据', 'error');
    return;
  }
  try {
    const blockRef = await DocMiniApp.getActiveBlockRef();
    await DocMiniApp.Document.insertBlocksByHTML(
      blockRef,
      `<p><img src="${dataUrl}" alt="drawio 图（静态快照）"/></p>`
    );
    await toast('已在文档中插入静态图快照 📌', 'success');
  } catch (e) {
    console.error('[drawio] insertSnapshot failed', e);
    const reason =
      (e && (e.message || e.msg)) ||
      (e && e.code !== undefined ? `code ${e.code}` : '') ||
      '未知错误';
    await toast(
      `插入快照失败：${reason}。可改用「完整版编辑」导出 PNG 后手动粘贴到文档`,
      'error',
      6000
    );
  }
}

/** 在 app.diagrams.net 完整版中打开当前图（通过 #R 压缩链接携带数据） */
async function openInFullApp() {
  const xml = current.xml;
  if (!xml) {
    await toast('当前还没有已保存的图形内容，请先在编辑器中保存一次', 'warning', 4000);
    return;
  }
  let url;
  try {
    url = buildAppUrl(xml);
  } catch (e) {
    console.error('[drawio] build app url failed', e);
    await toast('生成完整版链接失败', 'error');
    return;
  }
  if (url.length > 2000000) {
    await toast('图形过大无法生成链接，请用「导出 .drawio」后在完整版中打开', 'warning', 5000);
    return;
  }
  try {
    // 优先走宿主 API 打开链接（参数为 url 字符串；iframe 内 window.open 可能被拦截）
    await DocMiniApp.Service.Hyperlink.open(url);
  } catch (e) {
    console.warn('[drawio] Hyperlink.open failed, fallback to window.open', e);
    window.open(url, '_blank', 'noopener');
  }
  await toast('已在完整版中打开。编辑完成后：完整版「另存为」下载，回到本页点「导入 .drawio」并保存即可同步回文档', 'info', 8000);
}

/** 导出当前图为 .drawio 源文件（备份/迁移用） */
async function exportDrawio() {
  const xml = current.xml;
  if (!xml) {
    await toast('当前还没有已保存的图形内容，请先在编辑器中保存一次', 'warning', 4000);
    return;
  }
  const blob = new Blob([xml], { type: 'application/vnd.jgraph.mxfile' });
  const url = URL.createObjectURL(blob);
  const a = document.createElement('a');
  const ts = new Date().toISOString().replace(/[:T]/g, '-').slice(0, 16);
  a.href = url;
  a.download = `drawio-${ts}.drawio`;
  document.body.appendChild(a);
  a.click();
  a.remove();
  setTimeout(() => URL.revokeObjectURL(url), 5000);
  await toast('已导出 .drawio 文件 ⬇', 'success');
}

/** 从本地文件载入编辑器（.drawio/.xml/.svg 按文本，.png 按 dataURL 读取内嵌 XML） */
function importDrawio() {
  const file = fileInput.files && fileInput.files[0];
  fileInput.value = '';
  if (!file) return;
  const isPng = /\.png$/i.test(file.name);
  const reader = new FileReader();
  reader.onload = async () => {
    if (!editorReady) {
      await toast('编辑器尚未加载完成，请稍后再试', 'warning');
      return;
    }
    if (isPng) {
      send({ action: 'load', xmlpng: reader.result });
    } else {
      send({ action: 'load', xml: String(reader.result || '') });
    }
    await toast('已导入到编辑器 ✅ 确认无误后请点击「保存」写回文档', 'info', 5000);
  };
  reader.onerror = async () => {
    await toast('读取文件失败', 'error');
  };
  if (isPng) {
    reader.readAsDataURL(file);
  } else {
    reader.readAsText(file);
  }
}

window.addEventListener('message', async (evt) => {
  if (evt.origin !== EMBED_ORIGIN) return;
  let msg;
  try {
    msg = JSON.parse(evt.data);
  } catch (e) {
    return;
  }
  console.log('[drawio] editor event:', msg && msg.event);

  switch (msg.event) {
    case 'init':
      editorReady = true;
      loading.remove();
      loadIntoEditor();
      break;

    case 'save':
      // save 事件直接携带当前图的 XML 文本
      await persist(msg.xml);
      break;

    case 'export':
      if (exportPurpose === 'snapshot') {
        exportPurpose = null;
        await insertSnapshot(msg.data);
      }
      break;

    case 'exit':
      await exitEditor();
      break;

    default:
      break;
  }
});

(async function bootstrap() {
  const data = await loadRecord();
  const xml = getXml(data);
  current = { xml, legacy: xml ? { kind: null, dataUrl: '' } : pickImage(data) };

  // 编辑器加载超时兜底提示（常见于内网无法访问 embed.diagrams.net）
  setTimeout(() => {
    if (!editorReady && loading.isConnected) {
      loading.textContent =
        'drawio 编辑器加载较慢或无法访问 embed.diagrams.net，请检查网络 / 域名白名单配置';
    }
  }, 15000);
})();
