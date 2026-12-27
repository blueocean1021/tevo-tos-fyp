# 汀梵茶集茶饮门店数字化管理系统（T.OS）｜本科毕业设计展示仓库

> **澳门城市大学（City University of Macau）本科毕业设计（论文）配套开源展示仓**  
> **论文题目**：基于前后端分离的茶饮门店数字化管理系统的设计与实现——以汀梵茶集为例  
> **英文题目**：*Design and Implementation of a Front-End and Back-End Separated Digital Management System for Tea-Shop Stores: A Case Study of Tévo Lounge*  
> **学生姓名**：梁智生（Zeason）｜**学号**：`D23090125048`｜**专业**：计算机科学｜**指导导师**：李兴风  
> **真实试点场景**：汀梵茶集（广州华穗路门店）

---

## 一、在线交互演示与快速入口

- 🌐 **在线预览入口（GitHub Pages）**：https://blueocean1021.github.io/tevo-tos-fyp/
- 📊 **TOS 老板端 4.0 PWA 驾驶舱直达**：https://blueocean1021.github.io/tevo-tos-fyp/owner-panel-pwa/01-%E7%BB%8F%E8%90%A5%E6%95%B0%E6%8D%AE-%E6%89%8B%E6%9C%BA.html
- 🤖 **Veno 4.0 智能经营工作台界面**：https://blueocean1021.github.io/tevo-tos-fyp/owner-panel-pwa/02-Veno%E5%B7%A5%E4%BD%9C%E5%8F%B0-%E6%89%8B%E6%9C%BA.html
- 💰 **CFO 财务总览与利润桥界面**：https://blueocean1021.github.io/tevo-tos-fyp/owner-panel-pwa/01g-%E8%B4%A2%E5%8A%A1%E6%80%BB%E8%A7%88-%E6%89%8B%E6%9C%BA.html

> **💡 预览提示**：老板端 4.0 为移动优先 PWA 设计，推荐使用手机访问或在桌面浏览器打开 DevTools 切换 `390×844` 视口。在线演示通过 `owner-panel-pwa/assets/sandbox-demo.js` 拦截 `/owner/v1/*` 接口返回结构完整、口径自洽的**脱敏沙箱示例数据**，绝不连接真实生产账本。

---

## 二、为什么做与双层商业价值

针对独立精品茶饮门店普遍面临的**“营收难转利润、公域难转私域复购、报表难驱动执行且裸大模型直连账务易发算术幻觉”**三大结构性商业断层，T.OS 构建了双层盈利闭环：

1. **第一层（单店利润转化 × 免抽佣私域复购）**：对外依托微信小程序（同桌共享购物车、外带物理隔离、积分商品券与公域团购自助核销）及持久化 FIFO 串行队列**非侵入桥接既有实体 POS**（零换机、零停业接入），并在 POS 退菜后自动触发微信 V3 原路退款、差分积分冲回与替代券补发；对内通过 CFO 三级回退利润桥、采购 OCR 涨价 `>5%` 红警、双图卫生初审、300 m 地理围栏三制式算薪及四层确定性护栏约束的 Veno 4.0 经营助手，帮单店把流水转化为真实净利。
2. **第二层（纯软件多租户云托管订阅 SaaS）**：坚持“纯软件订阅、零流水抽成、零供应链捆绑”，借助 19 表 `store_id` 强隔离多租户库、配置化单店注入、按店动态版本 AI Token 算力计量与 `AES-256-GCM` 加密自助入驻门户，将单店边际云与算力成本控制在低水位，支持低成本跨店复制。

---

## 三、五层前后端分离架构与全栈技术深度

系统并非单一前端原型，而是生产环境完整落地的**前后端分离、读写物理隔离、混合微服务**全栈工程：

```mermaid
flowchart TB
    subgraph L5["第五层：C端私域交互与B端经营决策双交互层"]
        direction LR
        C_APP["微信小程序顾客端（15主包页 + 7分包 < 2MB / WXS 纯GPU动效）"]
        B_OWNER["老板端 4.0 PWA 驾驶舱（34 移动穿透页 / 日月看板 / CFO 利润桥）"]
        B_OPS["多租户门店现场执行台（采购红警 / 双图卫生 / 300m 围栏算薪）"]
    end

    subgraph L4["第四层：Veno 认知决策与确定性可信护栏层"]
        direction LR
        VENO["Veno 4.0 引擎（50 只读数据集 / 33 指标 / 13 按需技能）"]
        GUARD["四层确定性可信护栏（无 eval() 递归算术核验 / 伪造执行拦截）"]
    end

    subgraph L3["第三层：混合微服务与商业化治理网关"]
        direction LR
        FASTAPI["Python FastAPI + SQLAlchemy 2.0（共享车并发锁 / 报价冻结 / 微信支付 V3）"]
        NODEBFF["Node.js ESM 聚合网关（SWR 缓存 / 8并发闸门 / 多租户 RBAC / 算力计量）"]
    end

    subgraph L2["第二层：四库物理与职责解耦持久化底座"]
        direction LR
        MYSQL[("腾讯云广州 MySQL 8.0 交易主库（89表 / 21最小权限账号 / 0.84ms内网延迟）")]
        TENANT[("SQLite WAL 多租户门店库（19表 / store_id 强隔离）")]
        READDB[("SQLite 非侵入经营投影库（6表 / SHA-256 幂等 + 120s 租约锁）")]
        METER[("SQLite WAL AI 算力计量库（usage_events + model_prices 动态版本单价）")]
    end

    subgraph L1["第一层：非侵入异构集成与门店物理现场"]
        direction LR
        POS["持久化 FIFO 队列 + 独占设备锁 → 既有实体 POS 零换机接入"]
        WX["微信登录与微信支付 V3（RSA 证书验签 + AES-256-GCM 回调 + 原路退款）"]
    end

    C_APP --> FASTAPI --> MYSQL
    B_OWNER --> NODEBFF
    B_OPS --> NODEBFF
    VENO --> GUARD --> NODEBFF
    NODEBFF --> TENANT
    NODEBFF --> READDB
    NODEBFF --> METER
    FASTAPI <--> WX
    MYSQL --> POS
```

### 全栈技术栈对照

| 层级 | 核心技术选型 | 本项目深度工程落地 |
| :--- | :--- | :--- |
| **C 端前端** | 微信小程序原生 + WXS + 多分包 | 15 主页 + 7 分包严控 `< 2 MB`；`product-sheet.wxs` 视图层纯 GPU 1:1 吸顶收缩；订单页 `setData` 由 420 行压至 40 行 |
| **B 端前端** | Vue 3.4 / TS / ECharts / 移动优先 PWA | 老板端 4.0 共 34 页移动端穿透界面；有界 SWR 缓存与“未读不补零”数据诚实契约 |
| **交易与履约后端** | Python 3.13 + FastAPI + SQLAlchemy 2.0 | 固定加锁序防死锁 + 乐观版本号共享车；持久化 FIFO 队列非侵入桥接既有 POS；POS 退菜自动原路退款与差分冲分 |
| **经营与 SaaS 底座** | Node.js（v22/v24 原生 `node:sqlite`） | 三级回退 CFO 利润桥；19 表多租户强隔离与 `token_version` 秒级吊销；按店动态版本 AI Token 计量；无 `eval()` 算术护栏 |
| **分层数据存储** | 腾讯云广州 MySQL 8.0 + 3×SQLite WAL + COS | 交易主库 89 表（同城迁库延迟 `38.67 ms → 0.84 ms` 提速 46 倍）；6 表 SHA-256 投影库；19 表门店库；2 表计量库 |

---

## 四、三步上手操作与演示指南

### 方式 1：浏览器直接体验 TOS 老板端 4.0 静态网页（无需安装环境）

- **在线方式**：直接访问 [GitHub Pages 在线演示](https://blueocean1021.github.io/tevo-tos-fyp/)，点击进入每日经营驾驶舱、CFO 财务总览、店铺管理与 Veno 工作台。
- **本地运行**：
  ```bash
  git clone https://github.com/blueocean1021/tevo-tos-fyp.git
  cd tevo-tos-fyp
  npm run preview   # 等价于 python3 -m http.server 8080
  ```
  浏览器打开 `http://127.0.0.1:8080/`（推荐切换 Chrome DevTools `390×844` 移动视口）。

### 方式 2：微信开发者工具运行微信小程序前端设计（游客模式开箱即用）

1. 下载并安装官方 [微信开发者工具](https://developers.weixin.qq.com/miniprogram/dev/devtools/download.html)。
2. 选择 **导入项目**，项目目录选择本仓库下的 `miniprogram-client/`。
3. **免权限直开**：`miniprogram-client/project.config.json` 已预置 `"appid": "touristappid"`（游客模式），且 `config.js` 已切换为全离线沙箱演示模式（`USE_MOCK: true`, `MOCK_PAYMENT: true`, `BASE_URL: ""`），**不会请求线上接口、不会触发真实微信支付**。
4. 导入后可直接交互体验：
   - 品牌酒红（`#600000`）× 奶油米白（`#F6F1E9`）视觉体系与中英双语实时切换；
   - 左侧分类菜单浏览、点击多规格饮品体验 `utils/product-sheet.wxs` 纯 GPU 滚动收缩吸顶与弹性过冲；
   - 加购、规格选择、模拟结算下单、订单状态与会员卡面展示。

### 方式 3：本地一键验证后端核心算法与数据库引擎（Node.js ≥ 22）

本仓库在 `backend-core/` 中开放了 3 个零外部依赖的核心后端算法与数据库引擎模块（对应论文第 4–6 章核心设计），以及完整四库 DDL：

```bash
node --version   # 需 Node.js v22+（内置 node:sqlite 与 node:test）
npm test
```

测试将实跑验证以下 3 项核心后端与数据库能力：
1. **CFO 三级确定性成本回退利润桥**（`backend-core/finance-model.mjs`）：整数分校验 `stock` → `sales_sop` → `revenue_rate` 优先级切换与利润核算；
2. **多租户 SaaS 按店动态版本 AI Token 计量**（`backend-core/metering-store.mjs`）：基于 SQLite WAL 验证 `request_id` 幂等去重、价格版本时间窗自动闭合与按 `store_id` 精确成本聚合；
3. **Veno 4.0 无 `eval()` 递归下降算术硬护栏**（`backend-core/veno-arithmetic-guard.mjs`）：验证脚本注入免疫、行内错账等式拦截与 Markdown 成本明细表合计偏差拦截（`MODEL_ARITHMETIC_MISMATCH`）。

---

## 五、仓库目录结构与配套工程文档

```text
tevo-tos-fyp/
├── index.html                           # GitHub Pages 毕业设计展示引导页
├── owner-panel-pwa/                     # TOS 老板端 4.0 移动优先静态 PWA（34 个业务穿透页）
│   ├── 01-经营数据-手机.html              # 每日/月度经营驾驶舱
│   ├── 01g-财务总览-手机.html             # CFO 月度利润桥与成本拆解
│   ├── 02-店铺管理-手机.html              # 门店现场执行与风险管控
│   ├── 02-Veno工作台-手机.html            # Veno 4.0 智能经营工作台 UI
│   ├── API-数据协议.md                    # 老板端前后端 RESTful 数据契约
│   └── assets/sandbox-demo.js           # 静态托管沙箱数据拦截适配器
├── miniprogram-client/                  # 微信小程序顾客端前端源码（15 主包页 + 7 独立分包）
│   ├── app.json / config.js             # 分包治理配置与离线演示开关
│   ├── utils/product-sheet.wxs          # 视图层纯 GPU 60/120 Hz 商品详情交互脚本
│   ├── pages/ & features/ & components/ # 扫码、菜单、共享车、结算、订单与会员组件
│   ├── packages/                        # 7 个 <2MB 独立功能与资源分包
│   └── mock/                            # 离线沙箱菜单与订单数据
├── backend-core/                        # 后端与数据库核心深度展示模块（可运行单测）
│   ├── schema/core-schema-ddl.sql       # MySQL 8.0 + 三套 SQLite WAL 核心表结构 DDL
│   ├── finance-model.mjs                # CFO 三级回退利润桥引擎
│   ├── metering-store.mjs               # SaaS 按店动态版本 AI 算力计量引擎
│   ├── veno-arithmetic-guard.mjs        # 无 eval() 递归下降算术核验硬护栏
│   └── test/backend-core.test.mjs       # 自动化回归测试套件（npm test）
└── docs/                                # 同步维护的四份软件工程标准文档与开发日志
    ├── 01-需求规格说明书.md
    ├── 02-系统设计说明书.md
    ├── 03-系统测试报告.md
    ├── 04-用户操作手册.md
    └── 05-开发演进日志.md
```

---

## 六、开源安全与脱敏声明

为严格保障试点实体门店的资金与商业隐私安全，本公开展示仓执行了全量自动化安全审计：
- **不包含**任何生产服务器 IP、内网数据库地址、微信支付 V3 商户证书私钥、公有云对象存储密钥、生产 AppID/AppSecret、实体 POS 会话桥接凭证及真实顾客手机号或门店实盘财报；
- 涉及微信收单验签、实体 POS 串行连接器与生产监控运维的闭源服务模块保留于门店私有生产仓库运行，本仓库通过完整 DDL、API 协议、核心算法引擎、双端前端源码与四份工程文档完整呈现系统的全栈技术深度。
