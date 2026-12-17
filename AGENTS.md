# 四时项目交接

本项目为个人本地永久投资组合工具。先读 [交付状态](docs/03-交付状态.md) 和 [分步实现与接力](docs/02-分步实现与接力.md)，查 `git status --short --branch` 与最近提交。用户日常使用说明在 [README](README.md)。

- 私人 Excel、`data`、备份、截图和测试目录不属于源码或发布物。原工作簿只读，不运行宏。调试和写入测试用 `go run . -dev -no-open -port 17683 -data .local/dev`，避免修改正式账本。
- `web/core` 是桌面版和随身版共用的计算内核。修改计价或记账，先对照 [需求与验收](docs/01-需求与验收.md) 中的阈值和资金流样例。金额结算到分，卖出按数量，内部买卖不重复增减本金。
- Go 服务负责文件、行情和工作簿，`portable` 为浏览器替代层。数据源变化时保留缓存与日期语义，验证两条入口。模拟与实盘分离，应用不执行平台交易。
- 运行 `go test ./...`、`go vet ./...` 和 `npm.cmd test`。可选网络检查见接力手册。Windows 缺少 Go 时可运行 `.\scripts\prepare-go.ps1`，再把 `.tools/go/bin` 加到本次 PowerShell 的 PATH。
- 需要交付新版本时执行 `.\scripts\build.ps1`，已提交且工作树干净时可加 `-WithSource` 导出 HEAD。核对空白启动、备份恢复和分享包内容，更新交付状态。

## macOS 长期交付标准

- 从 1.1.2 起，每次完整发版都要交付与其他平台同版本的 `四时.app`，版本跟随 `package.json`。以后新增桌面功能时同时验证 Mac 独立窗口中的使用流程。
- 保持四叶图标、访达拖入「应用程序」安装、Dock 启动、独立窗口、原生文件面板和 ⌘Q 退出。支持 Apple 芯片与 Intel，普通使用无需终端或外部浏览器。不得用裸可执行文件、启动脚本或网页快捷方式代替 App。
- 保持应用标识 `io.github.mobulan.sishi` 和账本目录 `~/Library/Application Support/四时/data/` 稳定。替换 App 后要能读回原账本。涉及变更时先设计并验证迁移。
- 发版前按[macOS 应用包复核](docs/02-分步实现与接力.md#macos-应用包复核)逐项检查。交付状态分开记录自动检查、Mac 实机验证和签名公证状态。没有实机时明确列出未测项。
