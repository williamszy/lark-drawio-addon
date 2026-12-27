# feishu-drawio-addon

飞书云文档小组件（Docs Add-on）原型：在云文档正文中嵌入 **drawio** 绘图能力。

- **正文块（addPanel）**：用 drawio 官方 viewer 将存储的 XML 实时渲染为矢量预览，点击进入编辑
- **全屏附属视图（fullscreen）**：内嵌完整 drawio 编辑器（[embed mode](https://www.drawio.com/doc/faq/embed-mode)，`proto=json` postMessage 协议）
- **数据存储**：使用官方「文档数据（Record）」能力，**只保存 drawio 源 XML 纯文本**（通常几 KB~几十 KB，远离 500KB 上限），天然支持协同编辑、撤销/重做与历史版本；文档内预览由官方 viewer 在前端实时渲染，无需存储任何位图

## 工作原理

```
文档正文块(index.html)                全屏视图(editor.html)                drawio
┌──────────────────────┐  点击编辑   ┌──────────────────────┐  postMessage  ┌───────────────┐
│ viewer 实时渲染 XML   │ ─────────▶ │ iframe 加载 embed     │ ───────────▶ │ embed.diagrams│
│ (viewer.diagrams.net)│            │ diagrams.net          │ ◀─────────── │ .net 编辑器    │
│ 监听 onRecordChange   │            │ save 事件携带 XML     │  proto=json  └───────────────┘
└──────────────────────┘            │ 直接写入 Record       │
         ▲                          └──────────────────────┘
         └──────── 保存后实时刷新 ──────────┘
```

- Record 中只存 `xml` 字段（drawio 源文本），是体积最小的存法
- 历史版本数据（v1 png / v2 svg）可正常打开编辑，再次保存后自动升级为 v3
- Record 上限约 **500KB**，代码中做了 460KB 保护；纯文本存储正常绘图基本不会触发

## 目录结构

```
├── app.json                        # 小组件配置（正文块 + 全屏视图）
├── package.json
├── webpack.config.js               # 基于官方 block-docs-addon-webpack-utils
├── .npmrc / pnpm-workspace.yaml    # pnpm 用户：平铺安装 + 允许 @lark-opdev/cli 的 postinstall
├── inject-scripts/
│   └── storage-polyfill.js         # iframe 禁用第三方 cookie 时的 storage 兜底
└── src/
    ├── api.js                      # DocMiniApp 客户端 + Record 读写封装
    ├── index.html / index.js       # 正文块：预览渲染 + 入口
    ├── editor.html / editor.js     # 全屏视图：drawio embed 协议集成
    └── style.css
```

## 一、准备工作（开发者后台，约 10 分钟）

> ⚠️ 不支持在 **Lark 测试企业**中创建和调试小组件，请在正式企业中操作。

1. **安装开发者工具**（需要 Node.js）：
   ```bash
   npm install @lark-opdev/cli@latest -g
   opdev login        # 按提示选择飞书/Lark 环境并登录
   ```

2. **创建应用并开通小组件能力**（两种方式任选）：
   - 方式 A（推荐）：执行 `opdev create demo`，组件类型选择 `docs-addon`，CLI 会自动创建应用并返回 `appID` 和 `blockTypeID`，把这两个值填回本项目的 `app.json` 即可；
   - 方式 B：在 [开发者后台](https://open.feishu.cn)手动创建企业自建应用 → 添加「云文档小组件」能力 → 记录 `appID` / `blockTypeID` 填入 `app.json`。

3. **配置权限（必选，否则 API 调用失败）**：
   开发者后台 → 权限管理 → 云文档目录，开通：
   - 「查看新版文档」
   - 「创建及编辑新版文档」

4. **配置域名白名单（必选，否则编辑器/预览被 CSP 拦截）**：
   开发者后台 → 安全设置 → 服务器域名白名单，添加：
   ```
   https://embed.diagrams.net     # drawio 编辑器（全屏视图）
   https://viewer.diagrams.net    # drawio viewer 库（正文块预览渲染）
   ```

5. 修改 `app.json` 中的 `appID` 和 `blockTypeID` 为第 2 步的值。

## 二、本地调试

```bash
npm install        # 或 pnpm install（已内置 pnpm-workspace.yaml 兼容配置）
opdev login        # 必须先登录，官方 webpack 插件会校验登录态
npm start
```

启动后打开终端输出的调试页面（官方 dev middleware 生成的模拟文档页），通过菜单插入名为 `blockTypeID` 的本地小组件即可联调。

> 💡 在 CI 等无法登录 `opdev` 的环境，可只做编译验证：
> `SKIP_LARK_PLUGIN=1 npm run build`（会跳过官方插件，仅供检查代码能否正常打包）。

## 三、上传与发布

```bash
npm run upload     # 构建并上传 dist 到开发者后台（需先 opdev login）
```

然后进入开发者后台：

1. 选择刚上传的程序包，填写小组件基础信息（名称、图标、简介）并保存；
2. 「应用发布」中创建版本并申请线上发布；
3. 企业管理员审核通过后，全企业即可在文档中通过 **+ / / 命令 / 小组件中心** 找到「drawio 图」。

> 仅企业内使用时，按企业自建应用发布即可，无需上架应用市场。

## 四、使用方式

1. 在文档任意空白行点击 **+** 或输入 `/`，搜索小组件名称插入；
2. 点击「点击新建 drawio 图」进入全屏编辑器；
3. 绘制完成后点击编辑器内的 **保存** 按钮 → 自动写回文档并刷新预览；
4. 点击 **退出** 返回文档；之后点击预览图可随时再次编辑（PNG 内嵌 XML，图形元素无损恢复）。

## 五、已知限制（原型范围）

| 限制 | 说明 |
|---|---|
| 全屏视图仅 PC | `Service.Fullscreen` 官方仅支持 PC 端；移动端展示预览但无法编辑 |
| 500KB 存储上限 | Record 单块上限约 500KB；超大图需精简，或扩展为「XML 存 Record + PNG 传素材服务」 |
| 需访问 embed.diagrams.net | 内网/合规场景可自部署 drawio，替换 `src/editor.js` 顶部的 `EMBED_ORIGIN` / `EMBED_URL` 并同步调整域名白名单 |
| 编辑器主题 | 未跟随文档暗黑模式（可通过 `Env.DarkMode.getIsDarkMode` + drawio `ui=dark` 参数扩展） |

## 六、后续可扩展方向

- **离线/私有化**：自部署 `jgraph/drawio` 镜像，替换 embed 地址，数据不出内网
- **暗色主题**：读取 `Env.DarkMode`，拼接 `dark=1` / `ui=dark` 参数
- **多页签图**：Record 结构升级为 `{ pages: [...] }`，drawio 原生支持多页
- **AI 生成**：结合文本绘图思路，由 Mermaid/XML 自动生成初始图形再进入编辑器微调
- **预览高清化**：`export` 时加 `scale: 2`（注意 500KB 上限）

## 参考文档

- [云文档小组件概述 - 飞书开放平台](https://open.feishu.cn/document/client-docs/docs-add-on/docs-add-on-introduction)
- [小组件快速上手](https://open.feishu.cn/document/client-docs/docs-add-on/quick-development-guide)
- [app.json 配置说明](https://open.feishu.cn/document/client-docs/docs-add-on/appjson-configuration-instructions)
- [数据存储（Record / Interaction）](https://open.feishu.cn/document/client-docs/docs-add-on/cloud-doc-block-data-storage)
- [安全配置（CSP 白名单 + API 权限）](https://open.feishu.cn/document/client-docs/docs-add-on/cloud-doc-block-security-configuration)
- [drawio embed mode 官方文档](https://www.drawio.com/doc/faq/embed-mode)
- [官方示例工程 docsaddon/page-viewers](https://github.com/docsaddon/page-viewers)
