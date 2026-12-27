import './style.css';
import { DocMiniApp, loadRecord, getXml, pickImage, toast } from './api';

/**
 * 正文小组件（正文块）：
 * - v3 数据（drawio XML 文本）：用 drawio 官方 viewer 在前端实时渲染矢量预览
 * - 历史数据（v1 png / v2 svg）：直接以 <img> 展示，再次保存后自动升级为 v3
 * - 未保存过图：展示空状态，点击进入编辑器
 * - 通过 Record.onRecordChange 监听协同编辑方的更新
 */

// drawio 官方 viewer（需要在开发者后台把 https://viewer.diagrams.net 加入域名白名单）
const VIEWER_JS_URL = 'https://viewer.diagrams.net/js/viewer-static.min.js';

const root = document.getElementById('root');
let currentXml = ''; // v3：drawio XML 文本
let legacyImage = ''; // v1/v2：img dataURL

/** 按需加载 viewer 库（只加载一次） */
let viewerPromise = null;
function loadViewer() {
  if (window.GraphViewer) return Promise.resolve();
  if (!viewerPromise) {
    viewerPromise = new Promise((resolve, reject) => {
      const s = document.createElement('script');
      s.src = VIEWER_JS_URL;
      s.onload = () => resolve();
      s.onerror = () => reject(new Error('viewer load failed'));
      document.head.appendChild(s);
    });
  }
  return viewerPromise;
}

/** 按内容实际尺寸同步宿主容器高度，消除内部滚动条 */
function syncHeight() {
  requestAnimationFrame(() => {
    const h = Math.ceil(
      Math.max(
        document.documentElement.scrollHeight,
        document.body ? document.body.scrollHeight : 0
      )
    );
    if (h > 0) {
      DocMiniApp.Bridge.updateHeight(h).catch(() =>
        DocMiniApp.Bridge.updateHeight().catch(() => {})
      );
    } else {
      DocMiniApp.Bridge.updateHeight().catch(() => {});
    }
  });
}

function renderEmpty(block) {
  const empty = document.createElement('div');
  empty.className = 'drawio-empty';
  empty.innerHTML = `
    <div class="drawio-logo">📊</div>
    <div class="drawio-tip">点击新建 drawio 图（流程图 / UML / 架构图…）</div>
  `;
  empty.addEventListener('click', openEditor);
  block.appendChild(empty);
}

function renderBar(block) {
  const bar = document.createElement('div');
  bar.className = 'drawio-bar';
  bar.innerHTML = `<span>drawio 图</span><span class="drawio-edit">✏️ 点击编辑</span>`;
  bar.addEventListener('click', openEditor);
  block.appendChild(bar);
}

function render() {
  root.innerHTML = '';
  const block = document.createElement('div');
  block.className = 'drawio-block';

  if (currentXml) {
    // v3：drawio viewer 实时渲染 XML 预览
    const holder = document.createElement('div');
    holder.className = 'mxgraph drawio-viewer';
    holder.setAttribute(
      'data-mxgraph',
      JSON.stringify({
        xml: currentXml,
        resize: true,
        center: true,
        edit: null,
      })
    );
    // 点击图片：交给 drawio viewer 的 lightbox 查看大图（不再直接进入编辑）
    // 编辑入口统一走底部「✏️ 点击编辑」
    block.appendChild(holder);
    renderBar(block);

    loadViewer()
      .then(() => {
        window.GraphViewer.processElements();
      })
      .catch((e) => {
        console.warn('[drawio] viewer load failed', e);
        holder.textContent = '预览渲染失败（viewer 库加载失败），点击仍可编辑';
      });
  } else if (legacyImage) {
    // 兼容历史数据：直接显示已存的 SVG/PNG（查看即为原图；编辑走底部按钮）
    const wrap = document.createElement('div');
    wrap.className = 'drawio-preview-wrap';

    const img = document.createElement('img');
    img.className = 'drawio-preview';
    img.alt = 'drawio 图';
    img.onload = () => syncHeight();
    img.onerror = () => syncHeight();
    img.src = legacyImage;
    wrap.appendChild(img);

    block.appendChild(wrap);
    renderBar(block);

    if (img.complete) syncHeight();
  } else {
    renderEmpty(block);
  }

  root.appendChild(block);
  syncHeight();
}

async function refresh() {
  const data = await loadRecord();
  currentXml = getXml(data);
  legacyImage = currentXml ? '' : pickImage(data).dataUrl;
  render();
}

async function openEditor() {
  try {
    await DocMiniApp.Service.Fullscreen.enterFullscreen();
  } catch (e) {
    console.warn('[drawio] enterFullscreen failed', e);
    await toast('暂时无法打开编辑器（可能无编辑权限或文档处于阅读模式）', 'warning', 5000);
  }
}

// 监听协同方的保存结果，实时刷新预览
const handleRecordChange = (recordData) => {
  const xml = getXml(recordData);
  const img = xml ? '' : pickImage(recordData).dataUrl;
  if (xml !== currentXml || img !== legacyImage) {
    currentXml = xml;
    legacyImage = img;
    render();
  }
};

// 内容尺寸变化（viewer 渲染完成、图片加载、窗口缩放等）时自动同步宿主高度
if (typeof ResizeObserver !== 'undefined') {
  new ResizeObserver(() => syncHeight()).observe(root);
}

(async function bootstrap() {
  // 先渲染空状态，保证任何异常下界面可用
  render();
  // 立即通知宿主加载完成（配合 app.json 中 addPanel.useHostLoading），
  // 避免 Record 接口挂起导致宿主一直显示 loading
  try {
    await DocMiniApp.LifeCycle.notifyAppReady();
  } catch (e) {
    /* 忽略 */
  }
  // 数据加载加超时保护：接口异常/挂起时最多等 5 秒
  await Promise.race([
    refresh(),
    new Promise((resolve) => setTimeout(resolve, 5000)),
  ]);
  // 监听协同方的保存结果，实时刷新预览
  try {
    await DocMiniApp.Record.onRecordChange(handleRecordChange);
  } catch (e) {
    console.warn('[drawio] onRecordChange failed', e);
  }
})();
