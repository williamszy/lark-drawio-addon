const path = require('path');
const fs = require('fs');
const webpack = require('webpack');
const HtmlWebpackPlugin = require('html-webpack-plugin');

const isDevelopment = process.env.NODE_ENV === 'development';
const isProduction = process.env.NODE_ENV === 'production';
// CI 等无 opdev 登录态的场景可设置 SKIP_LARK_PLUGIN=1 跳过官方插件（仅用于编译验证，
// 正式调试/上传仍需 opdev login 后的完整流程）
const skipLarkPlugin = process.env.SKIP_LARK_PLUGIN === '1';

// 官方工具在 require 时即会初始化本地账号存储并校验登录态，因此按需加载
const { docsAddonDevMiddleware, docsAddonWebpackPlugin } = skipLarkPlugin
  ? { docsAddonDevMiddleware: null, docsAddonWebpackPlugin: null }
  : require('@lark-opdev/block-docs-addon-webpack-utils');

// 小组件运行在受限 iframe 中，禁用第三方 cookie 时访问 localStorage 会抛错，需要 polyfill
const injectScripts = `<script>${fs.readFileSync(
  path.resolve(__dirname, './inject-scripts/storage-polyfill.js'),
  'utf-8'
)}</script>`;

const config = {
  entry: {
    index: './src/index.js',
    editor: './src/editor.js',
  },
  mode: isDevelopment ? 'development' : 'production',
  stats: 'errors-only',
  output: {
    path: path.resolve(__dirname, 'dist'),
    clean: true,
    // 本地调试时 devMiddleware 约定静态资源挂载在 /block/ 下
    publicPath: isDevelopment ? '/block/' : './',
  },
  module: {
    rules: [
      {
        test: /\.css$/,
        use: ['style-loader', 'css-loader'],
      },
    ],
  },
  plugins: [
    ...(skipLarkPlugin ? [] : [new docsAddonWebpackPlugin({})]),
    new HtmlWebpackPlugin({
      filename: 'index.html',
      template: './src/index.html',
      publicPath: isDevelopment ? '/block/' : './',
      chunks: ['index'],
      injectScripts,
    }),
    new HtmlWebpackPlugin({
      filename: 'editor.html',
      template: './src/editor.html',
      publicPath: isDevelopment ? '/block/' : './',
      chunks: ['editor'],
      injectScripts,
    }),
  ],
  resolve: {
    extensions: ['.js'],
  },
  devServer: isProduction
    ? undefined
    : {
        hot: true,
        client: { logging: 'error' },
        setupMiddlewares: (middlewares, devServer) => {
          if (!devServer || !devServer.app) {
            throw new Error('webpack-dev-server is not defined');
          }
          // 官方工具提供的本地调试中间件（生成模拟文档调试页）
          if (docsAddonDevMiddleware) {
            docsAddonDevMiddleware(devServer).then((middleware) => {
              devServer.app.use(middleware);
            });
          }
          return middlewares;
        },
      },
  cache: {
    type: 'filesystem',
    buildDependencies: { config: [__filename] },
  },
};

module.exports = config;
