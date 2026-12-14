# 四时项目交接

本项目为个人本地永久投资组合工具。先读 [交付状态](docs/03-交付状态.md) 和 [分步实现与接力](docs/02-分步实现与接力.md)，查 `git status --short --branch` 与最近提交。用户日常使用说明在 [README](README.md)。

- 私人 Excel、`data`、备份、截图和测试目录不属于源码或发布物。原工作簿只读，不运行宏。调试和写入测试用 `go run . -dev -no-open -port 17683 -data .local/dev`，避免修改正式账本。
- `web/core` 是桌面版和随身版共用的计算内核。修改计价或记账，先对照 [需求与验收](docs/01-需求与验收.md) 中的阈值和资金流样例。金额结算到分，卖出按数量，内部买卖不重复增减本金。
- Go 服务负责文件、行情和工作簿，`portable` 为浏览器替代层。数据源变化时保留缓存与日期语义，验证两条入口。模拟与实盘分离，应用不执行平台交易。
- 运行 `go test ./...`、`go vet ./...` 和 `npm.cmd test`。可选网络检查见接力手册。Windows 缺少 Go 时可运行 `.\scripts\prepare-go.ps1`，再把 `.tools/go/bin` 加到本次 PowerShell 的 PATH。
- 需要交付新版本时执行 `.\scripts\build.ps1`，已提交且工作树干净时可加 `-WithSource` 导出 HEAD。核对空白启动、备份恢复和分享包内容，更新交付状态。
