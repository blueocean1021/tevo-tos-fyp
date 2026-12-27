const { normalizeTheme, memberCardValues } = require('../../utils/member-card-style');

Component({
  properties: {
    active: { type: Boolean, value: true }, suspended: Boolean, reducedMotion: Boolean,
    nickname: String, memberId: String, phoneMasked: String, birthday: String, ownedThemes: Array,
    pointsText: { type: String, value: '—' },
    loading: Boolean, lang: { type: String, value: 'zh' }, theme: { type: String, value: 'silver' }
  },
  data: {
    cardSlots: ['primary', 'incoming'], activeSlot: 'primary',
    slotMounted: {primary:true,incoming:true},
    slotThemes: {primary: 'silver', incoming: 'sand'}, slotReady: {primary: false, incoming: false},
    selectedTheme: 'silver', incomingTheme: 'sand', incomingVisible: false, flipped: false,
    values: {},
    slideDuration: 0, outgoingStyle: '', incomingStyle: '',
    pageHidden: false, cardUnit: 1
  },
  observers: {
    'nickname, memberId, phoneMasked, birthday, pointsText, loading'() {
      this._syncValues();
    },
    ownedThemes() { this._cancelSwipe(); },
    theme(value) {
      const selectedTheme = normalizeTheme(value);
      if (selectedTheme !== this.data.selectedTheme) {
        this._cancelSwipe();
        if(this._readyFaces)delete this._readyFaces[this.data.activeSlot+':'+selectedTheme];
        this.setData({ selectedTheme, slotThemes: {...this.data.slotThemes, [this.data.activeSlot]: selectedTheme}, slotReady: {...this.data.slotReady, [this.data.activeSlot]: false} });
      }
    },
    'active, suspended, reducedMotion'() {
      if (!this.data.active || this.data.suspended) this._cancelSwipe();
      if (!this.data.active && this.data.flipped) this.setFlipped(false);
    }
  },
  lifetimes: {
    attached() {
      this._attached = true;
      this._syncValues();
    },
    ready() { this._measure(); },
    detached() {
      this._attached = false;
      this._pendingSettle = null;
      this._gesture = null;
      clearTimeout(this._settleTimer);
      clearTimeout(this._dragTimer);
    }
  },
  pageLifetimes: {
    hide() { this.setData({ pageHidden: true }); this._cancelSwipe(); },
    show() { this.setData({ pageHidden: false }); },
    resize() { this._measure(); }
  },
  methods: {
    _syncValues() {
      const values = memberCardValues(this.data);
      this.setData({ values });
    },
    _measure() {
      if (!this._attached) return;
      this.createSelectorQuery().select('.deck').boundingClientRect(rect => {
        if (rect && rect.width > 0) {
          this._width = rect.width;
          this.setData({cardUnit: rect.width / 248});
        }
      }).exec();
    },
    setFlipped(flipped) {
      const next = !!flipped;
      if (next === this.data.flipped) return;
      this.setData({ flipped: next });
      this.triggerEvent('flipchange', { flipped: next });
    },
    resetCard() {
      this._cancelSwipe();
      this.setFlipped(false);
    },
    onFlip() {
      if (!this.data.active || this.data.suspended || this._settling || Date.now() < (this._ignoreTapUntil || 0)) return;
      this.setFlipped(!this.data.flipped);
    },
    onCopy() {
      if (!this.data.active || this.data.suspended || this._settling || !this.data.values.canCopy || Date.now() < (this._ignoreTapUntil || 0)) return;
      this.triggerEvent('copymemberid');
    },
    onTouchStart(event) {
      if (this.data.ownedThemes.length < 2 || !this.data.active || this.data.suspended || this._settling || event.touches.length !== 1) return;
      const touch = event.touches[0];
      this._gesture = { x: touch.clientX, y: touch.clientY, dx: 0, locked: false };
    },
    onTouchMove(event) {
      const gesture = this._gesture;
      if (!gesture || event.touches.length !== 1) return;
      const touch = event.touches[0], dx = touch.clientX - gesture.x, dy = touch.clientY - gesture.y;
      if (!gesture.locked) {
        if (Math.abs(dy) > Math.abs(dx) && Math.abs(dy) > 7) { this._ignoreTapUntil = Date.now() + 400; this._gesture = null; return; }
        if (Math.abs(dx) < 7) return;
        gesture.locked = true;
      }
      gesture.dx = dx;
      if (this._dragTimer) return;
      this._dragTimer = setTimeout(() => { this._dragTimer = null; if (this._gesture) this._renderDrag(this._gesture.dx); }, 16);
    },
    onRetrySkin(event) {
      const slot=event.currentTarget.dataset.slot;
      if(this._readyFaces)delete this._readyFaces[slot+':'+this.data.slotThemes[slot]];
      this.setData({slotMounted:{...this.data.slotMounted,[slot]:false},slotReady:{...this.data.slotReady,[slot]:false}},()=>wx.nextTick(()=>{
        if(this._attached)this.setData({slotMounted:{...this.data.slotMounted,[slot]:true}});
      }));
    },
    onSkinReady(event) {
      const slot = event.currentTarget.dataset.slot;
      if (event.detail.theme !== this.data.slotThemes[slot]) return;
      this._readyFaces = this._readyFaces || {};
      const key = slot + ':' + event.detail.theme;
      const faces = this._readyFaces[key] || (this._readyFaces[key] = new Set());
      faces.add(event.detail.side);
      if (faces.size < 2) return;
      this.setData({slotReady: {...this.data.slotReady, [slot]: true}}, () => {
        if (this._gesture && this._gesture.locked) this._renderDrag(this._gesture.dx);
        if (this._pendingSettle && slot !== this.data.activeSlot) {
          const pending = this._pendingSettle;
          this._pendingSettle = null;
          this._settleSwipe(pending);
        }
      });
    },
    onSkinError(event) {
      if (event.detail.theme !== this.data.slotThemes[event.currentTarget.dataset.slot]) return;
      const slot=event.currentTarget.dataset.slot;
      if (slot !== this.data.activeSlot) {
        this._cancelSwipe();
        if(this._readyFaces)delete this._readyFaces[slot+':'+this.data.slotThemes[slot]];
        this.setData({slotMounted:{...this.data.slotMounted,[slot]:false},slotReady:{...this.data.slotReady,[slot]:false}});
      }
    },
    _swipeStyle(position) {
      const width = this._width || 210;
      const angle = position * Math.PI / 3;
      const depth = 1 - Math.cos(angle);
      // A rigid card follows a horizontal arc. Perspective supplies depth;
      // no scaleX, stretching, or translucent overlap of card artwork.
      return 'transform:translate3d(' + (Math.sin(angle) * width * 1.32).toFixed(2) + 'px,' + (depth * 14).toFixed(2) + 'px,' + (-depth * width * .65).toFixed(2) + 'px) rotateY(' + (-position * 32).toFixed(2) + 'deg);z-index:' + (Math.abs(position) < .5 ? 3 : 2) + ';';
    },
    _nextTheme(step) {
      const { ownedThemes, selectedTheme } = this.data;
      return ownedThemes[(ownedThemes.indexOf(selectedTheme) + step + ownedThemes.length) % ownedThemes.length];
    },
    _renderDrag(dx) {
      const width = this._width || 210;
      const offset = Math.max(-width, Math.min(width, dx)), step = dx < 0 ? 1 : -1;
      const incomingTheme = this._nextTheme(step);
      const slot = this.data.activeSlot === 'primary' ? 'incoming' : 'primary';
      const changed = this.data.slotThemes[slot] !== incomingTheme;
      if (changed && this._readyFaces) delete this._readyFaces[slot + ':' + incomingTheme];
      const ready = !changed && this.data.slotReady[slot];
      this._dragOffset = ready ? offset : 0;
      this._dragStep = step;
      const update = {
        incomingVisible: ready, incomingTheme, slideDuration: 0,
        outgoingStyle: !ready ? '' : this._swipeStyle(offset / width),
        incomingStyle: this._swipeStyle(step + (ready ? offset / width : 0))
      };
      // Only send material props when the target changes, not on every drag frame.
      if (changed || !this.data.slotMounted[slot]) {
        update.slotMounted = {...this.data.slotMounted, [slot]: true};
        update.slotThemes = {...this.data.slotThemes, [slot]: incomingTheme};
        update.slotReady = {...this.data.slotReady, [slot]: ready};
      }
      this.setData(update);
    },
    onTouchEnd(event) { this._endTouch(true, event); },
    onTouchCancel() { this._endTouch(false); },
    _endTouch(allowCommit, event) {
      const gesture = this._gesture;
      this._gesture = null;
      clearTimeout(this._dragTimer);
      this._dragTimer = null;
      if (!gesture || !gesture.locked) return;
      const touch = event && event.changedTouches && event.changedTouches[0];
      if (touch) gesture.dx = touch.clientX - gesture.x;
      this._ignoreTapUntil = Date.now() + 400;
      this._settling = true;
      const step = gesture.dx < 0 ? 1 : -1;
      const commit = allowCommit && Math.abs(gesture.dx) > Math.min(56, (this._width || 210) * .24);
      const next = this._nextTheme(step);
      const slot = this.data.activeSlot === 'primary' ? 'incoming' : 'primary';
      // Settle straight from the last displayed frame. Repainting that frame with
      // transition-duration:0 on release inserts a visible pause on the bridge.
      if (this._dragStep !== step || this.data.slotThemes[slot] !== next) this._renderDrag(gesture.dx);
      const pending = {commit, next, step, slot};
      if (commit && !this.data.slotReady[slot]) {
        this._pendingSettle = pending;
        return;
      }
      this._settleSwipe(pending);
    },
    _settleSwipe({commit, next, step, slot}) {
      const width = this._width || 210;
      const remaining = commit ? width - Math.abs(this._dragOffset || 0) : Math.abs(this._dragOffset || 0);
      const duration = this.data.reducedMotion ? 0 : Math.round(170 + 90 * remaining / width);
      const settle = () => {
        if (!this._attached || !this._settling) return;
        this.setData({ slideDuration: duration,
          outgoingStyle: this._swipeStyle(commit ? -step : 0),
          incomingStyle: this._swipeStyle(commit ? 0 : step)
        }, () => {
          if (!this._attached || !this._settling) return;
          this._settleTimer = setTimeout(() => {
            this._settling = false;
            this._dragOffset = 0;
            this._dragStep = null;
            this.setData({ selectedTheme: commit ? next : this.data.selectedTheme, activeSlot: commit ? slot : this.data.activeSlot, incomingVisible: false, slideDuration: 0, outgoingStyle: '', incomingStyle: '' });
            if (commit) this.triggerEvent('themechange', { theme: next });
          }, duration);
        });
      };
      if (commit && !this.data.incomingVisible) {
        // A newly decoded face needs one rendered starting position. Already
        // visible cards never wait for this path when the user releases them.
        this.setData({incomingVisible:true,incomingStyle:this._swipeStyle(step)}, () => wx.nextTick(settle));
      } else settle();
    },
    _cancelSwipe() {
      this._dragOffset = 0;
      this._dragStep = null;
      this._gesture = null;
      this._pendingSettle = null;
      this._settling = false;
      clearTimeout(this._settleTimer);
      clearTimeout(this._dragTimer);
      this._dragTimer = null;
      if (this._attached) this.setData({ incomingVisible: false, slideDuration: 0, outgoingStyle: '', incomingStyle: '' });
    }
  }
});
