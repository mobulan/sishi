# WebDAV 直连与可选个人中转

桌面程序直接访问用户指定的 HTTPS 目录。网页版优先直连，服务已支持跨域时不用部署任何东西。请先用临时目录和虚构账本试用。服务应支持 HTTP Basic 认证及创建、删除子目录。中转只解决浏览器跨域限制，不能增加服务端权限。

## 配置直连

在 WebDAV 服务上允许具体的网页来源，如 `https://mobulan.github.io`。来源不含项目路径。将以下设置应用到目标目录及子路径，包括 401、404、405、409、412 和 304 响应。

- 允许未认证的 OPTIONS 预检通过，实际请求仍须认证。
- 允许 GET、PUT、MKCOL、DELETE 方法，以及 Authorization、Content-Type、If-None-Match 请求头。若重复创建同一目录总返回 201，还需允许 MOVE 方法及 Destination、Overwrite 请求头。可通过 Access-Control-Expose-Headers 暴露 ETag 以节省流量。参阅 [MDN 跨域说明](https://developer.mozilla.org/zh-CN/docs/Web/HTTP/Guides/CORS)。
- 使用有受信任证书的最终 HTTPS 目录地址。避免重定向、登录页面和会缓存私人文件的公共 CDN。

## 不能设置跨域时

可在自己的 [Cloudflare Workers](https://developers.cloudflare.com/workers/platform/limits/) 账户内使用免费额度。可用性、区域网络和额度由服务商决定。中转会处理 WebDAV 用户名、密码、目录和密文。只用自己控制的中转，建议创建仅有目标目录读写权的专用凭据。口令和明文账本不会发送给中转。

1. 随身版展开「设置个人中转」，下载脚本。在 Workers 控制台新建 Worker，将脚本完整粘贴到代码编辑器并部署。源码构建后也可直接使用 `dist/sishi-webdav-worker.mjs`。若用 Wrangler，在仓库根目录运行 `npx wrangler deploy --config relay/wrangler.toml`。
2. 在 Worker 设置中添加变量 `DAV_URL`，填与应用相同的 HTTPS 目录地址，例如 `https://example.org/dav/me/`。使用其他站点发布四时时，另设 `APP_ORIGIN` 为完整网页来源（协议、域名及非默认端口，不带目录和末尾斜杠）。保存并重新部署。不在源码、变量或日志中填写账户密码，不开启请求头记录。
3. 在随身版「个人中转地址」中填自己的 HTTPS Worker 域名。四时将请求其 `/sishi` 路由。每台设备分别填写 WebDAV 凭据与相同的加密口令。
4. Worker 只转发到配置的目录，要求每次请求提供 WebDAV 凭据。来源检查不能替代身份验证。个人中转不要作为公共服务开放给其他人。停用后可删除 Worker 并撤销专用凭据。

## 排查与恢复

- 四时在指定目录内使用 `SiShi/ledger-v1.bin`。请勿在该目录内放其他资料。明文完整备份上限 80 MiB，压缩加密后上限 16 MiB。云端按整份快照传输，注意服务的流量和频率限制。
- 首次读取缺少父目录而返回 409 时，四时创建 `SiShi/` 并重读。仍然返回 409 时检查上级目录和建目录权限。只有确认账本文件不存在，才会初始化空目录。
- 写入前通过 MKCOL 独占创建临时目录 `SiShi/writing-v1/`。若服务对重复建目录也返回 201，四时改用禁止覆盖的文件 MOVE 创建 `SiShi/writing-v1.lock`。拿到锁后再次核对密文摘要，发现版本变化时停止写入。写入后读回核对，再释放锁。各设备和个人中转应一并更新。
- 若中断后持续提示锁定，先让所有设备停止同步，确认没有写入后，只移除上述空锁目录或锁文件。不要删除账本文件。
- 解密失败请检查口令与目录。云端文件消失时已连接设备会停止写入。先导出本机完整备份，核对服务端历史版本和权限后再决定是否断开重连。
- 服务能看到访问时间、文件大小和目录名。云端加密无法防止文件被删除、设备失窃或同源脚本读取本地数据。请保留独立备份。
