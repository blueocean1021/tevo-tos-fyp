const products = require('../themes');
const styles = require('../styles');
const {setSheetVisibility,clearSheetVisibility} = require('../../../utils/member-sheet-visibility');
const tabNavigation = require('../../../utils/tab-navigation');
const walletStore = require('../../../utils/reward-wallet-store');
const paper = require('../tear-motion');
const demo = walletStore.getWallet(products.map(p => ({id:p.id, points:p.ticket.points})), styles.map(s => s.id));
const byId = id => products.find(p => p.id === id);
const drinksCount = products.filter(p => p.group === 'drinks').length;
const foodCount = products.filter(p => p.group === 'food').length;
const restTear = paper.frame(0);

function haptic(type) {
  if (typeof wx !== 'undefined' && typeof wx.vibrateShort === 'function') {
    wx.vibrateShort({ type, fail() {} });
  }
}

function windowMetrics() {
  if (typeof wx === 'undefined' || typeof wx.getWindowInfo !== 'function') {
    return { windowWidth: 390, windowHeight: 844, statusBarHeight: 44 };
  }
  const info = wx.getWindowInfo() || {};
  return {
    windowWidth: info.windowWidth || 390,
    windowHeight: info.windowHeight || 844,
    statusBarHeight: info.statusBarHeight || 44
  };
}

function navMetrics() {
  const { statusBarHeight } = windowMetrics();
  const capsule = typeof wx !== 'undefined' && typeof wx.getMenuButtonBoundingClientRect === 'function'
    ? wx.getMenuButtonBoundingClientRect() : null;
  if (capsule && capsule.height > 0 && capsule.top >= statusBarHeight) {
    const pad = Math.max(4, capsule.top - statusBarHeight);
    return { navTop: statusBarHeight, navHeight: capsule.height + pad * 2 };
  }
  return { navTop: statusBarHeight, navHeight: 44 };
}

function titleFor(scene, state, lang, sheet) {
  const en = lang === 'en';
  if (scene === 'shop') return en ? 'Points shop' : '积分商城';
  if (scene === 'wallet') return en ? 'My vouchers' : (sheet ? '券包' : '我的券包');
  if (scene === 'success') return en ? 'Added to wallet' : '已收入券包';
  if (scene === 'cancel') return en ? 'Cancel redemption?' : '取消本次兑换？';
  if (scene === 'tear') return en ? 'Demo handover' : '模拟店员交付';
  return state === 'used' ? (en ? 'Used voucher' : '使用记录') : (en ? 'Show voucher' : '出示票券');
}

function buildShopPanes() {
  return ['drinks', 'food'].map(id => ({
    id,
    rows: products.filter(p => p.group === id).map(p => ({
      ...p,
      design: demo.decks[p.id][0],
      key: p.id,
      state: 'offer'
    }))
  }));
}

function formatExpiryNote(lang, ne) {
  if (!ne || !(ne.points > 0) || !ne.expires_date_bj) return '';
  const d = Number.isInteger(ne.days_left) ? ne.days_left : 0;
  return lang === 'en'
    ? ne.points + ' pts clear ' + ne.expires_date_bj + ' · ' + d + 'd left'
    : ne.points + ' 积分将于 ' + ne.expires_date_bj + ' 清零 · 剩 ' + d + ' 天';
}

function buildWalletPanes() {
  return ['active', 'used'].map(id => ({
    id,
    rows: demo.owned
      .filter(v => v.state === id)
      .slice()
      .reverse()
      .map(v => ({...byId(v.id), design: v.design, key: v.n, state: v.state, expiresDate: v.expiresDate || ''}))
  }));
}

Component({
  properties: { sheet:Boolean, embedded:Boolean, pane:Boolean, lang:String, initialScene:String },
  data: {
    ...navMetrics(),
    embeddedUnit: +((windowMetrics().windowWidth || 390) * 638 / 75000).toFixed(3),
    drinksCount,
    foodCount,
    scene: 'shop',
    detailScene: 'owned',
    isDetail: false,
    walletMounted: false,
    walletActive: false,
    detailMounted: false,
    detailActive: false,
    detailSwapClass: '',
    detailScrollTop: 0,
    shopScrollTop: 0,
    navTitle: '积分商城',
    group: 'drinks',
    tab: 'active',
    shopPanes: [],
    walletPanes: [],
    shopCollapseFood: true,
    walletCollapseInactive: true,
    walletPulse: false,
    collectHint: false,
    collectHintLeaving: false,
    hasAnyVoucher: false,
    heldPoints: 0,
    debtPoints: 0,
    expiryNote: '',
    expiryBuckets: [],
    expiresDate: '',
    rulesOpen: false,
    uiLocked: false,
    restTear,
    shopTear: restTear,
    tearingKey: '',
    detachedKey: '',
    stubModal: { active: false, phase: '' },
    tear: restTear
  },
  observers: {
    lang(lang) {
      const nextExpiry = typeof demo.nextExpiry === 'function' ? demo.nextExpiry() : null;
      this.setData({
        navTitle: titleFor(this.data.scene, this.data.state, lang, this.properties.sheet || this.properties.embedded),
        expiryNote: formatExpiryNote(lang, nextExpiry)
      });
    },
    initialScene(val) {
      if (!this.properties.sheet && !this.properties.embedded && val === 'wallet' && this._timers && this.data.scene === 'shop') {
        this.display('wallet', { tab: 'active' }, true, true);
      }
    }
  },
  lifetimes: {
    attached() {
      this._timers = new Set();
      this._swapFlip = false;
      const startScene = (this.properties.sheet || this.properties.embedded) ? 'wallet' : (this.properties.initialScene === 'wallet' ? 'wallet' : 'shop');
      this.display(startScene, {}, true, true);
      if (this.properties.sheet) {
        setSheetVisibility(this, true);
      }
      walletStore.syncFromServer().then(synced => {
        if (synced && this._timers && this._timers.size >= 0) {
          this.display(this.data.scene, {}, true, true);
        }
      });
    },
    ready() {
      if (!this.properties.sheet && !this.properties.embedded) {
        this.createSelectorQuery().select('#ledger-wallet-btn').boundingClientRect(rect => {
          if (rect && rect.width > 0) {
            this._restingPocket = {
              x: rect.left + rect.width * 0.5,
              y: rect.top + rect.height * 0.5
            };
          }
        }).exec();
      }
    },
    detached() {
      clearSheetVisibility(this);
      clearTimeout(this.closeTimer);
      clearTimeout(this.finishTimer);
      clearTimeout(this.returnTimer);
      this._clearTimers();
    }
  },
  methods: {
    stop() {},
    refreshBalance() {
      walletStore.syncFromServer().then(synced => {
        if (synced && this._timers) {
          this.display(this.data.scene, {}, true, true);
        }
      });
    },
    onHostShow() {
      this.display(this.data.scene, {}, true, true);
      this.refreshBalance();
    },
    _requireAuthForRedeem() {
      if (typeof walletStore.hasAuthToken === 'function' && walletStore.hasAuthToken()) return true;
      const en = this.properties.lang === 'en';
      if (typeof wx !== 'undefined' && typeof wx.showModal === 'function') {
        wx.showModal({
          title: en ? 'Sign in required' : '请先登录',
          content: en ? 'Sign in to view your points and redeem vouchers.' : '登录后才可查看真实积分并兑换礼券。',
          confirmText: en ? 'Sign in' : '去登录',
          cancelText: en ? 'Not now' : '暂不',
          confirmColor: '#902826',
          success: res => {
            if (res && res.confirm && typeof wx.navigateTo === 'function') {
              wx.navigateTo({ url: '/pages/login/login?next=' + encodeURIComponent('/packages/rewards/pages/shop/index') });
            }
          }
        });
      }
      return false;
    },
    syncWallet() {
      if (!this.properties.embedded) return;
      const sig = demo.owned.map(v => v.n + ':' + v.state).join(',');
      if (sig === this._lastWalletSig && this.data.scene === 'wallet' && this.data.tab === 'active') return;
      this._lastWalletSig = sig;
      this.display('wallet', { tab: 'active' }, true, true);
    },
    _later(fn, ms) {
      const id = setTimeout(() => {
        if (this._timers) this._timers.delete(id);
        fn();
      }, ms);
      if (this._timers) this._timers.add(id);
      return id;
    },
    _clearTimers() {
      if (!this._timers) return;
      for (const id of this._timers) clearTimeout(id);
      this._timers.clear();
    },
    display(scene, update = {}, refreshLists = false, instant = false) {
      clearTimeout(this.finishTimer);
      clearTimeout(this.returnTimer);
      clearTimeout(this._walletUnmountTimer);
      clearTimeout(this._detailUnmountTimer);
      clearTimeout(this._layerUnlockTimer);
      this.drag = null;
      this.hapticHalf = false;

      const prevScene = this.data.scene;
      const prevDetail = this.data.isDetail;
      const isDetail = scene !== 'shop' && scene !== 'wallet';
      const nextGroup = update.group || this.data.group;
      const nextTab = update.tab || this.data.tab;
      const {recordId} = {...this.data, ...update};
      const record = demo.owned.find(v => v.n === recordId);
      const product = record ? byId(record.id) : null;
      const design = record ? record.design : '';
      const balance = demo.balance();
      const heldPoints = typeof demo.heldPoints === 'function' ? demo.heldPoints() : 0;
      const debtPoints = typeof demo.debtPoints === 'function' ? demo.debtPoints() : 0;
      const nextExpiry = typeof demo.nextExpiry === 'function' ? demo.nextExpiry() : null;
      const expiryBuckets = typeof demo.expiryBuckets === 'function' ? demo.expiryBuckets() : [];
      const activeCount = demo.owned.filter(v => v.state === 'active').length;
      const usedCount = demo.owned.length - activeCount;
      const state = record ? record.state : '';

      const compact = !!(this.properties.sheet || this.properties.embedded);
      const enteringWalletFresh = !compact && scene === 'wallet' && !this.data.walletMounted;
      const enteringDetailFresh = isDetail && !this.data.detailMounted;
      const sceneChanged = !instant && prevScene !== scene;

      const next = {
        ...update,
        scene,
        isDetail,
        navTitle: titleFor(scene, state, this.properties.lang, compact),
        balance,
        heldPoints,
        debtPoints,
        expiryNote: formatExpiryNote(this.properties.lang, nextExpiry),
        expiryBuckets,
        expiresDate: record ? (record.expiresDate || '') : '',
        activeCount,
        usedCount,
        hasAnyVoucher: demo.owned.length > 0,
        tear: restTear
      };

      if (compact) {
        next.walletMounted = true;
        next.walletActive = scene === 'wallet';
      } else if (scene === 'wallet') {
        next.walletMounted = true;
        next.walletActive = instant || !enteringWalletFresh;
      } else if (this.data.walletMounted) {
        next.walletActive = false;
      }

      if (isDetail) {
        next.detailMounted = true;
        next.detailActive = instant || !enteringDetailFresh;
        next.detailScene = scene;
        next.product = product;
        next.design = design;
        next.state = state;
        next.detailScrollTop = 0;
        if (prevDetail && prevScene !== scene && !enteringDetailFresh) {
          this._swapFlip = !this._swapFlip;
          next.detailSwapClass = this._swapFlip ? 'rw-swap-a' : 'rw-swap-b';
        } else {
          next.detailSwapClass = '';
        }
      } else if (this.data.detailMounted) {
        next.detailActive = false;
      }

      if (refreshLists || !this.data.shopPanes.length) {
        if (!compact) next.shopPanes = buildShopPanes();
      }
      if (refreshLists || !this.data.walletPanes.length || scene === 'wallet') {
        next.walletPanes = buildWalletPanes();
      }

      if (sceneChanged) {
        next.uiLocked = true;
      }

      this.setData(next);

      if (enteringWalletFresh && !instant) {
        this._later(() => {
          if (this.data.scene === 'wallet') this.setData({ walletActive: true });
        }, 24);
      }
      if (enteringDetailFresh && !instant) {
        this._later(() => {
          if (this.data.isDetail) this.setData({ detailActive: true });
        }, 24);
      }
      if (!compact && scene === 'shop' && this.data.walletMounted) {
        this._walletUnmountTimer = this._later(() => {
          if (this.data.scene === 'shop') this.setData({ walletMounted: false });
        }, 460);
      }
      if (!isDetail && this.data.detailMounted) {
        this._detailUnmountTimer = this._later(() => {
          if (!this.data.isDetail) this.setData({ detailMounted: false });
        }, 460);
      }
      if (sceneChanged) {
        this._layerUnlockTimer = this._later(() => {
          this.setData({ uiLocked: false });
        }, 450);
      }
    },
    category(e) {
      if (this.data.uiLocked || this.data.stubModal.active) return;
      const group = e.currentTarget.dataset.id;
      if (!group || group === this.data.group) return;
      haptic('light');
      clearTimeout(this._shopCollapseTimer);
      if (group === 'food') {
        this.setData({ group, shopCollapseFood: false });
      } else {
        this.setData({ group, shopCollapseFood: false });
        this._shopCollapseTimer = this._later(() => {
          if (this.data.group === 'drinks') this.setData({ shopCollapseFood: true });
        }, 390);
      }
    },
    tab(e) {
      if (this.data.uiLocked) return;
      const tab = e.currentTarget.dataset.id;
      if (!tab || tab === this.data.tab) return;
      haptic('light');
      clearTimeout(this._walletCollapseTimer);
      this.setData({ tab, walletCollapseInactive: false });
      this._walletCollapseTimer = this._later(() => {
        this.setData({ walletCollapseInactive: true });
      }, 390);
    },
    open(e) {
      if (this.data.uiLocked) return;
      const key = e.currentTarget.dataset.key;
      if (this.data.scene === 'shop') {
        this._openShopStub(key);
      } else {
        this.display('owned', {recordId: Number(key)});
      }
    },
    _openShopStub(key) {
      if (this.data.stubModal.active) return;
      if (!this._requireAuthForRedeem()) return;
      const debt = typeof demo.debtPoints === 'function' ? demo.debtPoints() : 0;
      if (debt > 0) {
        if (typeof wx !== 'undefined' && typeof wx.showToast === 'function') {
          wx.showToast({
            title: this.properties.lang === 'en'
              ? ('Clear ' + debt + ' pts refund debt first')
              : ('当前有 ' + debt + ' 待补扣积分，补齐后可兑换'),
            icon: 'none'
          });
        }
        return;
      }
      const product = byId(key);
      if (!product) return;
      const design = demo.decks[key][0];
      const canRedeem = demo.balance() >= product.ticket.points;

      this.setData({
        uiLocked: true,
        tearingKey: key,
        detachedKey: '',
        shopTear: restTear
      });

      this.createSelectorQuery().select('#voucher-box-' + key).boundingClientRect(rect => {
        const { windowWidth, windowHeight } = windowMetrics();
        const box = rect && rect.width > 0 ? rect : {
          left: 16,
          top: Math.round(windowHeight * 0.36),
          width: windowWidth - 32,
          height: (windowWidth - 32) * 0.4347826
        };
        const stubLeft = box.left + box.width * 0.72;
        const stubTop = box.top;
        const stubWidth = box.width * 0.28;
        const stubHeight = box.height;

        const targetW = Math.round(Math.max(268, Math.min(296, windowWidth * 0.76, windowHeight * 0.64 * 0.644)));
        const targetH = Math.round(targetW / 0.644);
        const targetLeft = Math.round((windowWidth - targetW) / 2);
        const targetTop = Math.round((windowHeight - targetH) / 2 + 8);

        const sepLeft = stubLeft + stubWidth * 0.09;
        const sepTop = stubTop + stubHeight * 0.03;
        const startScale = stubWidth / targetW;
        const dx = (sepLeft + stubWidth / 2) - (targetLeft + targetW / 2);
        const dy = (sepTop + stubHeight / 2) - (targetTop + targetH / 2);
        const originTransform = 'translate3d(' + dx.toFixed(1) + 'px,' + dy.toFixed(1) + 'px,0) scale(' + startScale.toFixed(4) + ') rotate(5deg)';
        this._stubOrigin = { key, originTransform };

        // Step 1: Slowly tear down the right stub along the perforation (~390ms).
        const steps = 12;
        const stepMs = 32;
        for (let i = 1; i <= steps; i++) {
          this._later(() => {
            const t = i / steps;
            const eased = t < 0.5 ? 2 * t * t : 1 - Math.pow(-2 * t + 2, 2) / 2;
            if (i === 6) haptic('light');
            this.setData({ shopTear: paper.frame(i === steps ? 1 : eased) });
          }, i * stepMs);
        }

        // Step 2: Detach the right stub and float + enlarge it smoothly to screen center (~540ms).
        const detachAt = steps * stepMs + 28;
        this._later(() => {
          this.setData({
            detachedKey: key,
            stubModal: {
              active: true,
              phase: 'flying-in',
              animating: false,
              scrimIn: false,
              focused: false,
              redeeming: false,
              canRedeem,
              product,
              design,
              left: targetLeft,
              top: targetTop,
              width: targetW,
              unit: Number((targetW / 28).toFixed(3)),
              transform: originTransform
            }
          });
        }, detachAt);

        this._later(() => {
          this.setData({
            'stubModal.animating': true,
            'stubModal.scrimIn': true,
            'stubModal.transform': 'translate3d(0px,0px,0) scale(1) rotate(0deg)'
          });
        }, detachAt + 34);

        this._later(() => {
          this.setData({ 'stubModal.focused': true });
        }, detachAt + 270);

        this._later(() => {
          this.setData({
            'stubModal.phase': 'focused',
            uiLocked: false
          });
        }, detachAt + 580);
      }).exec();
    },
    onStubCancel() {
      if (this.data.uiLocked || !this.data.stubModal.active || this.data.stubModal.phase !== 'focused') return;
      haptic('light');
      const originTransform = this._stubOrigin ? this._stubOrigin.originTransform : 'translate3d(0px,0px,0) scale(.34) rotate(5deg)';

      // Reverse animation: hide buttons, un-blur background, glide stub back to original ticket, then bond shut.
      this.setData({
        uiLocked: true,
        'stubModal.phase': 'flying-out',
        'stubModal.focused': false,
        'stubModal.scrimIn': false,
        'stubModal.animating': true,
        'stubModal.transform': originTransform
      });

      this._later(() => {
        this.setData({
          detachedKey: '',
          stubModal: { active: false, phase: '' }
        });
        const steps = 8;
        const stepMs = 28;
        for (let i = 1; i <= steps; i++) {
          this._later(() => {
            const p = 1 - i / steps;
            if (i < steps) {
              this.setData({ shopTear: paper.frame(p * p) });
            } else {
              this.setData({
                tearingKey: '',
                shopTear: restTear,
                uiLocked: false
              });
            }
          }, i * stepMs);
        }
      }, 540);
    },
    onStubConfirm() {
      if (this.data.uiLocked || !this.data.stubModal.active || this.data.stubModal.phase !== 'focused') return;
      if (!this._requireAuthForRedeem()) {
        this.setData({ 'stubModal.active': false, 'stubModal.focused': false });
        return;
      }
      const key = this.data.stubModal.product && this.data.stubModal.product.id;
      const product = byId(key);
      if (!product || demo.balance() < product.ticket.points) return;

      const record = walletStore.redeemWithServer(key);
      if (!record) return;
      haptic('light');

      this.setData({
        uiLocked: true,
        'stubModal.phase': 'collecting',
        'stubModal.focused': false
      });

      const q = this.createSelectorQuery();
      q.select('#ledger-wallet-btn').boundingClientRect();
      q.select('#shop-scroll').boundingClientRect();
      q.exec(res => {
        const btnRect = res && res[0];
        const stageRect = res && res[1];
        const { windowWidth } = windowMetrics();
        const stageTop = stageRect && stageRect.top ? stageRect.top : (this.data.navTop + this.data.navHeight);
        const btnVisible = btnRect && btnRect.width > 0 && btnRect.top >= stageTop - 4;

        let pocketX, pocketY;
        const flyUpdate = {
          'stubModal.scrimIn': false,
          'stubModal.animating': false,
          'stubModal.collecting': true
        };

        if (btnVisible) {
          pocketX = btnRect.left + btnRect.width * 0.5;
          pocketY = btnRect.top + btnRect.height * 0.5;
        } else {
          const fallback = this._restingPocket || { x: windowWidth - 78, y: stageTop + 50 };
          pocketX = fallback.x;
          pocketY = fallback.y;
          flyUpdate.shopScrollTop = this.data.shopScrollTop === 0 ? 0.1 : 0;
        }

        const curCenterX = this.data.stubModal.left + this.data.stubModal.width * 0.5;
        const curCenterY = this.data.stubModal.top + (this.data.stubModal.width / 0.644) * 0.5;
        const dx = pocketX - curCenterX;
        const dy = pocketY - curCenterY;
        flyUpdate['stubModal.transform'] = 'translate3d(' + dx.toFixed(1) + 'px,' + dy.toFixed(1) + 'px,0) scale(0.13) rotate(7deg)';

        this.setData(flyUpdate);

        // When the shrunk ticket slips into "我的券包", pulse the pocket badge, update balance/deck, and breathe in the subtle bottom whisper.
        this._later(() => {
          haptic('medium');
          const activeCount = demo.owned.filter(v => v.state === 'active').length;
          const usedCount = demo.owned.length - activeCount;
          clearTimeout(this._whisperHoldTimer);
          clearTimeout(this._whisperClearTimer);

          this.setData({
            balance: demo.balance(),
            heldPoints: typeof demo.heldPoints === 'function' ? demo.heldPoints() : 0,
            activeCount,
            usedCount,
            hasAnyVoucher: true,
            shopPanes: buildShopPanes(),
            walletPanes: buildWalletPanes(),
            tearingKey: '',
            detachedKey: '',
            shopTear: restTear,
            walletPulse: true,
            collectHint: true,
            collectHintLeaving: false
          });

          this._whisperHoldTimer = this._later(() => {
            this.setData({ collectHintLeaving: true });
            this._whisperClearTimer = this._later(() => {
              this.setData({ collectHint: false, collectHintLeaving: false });
            }, 540);
          }, 1450);
        }, 450);

        this._later(() => {
          this.setData({
            stubModal: { active: false, phase: '' },
            walletPulse: false,
            uiLocked: false
          });
        }, 600);
      });
    },
    shop() {
      if (this.data.uiLocked) return;
      if (this.properties.sheet) this.dismiss('shop');
      else this.display('shop');
    },
    wallet() {
      if (this.data.uiLocked || this.data.stubModal.active) return;
      this.display('wallet', {tab: 'active'});
    },
    cancel() { if (!this.data.uiLocked) this.display('cancel'); },
    keep() { if (!this.data.uiLocked) this.display('owned'); },
    release() {
      if (this.data.uiLocked) return;
      walletStore.cancelWithServer(this.data.recordId).then(() => {
        this.display('wallet', {tab: 'active'}, true);
      }).catch(() => {});
    },
    handover() { if (!this.data.uiLocked) this.display('tear'); },
    useNow() {
      if (this.data.uiLocked || this.data.detailScene !== 'owned' || this.data.state !== 'active') return;
      const record = demo.owned.find(v => v.n === this.data.recordId);
      const product = record && byId(record.id);
      if (!record || !product) return;

      this.setData({ uiLocked: true, tear: restTear });
      haptic('light');

      // Automatically play rightward stub tear-off animation, then jump to the product's flavor card on the Menu tab.
      const steps = 15;
      const stepMs = 34;
      for (let i = 1; i <= steps; i++) {
        this._later(() => {
          const t = i / steps;
          const eased = t < 0.5 ? 2 * t * t : 1 - Math.pow(-2 * t + 2, 2) / 2;
          if (i === 8) haptic('light');
          if (i === steps) haptic('medium');
          this.setData({ tear: paper.frame(i === steps ? 1 : eased) });
        }, i * stepMs);
      }

      this._later(() => {
        // Keep voucher in active state until checkout confirms & settles on POS;
        // record redemptionNo for automatic deduction in cart-checkout.
        walletStore.requestUseInMenu(product.id, record.redemptionNo);
        if (this.properties.embedded) {
          this.setData({ uiLocked: false });
          this.triggerEvent('usevoucher', { productId: product.id });
        } else if (this.properties.sheet) {
          setSheetVisibility(this, false);
          this.triggerEvent('close');
          this._later(() => {
            tabNavigation.switchTab({ url: '/pages/menu/menu' });
          }, 120);
        } else {
          this.setData({ uiLocked: false });
          try { require('../../../utils/takeaway-cart').exit(); } catch (_) {}
          tabNavigation.switchTab({ url: '/pages/menu/menu' });
        }
      }, steps * stepMs + 220);
    },
    startPull(e) {
      if (this.data.uiLocked || this.data.tear.torn) return;
      const point = e.touches[0], { windowWidth } = windowMetrics();
      clearTimeout(this.returnTimer);
      this.hapticHalf = this.data.tear.progress >= 0.5;
      this.drag = {from: this.data.tear.progress, x: point.clientX, y: point.clientY, distance: paper.travel(windowWidth * .84, windowWidth - point.clientX)};
    },
    pull(e) {
      if (!this.drag) return;
      const point = e.changedTouches[0], dx = point.clientX - this.drag.x, dy = Math.abs(point.clientY - this.drag.y);
      const progress = Math.min(1, this.drag.from + Math.max(0, (dx - Math.max(0, dy - Math.abs(dx)) * .7 - 3) / (this.drag.distance - 3)));
      if (progress >= 0.5 && !this.hapticHalf) {
        this.hapticHalf = true;
        haptic('light');
      }
      this.setData({tear: paper.frame(progress)});
      if (progress === 1) {
        this.drag = null;
        haptic('medium');
        demo.owned.find(v => v.n === this.data.recordId).state = 'used';
        this.finishTimer = setTimeout(() => this.display('owned', {tab: 'used'}, true), 300);
      }
    },
    endPull(e) { this.pull(e); this.resetPull(); },
    resetPull() {
      if (!this.drag) return;
      this.drag = null;
      const from = this.data.tear.progress, start = Date.now();
      const settle = () => {
        const t = Math.min(1, (Date.now() - start) / 180);
        this.setData({tear: paper.frame(from * (1 - t) ** 3)});
        if (t < 1) this.returnTimer = setTimeout(settle, 16);
      };
      if (from) settle();
    },
    dismiss(event) {
      if (this.closeTimer) return;
      setSheetVisibility(this, false);
      this._later(() => this.triggerEvent('closing'), 180);
      this.closeTimer = setTimeout(() => this.triggerEvent(event), 480);
    },
    openRules() {
      if (this.data.uiLocked || this.data.stubModal.active) return;
      haptic('light');
      this.setData({ rulesOpen: true });
    },
    closeRules() {
      this.setData({ rulesOpen: false });
    },
    close() { this.dismiss('close'); },
    back() {
      if (this.data.rulesOpen) { this.closeRules(); return; }
      if (this.data.uiLocked) return;
      if (this.data.stubModal.active) {
        if (this.data.stubModal.phase === 'focused') this.onStubCancel();
        return;
      }
      if (this.data.scene === 'tear' || this.data.scene === 'cancel') this.keep();
      else if (this.data.scene === 'success') this.shop();
      else if (this.data.scene === 'owned') this.display('wallet', {tab: this.data.state === 'used' ? 'used' : 'active'});
      else this.shop();
    },
    navBack() {
      if (this.data.rulesOpen) { this.closeRules(); return; }
      if (this.data.uiLocked) return;
      if (this.data.stubModal.active) {
        if (this.data.stubModal.phase === 'focused') this.onStubCancel();
        return;
      }
      if (this.data.scene === 'shop') {
        wx.navigateBack({
          fail() { wx.reLaunch({ url: '/pages/lounge/lounge' }); }
        });
        return;
      }
      if (this.data.scene === 'wallet' || this.data.scene === 'success') {
        this.display('shop');
        return;
      }
      this.back();
    }
  }
});
