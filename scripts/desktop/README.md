# 单词游乐园桌面图标

蓝金飞翼机甲采用透明背景。正式页、家长页、原型与组件样板读取 `shared/visual-theme.ts` 的 `brandIcon`。当前原图为 [playroom-wings-v1.webp](../../public/assets/brand/playroom-wings-v1.webp)。桌面快捷方式和浏览器共用[同一个 ICO](../../public/assets/brand/playroom-wings-v1.ico)，文件包含 16、20、24、32、40、48、64、96、128 和 256 像素的透明图标。

## 更换图标

1. 在 `public/assets/brand/` 放入已核对的透明正方形 WebP，建议 512 像素。换图时使用新版本文件名，以便 Windows 和浏览器重新加载。同步更新主题中的图像路径、选图预览页图标、正式入口 `index.html` 与安装脚本中的同名 ICO 路径。
2. 从根目录运行 `powershell.exe -NoProfile -ExecutionPolicy Bypass -File scripts/desktop/build-icon.ps1`。脚本使用项目的 Playwright 和本机 Chrome 或 Edge 离线导出。可用 `UI_BROWSER` 指定浏览器。
3. 在深浅背景上核对图标，运行 `npm.cmd run assets:update`、`npm.cmd run prototype:build` 和 `npm.cmd run ui:build`，完成项目检查、测试与构建。
4. 运行 `powershell.exe -NoProfile -ExecutionPolicy Bypass -File scripts/install-desktop-shortcut.ps1`。这会刷新该快捷方式。移动项目后也需要重新安装。

本机入口仍由默认浏览器打开。图标更新不会改变默认浏览器自身的程序图标。
