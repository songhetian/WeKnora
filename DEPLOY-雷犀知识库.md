# 雷犀知识库（WeKnora）部署方案

> 目标：阿里云服务器 + 1Panel 反代 + 仅占用 3333 一个端口 + 文件存阿里云 OSS + 暂不接 AI。
> 生成日期：2026-12-10

---

## 一、先回答你的几个决策问题

### 1）Redis 用 Docker 里的还是服务器上的？——**用 Docker 自带的**

结论：**直接用 compose 自带的 Redis 容器，不要连服务器上 1Panel 那个。**

理由（基于你给的两张截图和实际配置）：

| 维度 | 服务器现有 Redis（1Panel） | compose 自带 Redis |
|---|---|---|
| 监听地址 | `bind 127.0.0.1 ::1`（只本机可连） | Docker 内网 `redis:6379` |
| 容器可达性 | 容器默认**连不上** 127.0.0.1；要改 bind 开 0.0.0.0 或走 host 网络，改造大且有暴露风险 | 天然可达，零改造 |
| 端口占用 | 占用宿主机 6379 | **不映射任何宿主机端口**，符合你"端口都被占"的现状 |
| 版本 | 6.2.20 | 7.0-alpine（官方指定） |
| 数据隔离 | 与 1Panel 面板共用，内存指标显示已被面板使用 | 独立实例，任务队列不互相干扰 |
| 持久化 | 由 1Panel 管理 | `--appendonly yes`，配置里已定 |

WeKnora 用 Redis 做两件事：SSE 流式会话管理 + Asynq 异步任务队列（文档解析），是核心依赖，不是可选缓存。让它独占一个容器最省心。

> 你服务器现有 Redis 的密码这次用不到。新实例的密码只写在你本地 `.env` 的 `REDIS_PASSWORD` 里，不进仓库。

### 2）OSS 文件按部门/类型分文件夹——**原生就支持，无需手动建**

WeKnora 的对象存储路径是代码写死的（已核对 `internal/application/service/file/oss.go:179`）：

```
{OSS_PATH_PREFIX}/{租户ID}/{知识库ID}/{uuid}.{扩展名}
```

套到你的配置 `OSS_PATH_PREFIX=leixi-kb/`，实际落盘就是：

```
leixi-oss/leixi-kb/
├── 1/                      ← 部门A（系统里的"空间"= 租户，ID=1）
│   ├── <知识库ID>/         ← 部门A 的"产品手册"知识库
│   │   └── xxxx.pdf
│   ├── <知识库ID>/         ← 部门A 的"规章制度"知识库
│   │   └── yyyy.docx
│   └── exports/            ← 部门A 的导出文件
├── 2/                      ← 部门B
│   └── <知识库ID>/
└── 3/                      ← 部门C
```

**所以做法是：在 WeKnora 里给每个部门建一个「空间（Space/Tenant）」，空间下按资料类型建知识库。** 系统会自动按 `部门/知识库` 两级建文件夹，不会混在一起，你不用去 OSS 后台手动创建。

注意两点：
- 文件夹名是数字租户 ID 和知识库 UUID，不是部门中文名。要显示中文名得改源码，不建议。
- 所有上传文件默认走全局 `STORAGE_TYPE=oss`。如果某个部门想单独换桶，需要在「系统设置 → 存储后端」里单独绑定实例（高级用法，本次不需要）。

### 3）应用改名"雷犀知识库"——**可以改，但要重建前端镜像**

官方镜像**没有**应用名称/品牌的环境变量（已核对 `.env.example`、配置文档、前端源码）。品牌名硬编码在三处：
- `frontend/index.html`：浏览器标签 `<title>WeKnora</title>` 和 meta 描述
- `frontend/src/i18n/locales/zh-CN/*.ts`：界面文案（如"我是 WeKnora"）
- 登录页 Logo 图片 `weknora.png` + GitHub 外链按钮

**本仓库的源码已经完成改名**（浏览器标题、meta 描述、中文界面文案已替换为「雷犀知识库」）。
注意：官方镜像里没有这些改动，所以要用本仓库源码构建 frontend 镜像才能看到改名效果（见第三节“构建前端”和第五节）。
`rename-to-leixi.sh` 作为备份脚本保留，万一后续官方源码覆盖可重跑。

### 4）暂不接 AI——**可以，但要清楚能做什么、不能做什么**

不配任何模型，系统能正常启动、登录、建部门空间、建知识库、上传文档（解析在本地 docreader 完成，不依赖大模型）。
但以下功能**必须等接入模型后才可用**：
- 文档向量化入库（需要 Embedding 模型）——没有它，文档解析完也无法被检索
- 知识库问答、摘要、描述生成（需要 LLM）
- 图片多模态理解（需要 VLM）

后续接入：在 Web 界面「系统设置 → 模型」里添加 OpenAI 兼容的 API（DeepSeek / 通义 / 智谱等）或 Ollama，填 Key 即可，**不用改 compose、不用重建镜像**。

---

## 二、部署前准备（在服务器上执行）

### 1. 环境要求
- 服务器已装 **1Panel**（直接用现有的，无需单独安装），Docker / Docker Compose 由 1Panel 提供
- 建议 4 核 8G 起（docreader 含 LibreOffice，较吃内存）
- 安全组放行 3333（如果只走 1Panel 反代 + 域名，可仅放行 80/443，3333 不对外）

### 2. 克隆本仓库（源码已改名）
本仓库地址：`https://github.com/songhetian/WeKnora.git`

```bash
cd /opt
git clone https://github.com/songhetian/WeKnora.git
cd WeKnora
```

### 3. 单独上传 .env（重要）
出于安全，**所有密钥配置都不在 git 仓库里**（`.env` 已被 `.gitignore` 排除，任何人都不会从仓库看到）。
你需要自己把生成好的 `.env` 单独传到服务器仓库根目录，然后设权限：

```bash
# 用 scp / 1Panel 文件管理上传 .env 到 /opt/WeKnora/ 后：
chmod 600 .env
```

`.env` 内含：OSS AccessKey/Secret、数据库密码、Redis 密码、JWT/AES 签名密钥。
仓库里的 `docker-compose.override.yml` 是公开的（不含密钥），会随代码一起克隆下来，无需单独上传。

### 4. 校验 OSS 连通性（在服务器上，用镜像内的工具或 curl）

```bash
# 确认外网 endpoint 可达
nc -zv oss-cn-beijing.aliyuncs.com 443
```

真实上传测试会在 WeKnora 里建第一个知识库、传一个文件时完成。如果报签名错误，把 `.env` 里 `OSS_REGION=cn-beijing` 改成 `oss-cn-beijing` 再重启。

---

## 三、启动

```bash
cd /opt/WeKnora

# 1) 拉取官方基础镜像（app / docreader / postgres / redis，约几分钟）
docker compose pull

# 2) 用本仓库源码构建改名后的前端镜像（浏览器标题 + 界面文案 = 雷犀知识库）
#    NPM_REGISTRY 用国内源加速；镜像源慢时可先在国内网络环境构建好再传服务器
NPM_REGISTRY=https://registry.npmmirror.com docker compose build frontend

# 3) 启动，只映射 3333 一个宿主机端口
docker compose up -d

# 看状态，全部 running/healthy 再继续
docker compose ps
docker compose logs -f app | head -50
```

> 如果第 2 步构建前端因镜像源问题失败，可跳过——系统仍能用官方 UI 镜像启动（界面是英文/WeKnora 品牌，但功能完整），之后再来改名。本机演示就是这样处理的。

启动后端口占用应该只有 **3333**：

```bash
ss -tlnp | grep -E '3333|8080'
# 预期：只有 3333 在监听；8080 不再暴露到宿主机
```

> 说明：`docker-compose.override.yml` 里的 `ports: !reset []` 用来取消后端 8080 的宿主机映射（需要 Compose v2.24+，1Panel 自带版本满足）。前端容器仍通过 Docker 内网 `app:8080` 访问后端，功能不受影响。
> 如果你的 Compose 版本较低报 `!reset` 语法错误，就直接编辑官方 `docker-compose.yml`，把 app 服务下的 `ports:` 两行删掉。

---

## 四、1Panel 反代配置

### 1. 创建反向代理
1Panel →「网站」→「创建」→「反向代理」：
- 主域名：填你的域名
- 代理地址：`http://127.0.0.1:3333`
- 打开 **WebSocket 支持**（问答流式、SSE 需要）
- 关闭缓存/静态资源缓存（避免 API 被缓存）

### 2. 补充 nginx 配置（关键，两个坑）
在 1Panel 该站点的「配置文件」里，找到反代的 `location` 块，补上这几行：

```nginx
# SSE 流式输出不能被缓冲
proxy_buffering off;
proxy_cache off;
proxy_http_version 1.1;
proxy_set_header Connection "";
proxy_read_timeout 3600s;
proxy_send_timeout 3600s;

# 大文件上传（.env 里 MAX_FILE_SIZE_MB=50，留足余量）
client_max_body_size 120m;
```

如果 1Panel 生成的配置把 `proxy_pass` 写成带 `/` 的形式，注意保持路径原样转发，**不要** rewrite 掉 `/api`、`/files`、`/r/` 这些前缀。

### 3. 首次访问与超级管理员账号（重要）

WeKnora **没有内置默认账号密码**（没有 admin/admin 这种预设）。它的机制是：
- `.env` 里的 `WEKNORA_BOOTSTRAP_SYSTEM_ADMIN_EMAIL` 指定一个邮箱；
- **用这个邮箱第一个注册的用户，自动成为超级管理员**（`is_system_admin=true`），拥有全部权限。

**部署时必做**：把 `.env` 里的 `WEKNORA_BOOTSTRAP_SYSTEM_ADMIN_EMAIL` 设为你自己的邮箱（例如 `admin@你的域名.com`），
`docker compose up -d` 启动后，打开域名进入注册页，用**同一个邮箱**注册，即成为超级管理员。

> 谁先注册谁就是超管——所以第一次注册务必用你指定的邮箱，且注册完建议立即改强密码。
> 如果注册时忘了设该变量，超管就没建成：把变量填好后 `docker compose up -d --force-recreate app`，再注册即可。

注册后：先建「空间」（= 部门），再在空间里建知识库，上传一个测试文件验证 OSS 落盘。

> 本机演示已预建一个超级管理员账号（仅本机，未写入本仓库）；服务器上请按上面的步骤用你自己的邮箱和密码创建。

### 4. 用用户名登录（已定制）

官方 WeKnora **只支持邮箱登录**（后端按邮箱查询）。本仓库已定制为可用用户名登录：
- 登录页输入框显示「用户名」，输入 `admin` 即可（不必写完整邮箱）；
- 提交时前端自动补全 `@leixi.com` 域名再交给后端。

> 定制点在 `frontend/src/views/auth/Login.vue`（登录表单 label、校验规则、handleLogin 补全逻辑）。
> 如果你的企业邮箱域名不是 `leixi.com`，把该文件里两处 `@leixi.com` 改成你的域名再重建前端。
> 注册时仍需填完整邮箱（这是后端要求，无法绕过）。

### 5. 存储配额（已设为 100GB）

每个「空间」有独立存储配额，官方默认 10GB。**本机演示已设为 100GB；服务器部署请按下面设置**（配额是运行时数据，不在代码仓库里）：
- 新建空间：在你单独上传的 `.env` 里加 `WEKNORA_TENANT_DEFAULT_STORAGE_QUOTA_GB=100`（或用 MB 版 `..._MB`，优先级更高）；
- 已有空间：可用超管调用 `POST /api/v1/system/admin/tenants/apply-default-storage-quota` 批量应用，
  或直接改数据库 `UPDATE tenants SET storage_quota=107374182400;`（107374182400 = 100GB 字节数）。
- 改完 `.env` 需 `docker compose up -d --force-recreate app` 让环境变量生效。

> 这里的配额是 WeKnora 的逻辑上限，文件本体存在阿里云 OSS，实际容量以 OSS 为准。

---

## 五、关于改名"雷犀知识库"（已完成，无需额外操作）

本仓库的源码**已经改好名**，改动已提交在 git 里：
- `frontend/index.html`：浏览器标签 + meta 描述 → 雷犀知识库；注入脚本全局替换界面残留的 WeKnora 文案
- `frontend/src/assets/img/weknora.png`：Logo 换成"雷犀知识库"中文字样
- `frontend/src/views/auth/Login.vue`：移除右上角「官网 / GitHub / 语言」外链按钮，左上 Logo 去掉 GitHub 跳转
- `frontend/src/i18n/locales/zh-CN/*.ts`：中文界面文案里的品牌词已替换
- 保留了 `rename-to-leixi.sh` 作为备份脚本（万一官方源码覆盖后可重跑）

所以你在第三节执行 `docker compose build frontend` 后，改名就自动生效了，**不需要再手动跑脚本**。

唯一未改的是登录页的 Logo 图片（仍是官方图）。要换成雷犀 Logo：
```bash
# 把你自己的 logo.png 覆盖到 frontend/src/assets/img/weknora.png，再重建前端
cd /opt/WeKnora && docker compose up -d --build --no-deps frontend
```

> 升级注意：官方升级会覆盖前端源码。本仓库是 fork，升级时把你改过的 `index.html` 和 `zh-CN/*.ts` 重新合入即可；`rename-to-leixi.sh` 可帮你快速重做替换。

---

## 六、验证清单

```bash
# 1. 容器健康
docker compose ps

# 2. 只有一个宿主端口
ss -tlnp | grep 3333

# 3. OSS 落盘：上传测试文件后
#    去 OSS 控制台看 leixi-oss/leixi-kb/<租户ID>/<知识库ID>/ 下是否有文件

# 4. Redis 独立：确认连的是容器内 redis
docker compose exec app printenv | grep REDIS_ADDR   # redis:6379

# 5. 后端日志无报错
docker compose logs --tail=100 app | grep -i error
```

---

## 七、安全提醒（重要）

1. **你发我的 OSS AccessKey 是主账号 AK（`LTAI...`），拥有你阿里云账号的完全权限。** 一旦泄露，别人能操作你全部云资源。强烈建议：
   - 立刻到阿里云 RAM 建一个**子账号**，只授权 `oss:PutObject / GetObject / DeleteObject / ListObjects` 且仅限 `leixi-oss` 这个 bucket；
   - 用子账号的 AK/SK 替换 `.env` 里的 `OSS_ACCESS_KEY / OSS_SECRET_KEY`；
   - 主账号 AK 建议在 RAM 里禁用或轮换。
2. `.env` 权限设为 `chmod 600`，不要提交到任何 git 仓库或网盘。
3. 你之前发的截图里含服务器密码，若与 1Panel / 其他系统通用，建议尽快修改。
4. 反代开启后，如不需要公网直接访问 3333，安全组只放行 80/443。

---

## 八、常见问题

| 现象 | 原因 | 处理 |
|---|---|---|
| 上传文件报 OSS 签名错误 | region 填错 | `.env` 里 OSS_REGION 试 `oss-cn-beijing`，重启 `docker compose restart app` |
| 前端能开但接口 502 | app 未就绪 / 端口映射被改坏 | `docker compose logs app`；检查 override 是否生效 |
| 问答流式输出卡住/一次性返回 | 反代缓冲了 SSE | 补 `proxy_buffering off`，开 WebSocket |
| 上传大文件 413 | nginx body 限制 | 反代和 1Panel 全局两处 `client_max_body_size` 都调到 120m |
| 文档传上去搜不到 | 没配 Embedding 模型 | 这是预期行为，接模型后重新处理文档 |
| 1Panel 自带 Redis 内存上涨 | 本次没用它 | 无需处理；与本部署无关 |
