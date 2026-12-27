# 门店经营管理端移动端 PWA · 数据协议 v1.0

前端为移动端原生轻量 PWA 静态页面（`owner-panel-pwa/*.html`），下文所有数值即沙箱演示页面展示值，后端聚合网关按此结构返回即可直接对接。接口路径可按后端路由调整，**字段名与单位保持一致**。

---

## 0. 通用约定

| 项 | 约定 |
|---|---|
| Base | `https://api.example-teashop.local/owner/v1`（示意） |
| 鉴权 | `Authorization: Bearer <token>`，token 由飞书登录换取 |
| 公共参数 | `storeId`（必填）、`date`=`YYYY-MM-DD`、`month`=`YYYY-MM` |
| 时区 | 一律 `Asia/Shanghai` |
| 金额 | **整数，单位：分**（`338201` = ¥3,382.01），前端负责换算显示 |
| 比率 | 数值型百分数，`62.3` 表示 62.3%，保留 1 位小数 |
| 时长 | 整数分钟 |
| 数量 | 整数，单位见字段名 |
| 时间戳 | ISO8601 带时区，如 `2026-11-27T17:24:00+08:00` |

统一响应包装：

```json
{
  "code": 0,
  "msg": "ok",
  "data": { },
  "meta": {
    "storeId": "S001",
    "updatedAt": "2026-11-27T17:24:00+08:00",
    "degraded": []
  }
}
```

- `degraded`：本次缺失数据的平台或来源，如 `["meituan"]`。前端对缺失字段显示 `—`，**不要返回 null 让整卡消失**。
- 错误码：`0` 成功；`401` 未登录；`403` 无门店权限；`404` 门店不存在；`500` 服务异常。

枚举（前端已按此写死，需保持一致）：

```
channel:  dinein | delivery | groupon
platform: dianping | meituan | xhs | douyin | instagram
source:   pos | meituan | dianping | xhs | douyin | instagram | wecom | manual
todoType: purchase_confirm | attendance | review_reply | stock_alert | inspection | shelf
```

---

## 1. 首页日视图 `GET /owner/dashboard/daily`

> 对应 `01-经营数据-手机.html` 日视图：4 张 KPI + Veno 报告 + 店铺管理 / 运营两段摘要。

### 1.1 响应

```json
{
  "kpis": {
    "revenue": 338201,
    "gross": 368000,
    "discount": 29800,
    "orders": 58,
    "validOrders": 58,
    "aov": 6345,
    "grossMarginPct": 62.3,
    "prevDayRevenue": 299500,
    "wowPct": 12.9,
    "sameDay4WeekAvg": 296700
  },
  "veno": {
    "summaryLines": [
      {"label": "经营数据", "text": "营业额 ¥3,680（较近四周同日 +14%），晚市贡献 57%，客单 ¥63.45 持平"},
      {"label": "对内管理", "text": "酒水成本率 21.4%（+2.1pt），赠饮集中在 11/12–11/19，建议停掉免费赠饮"},
      {"label": "对外营销", "text": "点评待回复 2 条，小红书曝光环比 +18%，团购核销占比 12%"}
    ],
    "pendingTodoCount": 3,
    "reportId": "VR-20261127-01"
  },
  "storeSummary": {
    "onDuty": 12,
    "headcount": 14,
    "inspectionDone": 15,
    "inspectionTotal": 18,
    "todoCount": 6,
    "stockAlertCount": 3,
    "weeklyPurchase": 512000,
    "lateStaff": [{"name": "王浩", "minutes": 14}, {"name": "孙悦", "minutes": 7}],
    "missingClock": [{"name": "黄磊", "shiftStart": "17:00"}]
  },
  "opsSummary": {
    "exposure": 14340,
    "visits": 1286,
    "ordersFromPlatform": 58,
    "pendingReviews": 2,
    "badReviews": 1,
    "notesThisMonth": 6,
    "videoPlays": 8900,
    "grouponRedeemed": 1083600,
    "grouponOrders": 79,
    "adSpend": 335100,
    "roi": 3.2
  }
}
```

字段说明：

| 字段 | 类型 | 单位/口径 |
|---|---|---|
| `revenue` | int | 分。营业实收 = 营业额 − 平台佣金 − 团购折扣（POS 日结） |
| `gross` | int | 分。营业额（含折扣前） |
| `discount` | int | 分。佣金 + 团购折扣 |
| `validOrders` | int | 单。剔除退款单 |
| `aov` | int | 分。`revenue / validOrders`，保留分 |
| `wowPct` | number | 较昨日涨跌幅 |
| `sameDay4WeekAvg` | int | 分。近四周同日实收均值 |
| `weeklyPurchase` | int | 分。本周采购入库金额 |
| `exposure` | int | 次。全平台当日总曝光 |
| `visits` | int | 次。主页/店铺页访问 |
| `roi` | number | 投放核销额 / 投放花费 |

---

## 2. 营业节奏 `GET /owner/metrics/rhythm`

> 对应 `01a-指标详情-手机.html?m=revenue&p=day` 顶部「今日节奏」卡。

```json
{
  "target": 300000,
  "targetRatePct": 112.7,
  "targetOver": 38200,
  "peak": {"hour": "19:00", "amount": 72000},
  "eveningBand": {"start": "17:00", "end": "20:00", "sharePct": 57},
  "turnoverRate": 2.5,
  "hourly": [
    {"hour": "11:00", "today": 18000, "yesterday": 22000},
    {"hour": "12:00", "today": 42000, "yesterday": 38000},
    {"hour": "13:00", "today": 38000, "yesterday": 34000},
    {"hour": "14:00", "today": 20000, "yesterday": 18000},
    {"hour": "15:00", "today": 12000, "yesterday": 14000},
    {"hour": "16:00", "today": 14000, "yesterday": 16000},
    {"hour": "17:00", "today": 32000, "yesterday": 28000},
    {"hour": "18:00", "today": 62000, "yesterday": 52000},
    {"hour": "19:00", "today": 72000, "yesterday": 60000},
    {"hour": "20:00", "today": 38000, "yesterday": 34000},
    {"hour": "21:00", "today": 20000, "yesterday": 18000}
  ],
  "forecast": [
    {"hour": "22:00", "amount": 40000},
    {"hour": "23:00", "amount": 24000}
  ],
  "forecastDayTotal": 432000
}
```

- `hourly` 只返回**已过时段**；`forecast` 为预测时段，二者不重叠。
- `turnoverRate`：翻台次数，按当日订单 / 座位数（68 座）折算。

---

## 3. 收入结构 `GET /owner/metrics/channels`

> 对应 01a 营业额面板的「收入构成」环形卡。

```json
{
  "total": 368000,
  "items": [
    {"channel": "dinein",   "name": "堂食", "amount": 228201, "pct": 62, "orders": 36, "vsLastWeekPct": 6.2},
    {"channel": "delivery", "name": "外卖", "amount": 95700,  "pct": 26, "orders": 15, "vsLastWeekOrderDiff": 3},
    {"channel": "groupon",  "name": "团购", "amount": 44100,  "pct": 12, "orders": 7,  "vsLastWeekOrderDiff": -1}
  ],
  "redeemRatePct": 78,
  "deliveryUpDays": 3
}
```

---

## 4. 客单与会员 `GET /owner/metrics/guests`

```json
{
  "aov": 6345,
  "memberAov": 7850,
  "repurchaseRatePct": 34.2,
  "newCustomerPct": 58,
  "memberRevenueSharePct": 46,
  "aovDistribution": [
    {"range": "<50",    "pct": 42},
    {"range": "50-80",  "pct": 38},
    {"range": ">80",    "pct": 20}
  ],
  "aovTrend7d": [5800, 6100, 6000, 6400, 6200, 6500, 6345]
}
```

> 口径：会员=已绑定手机号或储值用户；复购率=近 90 天 ≥2 次消费会员 / 会员总数。

---

## 5. 趋势 `GET /owner/metrics/revenue-trend?range=day|month`

```json
{
  "range": "month",
  "points": [
    {"label": "6月",  "revenue": 7320000},
    {"label": "7月",  "revenue": 7460000},
    {"label": "8月",  "revenue": 7660000},
    {"label": "9月",  "revenue": 7770000},
    {"label": "10月", "revenue": 7808100},
    {"label": "11月", "revenue": 8299100}
  ],
  "avg": 2900000
}
```

---

## 6. 店铺管理 `GET /owner/store/today`

> 对应 `02-店铺管理-手机.html`，首页 04 段摘要即其子集。

```json
{
  "staff": {
    "onDuty": 12, "headcount": 14,
    "late": [{"name": "王浩", "minutes": 14, "shift": "12:00-20:00"}],
    "missingClock": [{"name": "黄磊", "shiftStart": "17:00"}],
    "laborCostMonth": 2010000
  },
  "inspection": {
    "done": 15, "total": 18,
    "unshot": ["制冰机", "排水口", "冷柜内侧"],
    "fridgePhotoExpired": true
  },
  "inventory": {
    "skuCount": 42, "stockValue": 2864000,
    "belowSafety": [
      {"name": "鲜奶", "qty": "6L", "safety": "10L"},
      {"name": "蓝莓", "qty": "2盒", "safety": "4盒"},
      {"name": "柠檬", "qty": "1.5kg", "safety": "3kg"}
    ],
    "expiring": [{"name": "淡奶油", "days": 2}, {"name": "鲜果拼盘", "days": 1}],
    "weeklyPurchase": 512000
  },
  "todos": [
    {"type": "purchase_confirm", "title": "报货单待确认", "count": 2, "link": "01e1"},
    {"type": "attendance",       "title": "员工未打卡",   "count": 1, "link": "02a"},
    {"type": "review_reply",     "title": "差评待回复",   "count": 1, "link": "03"}
  ],
  "qualification": {
    "name": "TÉVO Lounge（汀梵茶集）",
    "address": "广州市天河区天河路 385 号",
    "businessHours": "11:00-24:00",
    "areaSqm": 180, "seats": 68,
    "licenseExpire": "2029-06-30",
    "foodPermitExpire": "2028-03-15",
    "platformsOnline": ["dianping", "meituan", "xhs", "douyin"]
  },
  "members": {
    "total": 1286, "newToday": 46, "repurchaseRatePct": 34.2, "newCustomerPct": 58,
    "gender": {"femalePct": 61, "malePct": 39},
    "ageTop": {"range": "25-34", "pct": 48}
  },
  "risks": [
    {"level": "high",   "title": "黄磊未打卡", "detail": "17:00 班次，已超 1 小时"},
    {"level": "medium", "title": "临期库存 2 项", "detail": "淡奶油 2 天、鲜果拼盘 1 天"}
  ]
}
```

---

## 7. 运营 `GET /owner/operations/today`

> 对应 `03-运营-手机.html`，Veno 运营建议置顶。

```json
{
  "venoAdvice": [
    {"no": 1, "text": "今日回复 2 条评价，差评私信送券挽回", "type": "review"},
    {"no": 2, "text": "平安夜套餐 12/10 前上架，赶在 12/18 点评首页推荐位", "type": "campaign"},
    {"no": 3, "text": "本周同步 IG 简介与营业时间，头像与门头统一", "type": "profile"}
  ],
  "traffic": {
    "exposure": 14340, "visits": 1286, "orders": 58, "exposureToOrderPct": 4.5,
    "platforms": [
      {"platform": "dianping", "name": "点评",   "exposure": 6240, "visits": 640, "orders": 32, "convPct": 5.0},
      {"platform": "meituan",  "name": "美团",   "exposure": 4180, "visits": 380, "orders": 14, "convPct": 3.7},
      {"platform": "xhs",      "name": "小红书", "exposure": 2060, "visits": 140, "orders": 8,  "convPct": 5.7},
      {"platform": "douyin",   "name": "抖音",   "exposure": 1860, "visits": 98,  "orders": 4,  "convPct": 4.1},
      {"platform": "instagram","name": "IG",     "exposure": 0,    "visits": 28,  "orders": 0,  "convPct": 0, "followers": 612, "followersGained": 38}
    ]
  },
  "content": {
    "notesThisMonth": 11, "likesSaves": 1284, "videoPlays": 8900,
    "hitNotes": 1, "draftsPending": 3,
    "lastNoteAt": "2026-11-26T20:10:00+08:00",
    "platformBreakdown": [
      {"platform": "xhs", "notes": 6, "plays": 6100, "likes": 860},
      {"platform": "douyin", "videos": 3, "plays": 8900, "completionPct": 32},
      {"platform": "instagram", "posts": 2, "likes": 424}
    ]
  },
  "creators": [
    {"name": "@广州探店小林", "followers": 82000, "plays": 12400, "orders": 17, "status": "published", "publishedAt": "2026-11-20"},
    {"name": "@天河食记",     "followers": 31000, "plays": 8200,  "orders": 9,  "status": "published", "publishedAt": "2026-11-24"}
  ],
  "accounts": [
    {"platform": "meituan",   "tool": "美团管家",   "pending": "2 条评价待回", "status": "ok"},
    {"platform": "meituan",   "tool": "美团经营宝", "pending": "11 月报告已出", "status": "ok"},
    {"platform": "dianping",  "tool": "点评商家版", "pending": "今日无待办",   "status": "ok"},
    {"platform": "xhs",       "tool": "小红书专业号","pending": "3 篇草稿待发", "status": "warn"},
    {"platform": "douyin",    "tool": "抖音来客",   "pending": "12 月套餐待上架", "status": "warn"},
    {"platform": "instagram", "tool": "IG 商家号",  "pending": "简介未同步",   "status": "risk"}
  ],
  "infraCompletion": {
    "overallPct": 88,
    "platforms": [
      {"platform": "dianping", "pct": 96},
      {"platform": "meituan",  "pct": 92},
      {"platform": "xhs",      "pct": 88},
      {"platform": "douyin",   "pct": 90},
      {"platform": "instagram","pct": 60}
    ],
    "items": ["头图", "相册", "菜单", "资质"]
  },
  "competition": {
    "rank": 3, "rankTotal": 12, "rankChange": 1,
    "sharePct": 18, "shareChangePct": 2,
    "peers": [
      {"name": "竞对 A", "rating": 4.7, "sharePct": 22},
      {"name": "竞对 B", "rating": 4.5, "sharePct": 16},
      {"name": "竞对 C", "rating": 4.4, "sharePct": 12}
    ]
  },
  "groupon": {
    "redeemed": 1083600, "orders": 79, "redeemRatePct": 78, "pendingRedeem": 6,
    "packages": [
      {"name": "双人下午茶", "price": 12800, "sharePct": 52, "status": "on"},
      {"name": "单人套餐",   "price": 6800,  "sharePct": 28, "status": "on"},
      {"name": "四人聚会",   "price": 25800, "sharePct": 20, "status": "on"}
    ]
  },
  "adSpend": {
    "total": 335100, "roi": 3.2,
    "byPlatform": [
      {"platform": "dianping", "amount": 140700},
      {"platform": "meituan",  "amount": 93800},
      {"platform": "xhs",      "amount": 67000},
      {"platform": "douyin",   "amount": 33600}
    ]
  },
  "delivery": {
    "revenue": 95700, "orders": 15, "sharePct": 26,
    "exposure": 2860, "storeVisits": 412,
    "platforms": ["meituan_waimai", "eleme"]
  },
  "privateDomain": {
    "wecomContacts": 412, "groups": 3, "groupMembers": 862,
    "members": 1286, "repurchaseRatePct": 34.2, "storedValueBalance": 864000
  },
  "reviews": {
    "rating": 4.6, "goodRatePct": 96, "newThisWeek": 18,
    "pendingReply": 2, "badPending": 1,
    "oldestPendingMinutes": 42
  },
  "calendar": [
    {"name": "平安夜套餐", "date": "2026-12-24", "status": "pending_shelf"},
    {"name": "跨年活动",   "date": "2026-12-31", "status": "planning"},
    {"name": "元旦",       "date": "2027-01-01", "status": "undecided"},
    {"name": "周三会员日", "date": "weekly",     "status": "running"}
  ],
  "weeklyReport": {
    "weekStart": "2026-11-21", "exposure": 90700, "exposureWowPct": 7.2,
    "storeVisits": 412, "newReviews": 18
  }
}
```

枚举补充：`status` 取 `ok | warn | risk`；`calendar.status` 取 `pending_shelf | planning | undecided | running`。

---

## 8. 数据来源映射（供后端确认可行性）

| 模块 | 字段 | 建议来源 |
|---|---|---|
| 营业实收 / 营业额 / 折扣 / 订单 / 客单 | revenue, gross, discount, orders, aov | POS 日结（现有 `Tevo_Sales`） |
| 原料成本 / 采购 / 报损 | cost, weeklyPurchase, inventory | 采购台账 + 库存模块 |
| 工资 / 房租 / 水电 / 营销 | laborCostMonth, adSpend | 现有 `Tevo_Cost` |
| 分时段营业 | hourly | POS 订单时间戳聚合 |
| 堂食/外卖/团购拆分 | channels | POS 支付渠道 + 团购核销回调 |
| 排班 / 打卡 / 巡检 | staff, inspection | 门店协同（现有排班表 + 巡检记录） |
| 平台曝光 / 评价 / 团购 / 投放 | traffic, reviews, groupon, adSpend | 美团管家、点评商家版、小红书专业号、抖音来客、IG Graph API |
| 会员 / 复购 / 储值 | members, privateDomain | POS 会员 + 企微 |
| Veno 建议 | venoAdvice | Veno 服务端生成（口径见 00-指标说明页） |

---

## 9. 前端约定（后端无需关心，但影响联调）

1. 所有图表按「数组」渲染，**顺序即展示顺序**，不要由前端排序。
2. 缺失平台：`degraded` 里列平台码即可，前端显示 `—`。
3. 金额换算：`分 → 元` 保留 2 位；`万元` 保留 2 位（`8299100` → `8.30万`）。
4. 环比涨跌：正数显示绿色 ↑，负数红色 ↓，0 显示「持平」。
5. 页面刷新节奏：`/dashboard/daily`、`/store/today` 60s 轮询；`/operations/today` 5 分钟；趋势与月度接口按次拉取并缓存 10 分钟。
