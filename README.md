# soundwave — 爱发电版专业采样站

一个 Splice 风格的蓝白黑专业采样目录：采样库、采样包、订阅，打开网站直接进入采样库。免费采样在站内下载，会员采样跳到爱发电解锁。

## 页面

- **采样库**：打开网站直接进入；搜索、风格筛选、免费/会员筛选、类型与速度筛选
- **采样包**：整包试听、包含采样、价格
- **订阅**：单档会员方案展示，按钮跳转爱发电完成订阅
- **免费采样**：站内直接下载
- **会员采样**：站内只能试听，下载跳到爱发电

## 一键导入采样

管理员登录后打开 `/upload`，可以在「一键导入」区域：

- 选择 ZIP
- 选择整个文件夹
- 把 ZIP 直接拖进框里

系统会自动识别音频和封面，写入：

- `data/imports/audio/`
- `data/imports/covers/`
- `data/imported-samples.json`

采样库通过 `/api/samples` 读取，导入后刷新 `/sounds` 即可看到，所有访客都能访问。

注意：这个功能需要 **Node 服务端 + 可写磁盘**。如果部署到纯静态托管，写入会失败；这种情况需要改接 CloudBase 对象存储和数据库。

## 爱发电接入

项目通过环境变量配置爱发电链接。复制 `.env.example` 为 `.env.local`：

```bash
NEXT_PUBLIC_AFDIAN_URL=https://afdian.com/a/你的主页
NEXT_PUBLIC_AFDIAN_MEMBER_URL=https://afdian.com/a/你的主页
NEXT_PUBLIC_AFDIAN_PACK_URL=https://afdian.com/a/你的主页
```

- `NEXT_PUBLIC_AFDIAN_URL`：创作者主页
- `NEXT_PUBLIC_AFDIAN_MEMBER_URL`：订阅页
- `NEXT_PUBLIC_AFDIAN_PACK_URL`：单包商品页

配置后需要重新构建并重启。

未配置时，订阅按钮会显示「订阅页配置中」，不会跳到爱发电首页。

注意：`https://afdian.com/` 是爱发电平台首页，不是你的创作者主页。需要先注册并点击「成为创作者」，完成主页和订阅方案后，复制形如 `https://afdian.com/a/你的名字` 的地址。

## 已简化的部分

为了走爱发电路线，站内不再提供：

- 站内注册/登录
- 站内直接收款/支付
- 站内订单
- 站内管理员上传
- 站内会员权限判断

`/login`、`/account`、`/upload` 会跳回采样库，`/checkout` 会跳到订阅页。

订阅仍然存在，只是在爱发电完成付款与会员管理；本站不直接收款。

收藏仍然保存在当前浏览器，不需要登录。

## 界面

- 白色应用外壳、左侧导航、顶部搜索
- 蓝白黑配色，电光蓝强调
- 五列采样网格
- 免费 / 会员标识
- 底部播放器
- 手机端适配

## 技术栈

- Next.js 15 App Router、React 19、TypeScript
- Tailwind CSS v4
- Zustand（播放器、收藏）
- lucide-react 图标
- localStorage 保存收藏

## 本地运行

```bash
npm install
npm run dev
```

生产构建：

```bash
npm run build
npm run start
```

## 目录

```text
soundwave/
  app/                  页面与全局样式
  components/           Splice 外壳、采样库、采样卡、播放器、会员页
  lib/                  采样数据、爱发电链接配置
  stores/               播放器与收藏状态
  public/assets/        封面与抽象图
  public/audio/         试听音频
```

## 上线边界

- 本站不收款，收款与下载都在爱发电完成
- 会员音频目前仍以试听文件形式放在 `public/audio`，懂技术的人可以直接访问；正式售卖的高质量 ZIP 应只放在爱发电
- 收藏只保存在当前浏览器
- 没有站点后台；采样内容通过代码维护
- 上线前请把爱发电链接换成自己的页面，并确认采样版权与商用授权
