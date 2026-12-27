const tabNavigation = require('../../utils/tab-navigation');
const app = getApp();
const {parse:parseTableCode}=require('../../utils/table-code');
const config=require('../../config');
const { t: tt } = require('../../utils/i18n');

Page(require('../../utils/page-motion').withMotion({
  _setView(patch, done) { this.setData(require('../../utils/display-language').view(patch, this.data.lang, this.data.displayCopy), done); },
  data: { showLanding:false, showRecovery:false, afterCheckout:false, table: null, notice: '', controlledReady:false, entryRenewable:false, entryRetryable:false, entryLoginRequired:false, entryBusy:false, hasDiningCode:false, openRetryable:false, openResendable:false, openAvailabilityRetryable:false, openTableNumber:'', openState:'', menuRetryable:false, openPollingPaused:false, codeTableNumber:'', tableLabelBusy:false, tableLabelError:false },

  onLoad(options={}) {
    this._setView({showRecovery:options.after==='checkout',afterCheckout:options.after==='checkout'});
    require('../../utils/i18n').applyI18n(this);
    this._scanGeneration=0;
    this._afterCheckout=options.after==='checkout';
    this._packing=this._afterCheckout && options.packing==='1';
    this._autoLogin=true;
    const tableKeys=['scene','i','t','table'].filter(key=>options && options[key]!==undefined);
    // Table-code deep links land on Home; camera and checkout keep their flow.
    this._landingTab=tableKeys.length && !this._afterCheckout && options.landing!=='menu'?'home':'menu';
    if(this._landingTab==='home' && options.resume!=='1')app.globalData.teamNoticePending=true;
    this._setView({showLanding:!tableKeys.length && options.camera!=='1' && !this._afterCheckout});
    if (tableKeys.length) return this._acceptCode(tableKeys.map(key=>key+'='+encodeURIComponent(options[key])).join('&'),{fresh:options.resume!=='1'});
    if(config.FORMAL_CHECKOUT && this._afterCheckout) {
      const hint=require('../../utils/scanned-table').current();
      if(hint)return this._acceptCode('i='+hint.tableId,{fresh:false});
    }
    this._openCameraOnReady=options.camera==='1';
    if (config.FORMAL_CHECKOUT) { this._clearConfirmedTable();return; }
    const t = app.globalData.table;
    if (t) this._setView({ table: t });
  },
  onReady() {
    if(this._openCameraOnReady){this._openCameraOnReady=false;this.onScan();}
  },
  onShow() {
    this._openingVisible=true;
    // Native camera success may arrive before this page becomes visible again.
    // Consume it once, and never resume an older scan while the camera is open.
    const cameraResult=this._pendingCameraResult;this._pendingCameraResult=null;
    if(cameraResult && cameraResult.generation===this._scanGeneration)return this._acceptCode(cameraResult.raw);
    if(this._cameraPending)return;
    if(this._scanFailed)return;
    if(this._pendingScanFailure && this._pendingScanFailure.generation!==this._scanGeneration)this._pendingScanFailure=null;
    if(this._pendingScanFailure) {
      if(this._entryScope && !this.data.codeTableNumber && !this.data.tableLabelBusy)this.onRetryTableLabel();
      return this._failScan(this._pendingScanFailure.message);
    }
    if(this._loginNavigating && this._loginWasHidden){this._loginNavigating=false;return this._failScan('登录尚未完成，请先登录再扫码。');}
    if(this._menuTransition)return;
    if(this._entryScope && !this.data.codeTableNumber && !this.data.tableLabelBusy)this.onRetryTableLabel();
    if(this._loginAfterLabel===this._scanGeneration)return this.onEntryLogin();
    if(this._entryScope && !this.data.entryBusy && this.data.openRetryable) {
      this._openingPollCount=0;
      return this.onRetryOpening();
    }
    // Admission can finish while hidden, before a durable request exists.
    // Report that paused/failed attempt instead of leaving an idle spinner or
    // automatically creating a new opening on return.
    if(this._entryScope && !this.data.entryBusy && this.data.openAvailabilityRetryable)this._finishScan(this._scanGeneration);
  },
  onHide() { if(this._loginNavigating)this._loginWasHidden=true;this._openingVisible=false;this._clearOpeningPoll(); },
  onUnload() { this._clearOpeningPoll();this._scanGeneration=(this._scanGeneration || 0)+1;wx.hideLoading(); },
  _clearOpeningPoll() {
    if(this._openingTimer!==undefined)clearTimeout(this._openingTimer);
    this._openingTimer=undefined;
  },
  _scheduleOpeningPoll(storeId,tableId,generation) {
    if(this._openingVisible===false)return;
    const count=this._openingPollCount || 0;
    if(count>=29) {
      this._setView({openPollingPaused:true,notice:'门店响应较慢，暂未确认开台结果。'});
      this._failScan(this.data.notice);return;
    }
    const token=require('../../utils/auth').getToken();
    const delay=count<12?800:count<18?1500:2000;
    this._openingPollCount=count+1;
    this._openingTimer=setTimeout(()=>{
      this._openingTimer=undefined;
      if(generation!==this._scanGeneration || this._openingVisible===false || this.data.entryBusy || token!==require('../../utils/auth').getToken())return;
      return this._queryOpening(storeId,tableId,generation);
    },delay);
  },
  _acceptCode(raw,{fresh=true}={}) {
    this._pendingCameraResult=null;
    this._scanFailed=false;this._loginNavigating=false;this._loginWasHidden=false;this._loginAfterLabel=null;
    this._pendingScanFailure=null;this._scanAccessDenied=false;
    this._setView({showLanding:false,showRecovery:!!this._afterCheckout});
    this._clearOpeningPoll();this._openingPollCount=0;
    this._menuTransition=null;this._openingIssue='';
    this._controlled=null;this._setView({controlledReady:false});
    const generation=this._scanGeneration=(this._scanGeneration || 0)+1;
    this._freshScanGeneration=fresh?generation:null;
    this._labelFreshGeneration=fresh?generation:null;
    this._entryScope=null;this._setView({hasDiningCode:false,entryRenewable:false,entryRetryable:false,entryLoginRequired:false,entryBusy:false,openRetryable:false,openResendable:false,openAvailabilityRetryable:false,openTableNumber:'',openState:'',menuRetryable:false,notice:'',codeTableNumber:'',tableLabelBusy:false,tableLabelError:false});
    wx.hideLoading();
    const code=parseTableCode(raw);
    if(config.FORMAL_CHECKOUT){
      this._clearConfirmedTable();
      const scanned=require('../../utils/scanned-table'),previous=scanned.current();
      // Resuming verification is not a new scan and must not erase its table.
      // A different/invalid code must never inherit the previous table instead.
      if(!code || !previous || code.tableId!==previous.tableId)scanned.clear();
    }
    if (!code) { this._failScan('无法识别此桌码，请使用门店桌台上的二维码。');return; }
    if (config.FORMAL_CHECKOUT) {
      this._clearConfirmedTable();
      this._setView({showRecovery:true,table:null,notice:'桌台轮次尚未核实。请联系服务人员确认，当前可先浏览菜单。'});
      const storeId=app.globalData.store && app.globalData.store.id || config.FORMAL_STORE_ID;
      if (code.tableId && storeId) {
        this._setView({notice:'正在识别桌码，准备菜单…'});
        const label=this._loadTableLabel(storeId,code.tableId,generation);
        return Promise.all([label,this._registerEntry(storeId,code.tableId,generation)]).then(()=>{
          // A label alone never grants a table. A saved queued opening may
          // hand off GET-only polling to the menu while the customer browses.
          if(generation===this._scanGeneration && !this._menuTransition)this._setView({showRecovery:true});
        });
      }
      this._failScan('此桌码无法核实当前桌台，请联系店员核对二维码。');
      return;
    }
    if(code.tableId) return this._resolveTableById(code.tableId,generation);
    this._toTable({id:code.tableNumber,label:tt('table_label',{n:code.tableNumber})});
  },

  _failScan(message) {
    if(this._scanFailed)return;
    const failure=this._pendingScanFailure && this._pendingScanFailure.generation===this._scanGeneration ? this._pendingScanFailure : {generation:this._scanGeneration,message};
    this._pendingScanFailure=failure;
    if(this._openingVisible===false)return;
    const label=this._labelFlight;
    if(label && label.generation===this._scanGeneration) {
      return label.promise.then(()=>{
        if(label.generation===this._scanGeneration && this._pendingScanFailure===failure)this._failScan(message);
      });
    }
    this._scanFailed=true;this._clearOpeningPoll();
    this._pendingScanFailure=null;
    this._scanGeneration=(this._scanGeneration || 0)+1;
    this._menuTransition=null;this._controlled=null;this._entryScope=null;
    this._clearConfirmedTable();
    this._setView({entryBusy:false,controlledReady:false,showRecovery:false,showLanding:false});
    wx.hideLoading();
    require('../../utils/scan-failure').home(message || '暂时无法连接门店服务。',this._scanAccessDenied?{accountDenied:true}:{});
  },
  _entryError(error,fallback) {
    const code=error && (error.code || error.data && error.data.detail);
    if(['FORMAL_MEMBER_NOT_ALLOWED','SHARED_TABLE_MEMBER_NOT_ALLOWED'].includes(code)) {
      this._scanAccessDenied=true;
      return '当前账号尚未加入本桌测试，请联系门店接入后再扫码。';
    }
    return error && error.userMessage || fallback;
  },
  _resumeThroughLogin(error,generation) {
    // Startup session verification may clear the expired token before the table response arrives.
    if(!error || !(error.needLogin || (error.sessionChanged && !require('../../utils/auth').isLoggedIn())))return false;
    this._loginAfterLabel=generation;
    this._setView({entryLoginRequired:true,notice:'请先登录，再核对本次扫码桌台。'});
    return true;
  },
  _finishScan(generation) {
    if(generation!==this._scanGeneration || this._menuTransition || this._loginNavigating || this._openingVisible===false)return;
    if(this._loginAfterLabel===generation)return this.onEntryLogin();
    if(['queued','executing'].includes(this.data.openState) && !this.data.openPollingPaused)return;
    this._failScan(this.data.notice);
  },

  _loadTableLabel(storeId,tableId,generation) {
    const flight={generation};this._labelFlight=flight;
    flight.promise=this._readTableLabel(storeId,tableId,generation).finally(()=>{
      if(this._labelFlight===flight)this._labelFlight=null;
    });
    return flight.promise;
  },
  async _readTableLabel(storeId,tableId,generation) {
    this._setView({tableLabelBusy:true,tableLabelError:false});
    try {
      const label=await require('../../api/table-label').read(storeId,tableId);
      if(generation!==this._scanGeneration || this._openingVisible===false || this._menuTransition)return;
      // A public display label grants no entry, round, opening or payment rights.
      this._setView({codeTableNumber:label.tableNumber});
      require('../../utils/scanned-table').remember(storeId,tableId,label.tableNumber,{fresh:this._labelFreshGeneration===generation});
    } catch (_) {
      if(generation===this._scanGeneration && this._openingVisible!==false)this._setView({tableLabelError:true});
    } finally {
      if(generation===this._scanGeneration)this._setView({tableLabelBusy:false});
    }
  },
  onRetryTableLabel() {
    if(!this._entryScope || this.data.tableLabelBusy)return;
    const {storeId,tableId}=this._entryScope;
    const generation=this._scanGeneration;
    return this._loadTableLabel(storeId,tableId,generation);
  },

  _clearConfirmedTable() {
    require('../../api/dining-entry').clearCurrentTable();
    app.globalData.table=null;app.globalData.entry='';
    this._setView({table:null});
  },
  _rememberConfirmedTable(entry) {
    const table=require('../../api/dining-entry').rememberCurrentTable(entry);
    if(table){
      table.label=tt('table_label',{n:table.id});
      require('../../utils/scanned-table').remember(table.storeId,table.tableId,table.id,{fresh:this._labelFreshGeneration===this._scanGeneration});
    }
    app.globalData.table=table;app.globalData.entry=table?'table':'';
    this._setView({table});
  },

  async _registerEntry(storeId,tableId,generation,renew=false) {
    this._clearConfirmedTable();
    this._controlled=null;this._setView({controlledReady:false});
    this._entryScope={storeId,tableId};this._setView({hasDiningCode:true});
    if (!require('../../utils/auth').isLoggedIn()) {
      this._setView({notice:'请先登录，再核对本次扫码桌台。',entryLoginRequired:true,entryRetryable:false,entryBusy:false});
      if(this._autoLogin){this._autoLogin=false;this.onEntryLogin();}
      return;
    }
    const opening=require('../../api/dining-open');
    try {
      if(opening.saved(storeId,tableId) || opening.enabled())return this._prepareOpening(storeId,tableId,generation);
    } catch(e) {
      this._failScan(e.userMessage || '原开台记录无法读取，请联系服务人员');return;
    }
    this._setView({notice:'正在核对本人桌台关联，请稍候…',entryRenewable:false,entryRetryable:false,entryLoginRequired:false,entryBusy:true});
    try {
      const entry=await require('../../api/dining-entry').enter(storeId,tableId,{renew});
      if (generation!==this._scanGeneration) return;
      this._setView({openTableNumber:entry.table_number || ''});
      const pending=entry.status==='awaiting_pos_confirmation';
      this._entryScope={storeId,tableId};
      this._setView({entryRetryable:true,entryRenewable:entry.can_renew===true,notice:pending ? '已保存本次扫码关联，门店尚未确认桌台，暂不能提交堂食订单。可先浏览菜单。' : '本次桌台关联已失效或桌次已变化，请核对当前桌号后重新关联，暂不能提交堂食订单。'});
      if(entry.status==='pos_table_confirmed') {
        this._rememberConfirmedTable(entry);
        this._setView({notice:'门店桌次已确认，正在核对本次测试范围。'});
        this._enterConfirmedMenu(generation);
        await this._checkControlled(storeId,tableId,generation);
      }
    } catch(e) {
      if (generation!==this._scanGeneration) return;
      if(this._menuTransition)return;
      if(this._resumeThroughLogin(e,generation))return;
      const loggedIn=require('../../utils/auth').isLoggedIn();
      this._setView({entryRetryable:loggedIn,entryLoginRequired:!loggedIn,notice:this._entryError(e,'扫码关联结果待确认，请查询原记录。当前可先浏览菜单。')});
    } finally { if (generation===this._scanGeneration) {this._setView({entryBusy:false});this._finishScan(generation);} }
  },

  async _checkControlled(storeId,tableId,generation) {
    const controlled=require('../../api/controlled-test'),gate=await controlled.available();
    if(generation!==this._scanGeneration)return;
    if(gate.scope.store_id!==storeId || gate.scope.table_id!==tableId)throw {userMessage:'当前桌码不属于本次测试范围'};
    await controlled.entry(gate);
    if(generation!==this._scanGeneration)return;
    this._controlled=gate.scope;
    this._setView({controlledReady:true,...(this._menuTransition?{}:{notice:'本次测试桌台已核对，可继续查看指定商品与应付金额。'})});
  },

  _enterConfirmedMenu(generation) {
    if(generation!==this._scanGeneration || this._openingVisible===false || this._menuTransition)return;
    const s=this._entryScope,shown=this.data.table,table=require('../../api/dining-entry').currentTable();
    if(!s || !shown || !table || table.storeId!==s.storeId || table.tableId!==s.tableId ||
       table.entryId!==shown.entryId || table.roundId!==shown.roundId)return;
    const transition=this._menuTransition={generation};
    this._pendingScanFailure=null;
    this._clearOpeningPoll();
    this._setView({menuRetryable:false,notice:table.id+' 桌已确认，正在进入'+(this._landingTab==='home'?'首页':'本桌菜单')+'…'});
    app.globalData.playIntro=false;
    const navigate=this._afterCheckout?options=>wx.redirectTo(options):options=>tabNavigation.switchTab(options);
    const url=this._afterCheckout?'/pages/checkout-formal/checkout-formal?from_cart=1&table_id='+s.tableId+(this._packing?'&packing=1':''):this._landingTab==='home'?'/pages/home/home':'/pages/menu/menu';
    navigate({url,fail:()=>{
      if(this._menuTransition!==transition || generation!==this._scanGeneration)return;
      this._setView({menuRetryable:true,notice:'桌台核对已完成，但菜单暂未打开。可重试进入，将先查询原桌次，不会另建开台申请。'});
      this._failScan('桌台已确认，但菜单暂未打开。');
    }});
  },
  _enterOpeningMenu(result,generation) {
    // Checkout recovery must still await the actual round/entry. Only ordinary
    // scanning can browse early, after the server acknowledged its durable ID.
    if(this._afterCheckout || generation!==this._scanGeneration || this._openingVisible===false || this._menuTransition ||
       !['queued','executing'].includes(result.status))return false;
    const s=this._entryScope;
    if(!s || result.store_id!==s.storeId || result.table_id!==s.tableId || !result.table_number)return false;
    const hint=require('../../utils/scanned-table').remember(s.storeId,s.tableId,result.table_number,{fresh:this._labelFreshGeneration===generation});
    if(!hint)return false;
    const handoff=require('../../utils/opening-menu-handoff');
    handoff.begin(hint,result.request_id,require('../../utils/auth').getToken());
    const transition=this._menuTransition={generation,pendingOpening:true};
    this._pendingScanFailure=null;
    this._clearOpeningPoll();app.globalData.playIntro=false;
    // Do not set globalData.table, adopt an entry, or request a payment here.
    // Home retains the handoff; the menu resumes GET-only polling when opened.
    tabNavigation.switchTab({url:this._landingTab==='home'?'/pages/home/home':'/pages/menu/menu',fail:()=>{
      if(this._menuTransition!==transition || generation!==this._scanGeneration)return;
      handoff.clear();this._failScan('菜单暂未打开，开台申请已保留。');
    }});
    return true;
  },
  onRetryMenu() {
    if(this.data.entryBusy || !this.data.menuRetryable)return;
    this._menuTransition=null;this._setView({menuRetryable:false});
    if(this.data.openRetryable)return this.onRetryOpening();
    return this.onRetryEntry();
  },

  async _prepareOpening(storeId,tableId,generation) {
    this._setView({entryRenewable:false,entryRetryable:false,entryLoginRequired:false,controlledReady:false,openAvailabilityRetryable:false});
    const opening=require('../../api/dining-open');
    this._setView({openRetryable:false,openResendable:false,openState:'',entryBusy:true,notice:'正在核对桌台与门店开台服务…'});
    try {
      if(config.SHARED_CART_CHECKOUT===true) {
        if(this._freshScanGeneration===generation && opening.saved(storeId,tableId)) {
          const recovered=await opening.recoverCurrent(storeId,tableId,
            ()=>generation===this._scanGeneration && this._openingVisible!==false);
          if(recovered) {
            const entry=await require('../../api/dining-entry').adoptOpening(recovered,
              ()=>generation===this._scanGeneration && this._openingVisible!==false);
            if(generation!==this._scanGeneration || this._openingVisible===false)return;
            this._rememberConfirmedTable(entry);
            this._setView({openTableNumber:entry.table_number,notice:'正在恢复本桌点单…'});
            this._enterConfirmedMenu(generation);return;
          }
        }
        const entry=await require('../../api/dining-entry').joinCurrent(storeId,tableId,{
          fresh:this._freshScanGeneration===generation,
          stillCurrent:()=>generation===this._scanGeneration && this._openingVisible!==false
        });
        if(generation!==this._scanGeneration)return;
        if(entry) {
          this._rememberConfirmedTable(entry);
          this._setView({openTableNumber:entry.table_number,notice:'本桌已开台，正在加入当前桌次…'});
          this._enterConfirmedMenu(generation);return;
        }
      }
      if(opening.saved(storeId,tableId)) {
        const fresh=this._freshScanGeneration===generation;this._freshScanGeneration=null;
        return await this._queryOpening(storeId,tableId,generation,fresh?'rescan':'query');
      }
      const scope=await opening.available(storeId,tableId,1);
      if(generation!==this._scanGeneration)return;
      if(this._openingVisible===false) {
        this._setView({openAvailabilityRetryable:true,notice:'已暂停开台申请。返回后可重新查询桌台，尚未提交新申请。'});return;
      }
      let people=1;
      if(scope.capacity>1) {
        const choices=Array.from({length:scope.capacity},(_,i)=>(i+1)+' 人');
        const selected=await new Promise(resolve=>wx.showActionSheet({
          alertText:'请选择用餐人数',itemList:choices,
          success:result=>resolve(result.tapIndex+1),fail:()=>resolve(null)
        }));
        if(generation!==this._scanGeneration || this._openingVisible===false)return;
        people=selected || 1;
      }
      this._setView({openTableNumber:scope.table_number,notice:scope.table_number+' 桌 · '+people+' 人，正在申请开台…'});
      return await this._queryOpening(storeId,tableId,generation,'create',people,people===scope.people?scope:null);
    } catch(e) {
      if(generation!==this._scanGeneration)return;
      if(this._resumeThroughLogin(e,generation))return;
      this._setView({openAvailabilityRetryable:true,entryLoginRequired:!require('../../utils/auth').isLoggedIn(),notice:this._entryError(e,'暂时无法核对门店开台服务，请稍后刷新。')});
    } finally { if(generation===this._scanGeneration){this._setView({entryBusy:false});this._finishScan(generation);} }
  },

  onRefreshOpeningAvailability() {
    if(this.data.entryBusy || !this.data.openAvailabilityRetryable || !this._entryScope)return;
    const {storeId,tableId}=this._entryScope;
    return this._prepareOpening(storeId,tableId,++this._scanGeneration);
  },

  async onResendOpening() {
    if(this.data.entryBusy || !this.data.openResendable || !this._entryScope)return;
    const auth=require('../../utils/auth'),token=auth.getToken();
    const {storeId,tableId}=this._entryScope,generation=this._scanGeneration;
    this._setView({entryBusy:true});
    try {
      const answer=await new Promise((resolve,reject)=>require('../../utils/display-language').modal({title:'重试本次申请',content:'将重试同一次开台申请，桌台和人数保持不变。门店不会因此新增另一笔开台申请。',confirmText:'确认重试',success:resolve,fail:reject}));
      if(generation!==this._scanGeneration)return;
      if(!answer.confirm)return;
      if(!token || auth.getToken()!==token)throw {userMessage:'登录状态已变化，请重新登录核对桌台'};
      return await this._queryOpening(storeId,tableId,generation,'resend');
    } catch(e) {
      if(generation===this._scanGeneration)this._setView({notice:e.userMessage || '尚未确认申请，请稍后重试'});
    } finally { if(generation===this._scanGeneration){this._setView({entryBusy:false});this._finishScan(generation);} }
  },

  async _queryOpening(storeId,tableId,generation,action='query',people=1,verifiedGate=null) {
    this._clearOpeningPoll();
    this._clearConfirmedTable();
    this._controlled=null;
    this._setView({entryBusy:true,controlledReady:false,openRetryable:true,openResendable:false,openAvailabilityRetryable:false,openPollingPaused:false,
      entryRetryable:false,entryRenewable:false,openState:'unknown',notice:action==='query'?'正在查询原开台请求，请稍候…':'正在提交原开台申请，请稍候…'});
    try {
      const api=require('../../api/dining-open');
      const stillCurrent=()=>generation===this._scanGeneration && this._openingVisible!==false;
      const result=await (action==='create'?api.open(storeId,tableId,people,stillCurrent,verifiedGate):action==='resend'?api.resend(storeId,tableId,stillCurrent):action==='rescan'?api.rescan(storeId,tableId,api.savedPeople?.(storeId,tableId) || 1,stillCurrent):api.query(storeId,tableId));
      if(generation!==this._scanGeneration)return;
      if(result.status==='not_found') {
        const missing=(this._openingIssue?this._openingIssue+' ':'')+'暂未查到本次开台申请，桌台尚未确认。';
        this._setView({openState:'not_found',notice:missing+'可以重新查询；如需重试，将继续使用本次申请。'});
        if(api.enabled()) {
          try { const scope=await api.available(storeId,tableId,api.savedPeople?.(storeId,tableId) || 1);if(generation===this._scanGeneration)this._setView({openResendable:true,openTableNumber:scope.table_number}); }
          catch(e) { if(generation===this._scanGeneration && !this._resumeThroughLogin(e,generation))this._setView({notice:missing+(e.userMessage || '门店开台服务暂不可用，请稍后查询。')}); }
        } else {
          this._setView({notice:missing+'开台服务暂未开放，仍可查询本次进度。'});
        }
        return;
      }
      const notices={queued:'开台申请已保存，等待门店执行。',executing:'门店正在开台，请查询本次结果，勿重复申请。',unknown:'开台结果待确认，请查询本次请求或联系服务人员，勿重复开台。',rejected:'本次开台申请未获准，请联系服务人员核对桌台或测试权限。',opened:'本次开台已有门店回执，正在核对当前桌次。'};
      this._openingIssue='';
      const reviewed=result.evidence_source==='reviewed-original-pos-open-evidence-v1';
      this._setView({openState:result.status,openTableNumber:result.table_number,notice:result.table_number+' 桌 · '+result.people+' 人 · '+(result.status==='opened' && reviewed?'本次开台已核对恢复，正在核对当前桌次。':notices[result.status])});
      if(this._enterOpeningMenu(result,generation))return;
      if(['queued','executing'].includes(result.status))this._scheduleOpeningPoll(storeId,tableId,generation);
      if(result.status!=='opened')return;
      if(!result.can_continue) {
        this._setView({notice:result.table_number+' 桌的本次开台记录已成为历史，当前桌次已变化。请联系服务人员核对，不能继续使用原桌次结算。'});return;
      }
      const entry=await require('../../api/dining-entry').adoptOpening(result);
      if(generation!==this._scanGeneration)return;
      this._rememberConfirmedTable(entry);
      this._setView({notice:result.table_number+' 桌 · '+result.people+' 人'+(reviewed?'，本次开台已核对恢复。':'，已开台。')+'付款测试资格尚未确认，可先浏览菜单或稍后查询。'});
      this._enterConfirmedMenu(generation);
      if(entry.status==='pos_table_confirmed') {
        await this._checkControlled(storeId,tableId,generation);
      }
    } catch(e) {
      if(generation!==this._scanGeneration)return;
      if(this._menuTransition)return;
      if(this._resumeThroughLogin(e,generation))return;
      if(['create','resend','rescan'].includes(action))this._openingIssue=e.userMessage || (/timeout/i.test(e.errMsg || '')?'连接超时，申请结果待确认。':'本次申请未取得确认，请查询进度。');
      const loggedIn=require('../../utils/auth').isLoggedIn();
      if(loggedIn) {
        try {
          if(!require('../../api/dining-open').saved(storeId,tableId))this._setView({openRetryable:false,openAvailabilityRetryable:true,openState:''});
        } catch(_) { /* Keep an unreadable original reference; never offer a new request. */ }
      }
      this._setView({entryLoginRequired:!loggedIn,notice:(this.data.openState==='opened'?'门店曾确认本次开台；当前桌次关联或付款资格仍待核对。':'')+(e.userMessage || this._openingIssue || '结果待确认，请查询本次进度，勿重复申请。')});
    } finally { if(generation===this._scanGeneration){this._setView({entryBusy:false});this._finishScan(generation);} }
  },

  onRetryOpening() {
    if(this.data.entryBusy || !this.data.openRetryable || !this._entryScope)return;
    const {storeId,tableId}=this._entryScope;
    this._openingPollCount=0;
    return this._queryOpening(storeId,tableId,++this._scanGeneration);
  },

  onEntryLogin() {
    if (this.data.entryBusy || !this._entryScope || this._loginNavigating || this._scanFailed || this._menuTransition) return;
    // Keep label/admission reads parallel; only navigation waits for the
    // public identity to be saved. It never grants an entry or an open round.
    const label=this._labelFlight;
    if(label && label.generation===this._scanGeneration) {
      return label.promise.then(()=>{
        if(label.generation===this._scanGeneration)this.onEntryLogin();
      });
    }
    if(this._openingVisible===false){this._loginAfterLabel=this._scanGeneration;return;}
    this._loginAfterLabel=null;
    const next='/pages/scan/scan?i='+this._entryScope.tableId+(this._freshScanGeneration===this._scanGeneration?'':'&resume=1')+(this._afterCheckout?'&after=checkout'+(this._packing?'&packing=1':''):'')+(!this._afterCheckout && this._landingTab==='menu'?'&landing=menu':'');
    this._loginNavigating=true;
    wx.navigateTo({url:'/pages/login/login?next='+encodeURIComponent(next),fail:()=>{this._loginNavigating=false;this._failScan('暂时无法打开登录，请稍后重试。');}});
  },
  onControlledCheckout() {
    const s=this._controlled;
    if(this.data.entryBusy || !this.data.controlledReady || !s)return;
    if(!require('../../api/controlled-test').active(s)){this._setView({controlledReady:false,notice:'测试已到期，请查询原订单。'});return;}
    wx.navigateTo({url:'/pages/checkout-formal/checkout-formal?controlled=1&table_id='+s.table_id});
  },
  onRetryEntry() {
    if (this.data.entryBusy || !this.data.entryRetryable || !this._entryScope) return;
    const {storeId,tableId}=this._entryScope;
    return this._registerEntry(storeId,tableId,++this._scanGeneration);
  },

  onRenewEntry() {
    if (this.data.entryBusy || !this.data.entryRenewable || !this._entryScope) return;
    const {storeId,tableId}=this._entryScope;
    const generation=this._scanGeneration=(this._scanGeneration || 0)+1;
    return this._registerEntry(storeId,tableId,generation,true);
  },

  // 旧浏览流程通过公开接口解析桌号，不作为正式桌台轮次凭据。
  async _resolveTableById(tid,generation=this._scanGeneration) {
    require('../../utils/display-language').loading({ title: tt('entering') });
    try {
      const { request } = require('../../utils/request');
      const r = await request({ url: '/api/tables/list' });
      if (generation!==this._scanGeneration) return;
      const t = ((r && r.tables) || []).find(x => x.id === tid);
      wx.hideLoading();
      if (t) { this._toTable({ id: t.table_number, label: tt('table_label', { n: t.table_number }) }); return; }
      require('../../utils/display-language').toast({ title: tt('table_invalid'), icon: 'none' });
    } catch (e) {
      if (generation!==this._scanGeneration) return;
      wx.hideLoading();
      require('../../utils/display-language').toast({ title: tt('net_fail'), icon: 'none' });
    }
  },

  // 真机扫桌台码(相机):码里带 table=xx 或 t=xx 都认
  onScan() {
    if(this.data.entryBusy || this._cameraPending)return;
    this._landingTab='menu';
    this._cameraPending=true;
    const generation=this._scanGeneration;
    this._setView({showLanding:false});
    this._autoLogin=true;
    wx.scanCode({
      onlyFromCamera: true,
      success: (res) => {
        this._cameraPending=false;if(generation!==this._scanGeneration)return;
        const raw=res.path || res.result || '';
        if(this._openingVisible===false){this._pendingCameraResult={raw,generation};return;}
        return this._acceptCode(raw);
      },
      fail: () => {
        this._cameraPending=false;if(generation!==this._scanGeneration)return;
        if(this._afterCheckout){this.onReturnToCart();return;}
        this._setView({showLanding:true});require('../../utils/display-language').toast({ title: tt('scan_cancelled'), icon: 'none', duration: 2000 });
      }
    });
  },
  onReturnToCart() {
    if(this._returningToCart)return;
    this._returningToCart=true;this._openingVisible=false;this._clearOpeningPoll();
    this._scanGeneration=(this._scanGeneration || 0)+1;wx.hideLoading();
    const pages=getCurrentPages(),index=pages.map(p=>p.route).lastIndexOf('pages/cart/cart');
    const fallback=()=>wx.redirectTo({url:'/pages/cart/cart',fail:()=>{
      this._returningToCart=false;this._setView({showRecovery:true,notice:'未能返回购物车，请点击左上角返回；已选菜品仍保留。'});
    }});
    if(index>=0 && index<pages.length-1)wx.navigateBack({delta:pages.length-1-index,fail:fallback});
    else fallback();
  },

  // 选语言：存下来 + 重启回本页(其它页也跟着换)
  onLang(e) {
    const l = e.currentTarget.dataset.l;
    if (!['zh','en'].includes(l) || l === this.data.lang) return;
    const scope=this._entryScope;
    const backTo='/pages/scan/scan'+(config.FORMAL_CHECKOUT && scope?'?i='+scope.tableId+'&resume=1'+(this._afterCheckout?'&after=checkout'+(this._packing?'&packing=1':''):'')+(!this._afterCheckout && this._landingTab==='menu'?'&landing=menu':''):(this._afterCheckout?'?after=checkout'+(this._packing?'&packing=1':''):''));
    this._clearOpeningPoll();this._scanGeneration=(this._scanGeneration || 0)+1;
    if(config.FORMAL_CHECKOUT) {
      // Language changes keep only the requested identity, never resurrect a
      // legacy cached confirmation or count as a new scan of a closed round.
      wx.removeStorageSync('tevo_table');wx.removeStorageSync('tevo_entry');
    }
    require('../../utils/i18n').setLang(l, backTo);
  },

  // 可以先浏览选菜；堂食和打包均在下单前核对扫码桌次。
  onBrowse() {
    if(config.FORMAL_CHECKOUT)require('../../utils/scanned-table').clear();
    this._afterCheckout=false;this._autoLogin=false;
    this._clearOpeningPoll();
    this._controlled=null;this._setView({controlledReady:false});
    this._scanGeneration=(this._scanGeneration || 0)+1;
    this._entryScope=null;this._setView({hasDiningCode:false,entryRenewable:false,entryRetryable:false,entryLoginRequired:false,entryBusy:false,openRetryable:false,openResendable:false,openAvailabilityRetryable:false,openTableNumber:'',openState:''});
    wx.hideLoading();
    const app2 = getApp();
    const table=config.FORMAL_CHECKOUT?require('../../api/dining-entry').currentTable():null;
    if(table)table.label=tt('table_label',{n:table.id});
    app2.globalData.table=table;app2.globalData.entry=table?'table':'';
    wx.removeStorageSync('tevo_table');wx.removeStorageSync('tevo_entry');
    app2.globalData.playIntro = false;      // 没扫码就不播进店动画
    tabNavigation.switchTab({ url: '/pages/menu/menu' });
  },

  _toTable(table) {
    if (config.FORMAL_CHECKOUT) return;
    app.globalData.table = table;
    app.globalData.entry = 'table';
    wx.setStorageSync('tevo_entry', 'table');
    app.globalData.playIntro = this._landingTab!=='home';
    wx.setStorageSync('tevo_table', table);
    tabNavigation.switchTab({ url: this._landingTab==='home'?'/pages/home/home':'/pages/menu/menu' });
  }
}, true));
