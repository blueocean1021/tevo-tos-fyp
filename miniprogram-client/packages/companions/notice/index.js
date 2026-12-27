const { AUTO_ADVANCE_MS, POSTERS } = require('./posters');

Component({
  properties: {
    lang: {
      type: String,
      value: 'zh'
    },
    items: {
      type: Array,
      value: null,
      observer: '_onItemsChange'
    }
  },

  data: {
    posters: POSTERS,
    swiperCurrent: 0,
    activeIndex: 0,
    canOpenShop: POSTERS[0] ? POSTERS[0].action === 'shop' : false,
    failedMap: {}
  },

  lifetimes: {
    attached() {
      this._current = 0;
      this._touching = false;
      this._destroyed = false;
      if (Array.isArray(this.properties && this.properties.items) && this.properties.items.length) {
        this._applyItems(this.properties.items);
      } else {
        this._scheduleNext();
      }
    },
    detached() {
      this._destroyed = true;
      this._clearTimer();
    }
  },

  pageLifetimes: {
    show() {
      if (!this._destroyed && !this._touching) this._scheduleNext();
    },
    hide() {
      this._clearTimer();
    }
  },

  methods: {
    _normalizeItem(raw, idx) {
      const kind = raw && raw.kind === 'text' ? 'text' : 'poster';
      const action = raw && (raw.action === 'shop' || raw.action === 'menu') ? raw.action : '';
      const title = String((raw && (raw.title || raw.fallbackTitle)) || '');
      const titleEn = String((raw && raw.title_en) || '');
      const body = String((raw && (raw.body || raw.fallbackZh)) || '');
      const bodyEn = String((raw && (raw.body_en || raw.fallbackEn)) || '');
      return {
        id: String((raw && raw.id) || ('notice-' + idx)),
        kind,
        src: String((raw && (raw.src || raw.image_url)) || ''),
        tall: Boolean(raw && raw.tall),
        badge: String((raw && raw.badge) || ''),
        title,
        title_en: titleEn,
        body,
        body_en: bodyEn,
        action,
        action_label: String((raw && raw.action_label) || ''),
        ariaLabel: String((raw && raw.ariaLabel) || (title + (body ? '：' + body : ''))),
        fallbackTitle: String((raw && (raw.fallbackTitle || title)) || ''),
        fallbackZh: String((raw && (raw.fallbackZh || body)) || ''),
        fallbackEn: String((raw && (raw.fallbackEn || bodyEn || titleEn)) || '')
      };
    },

    _onItemsChange(nextItems) {
      if (this._destroyed) return;
      if (Array.isArray(nextItems) && nextItems.length) {
        this._applyItems(nextItems);
      }
    },

    _applyItems(nextItems) {
      const list = nextItems.map((it, idx) => this._normalizeItem(it, idx));
      if (!list.length) return;
      this._clearTimer();
      this._current = 0;
      this.setData({
        posters: list,
        swiperCurrent: 0,
        activeIndex: 0,
        canOpenShop: list[0].action === 'shop',
        failedMap: {}
      });
      if (!this._touching && !this._destroyed) this._scheduleNext();
    },

    _clearTimer() {
      if (this._timer) {
        clearTimeout(this._timer);
        this._timer = null;
      }
    },

    _scheduleNext() {
      this._clearTimer();
      if (this._destroyed || this._touching || this.data.posters.length < 2) return;
      this._timer = setTimeout(() => {
        this._timer = null;
        if (this._destroyed || this._touching) return;
        this._goTo(this._current + 1);
      }, AUTO_ADVANCE_MS);
    },

    _goTo(rawIndex) {
      const count = this.data.posters.length;
      if (!count || !Number.isFinite(rawIndex)) return;
      const next = ((Math.trunc(rawIndex) % count) + count) % count;
      const prev = this._current;
      this._current = next;
      const patch = {
        activeIndex: next,
        canOpenShop: this.data.posters[next].action === 'shop'
      };
      if (this.data.swiperCurrent === next && prev !== next) {
        // Sync back if a button tap arrived before animationfinish updated swiperCurrent.
        this.setData({ swiperCurrent: prev, ...patch }, () => {
          if (!this._destroyed && this._current === next) this.setData({ swiperCurrent: next });
        });
      } else {
        this.setData({ swiperCurrent: next, ...patch });
      }
      this._scheduleNext();
    },

    prev() {
      this._goTo(this._current - 1);
    },

    next() {
      this._goTo(this._current + 1);
    },

    onDotTap(e) {
      const index = Number(e && e.currentTarget && e.currentTarget.dataset ? e.currentTarget.dataset.index : NaN);
      if (Number.isInteger(index)) this._goTo(index);
    },

    onTouchStart() {
      this._touching = true;
      this._clearTimer();
    },

    onTouchEnd() {
      this._touching = false;
      this._scheduleNext();
    },

    onSwiperChange(e) {
      const next = Number(e && e.detail ? e.detail.current : NaN);
      if (!Number.isInteger(next) || next < 0 || next >= this.data.posters.length) return;
      const source = e && e.detail ? e.detail.source : '';
      if (source !== 'touch' && next !== this._current) return;
      this._current = next;
      const patch = {
        activeIndex: next,
        canOpenShop: this.data.posters[next].action === 'shop'
      };
      if (source !== 'touch' && this.data.swiperCurrent !== next) {
        patch.swiperCurrent = next;
      }
      this.setData(patch);
      if (!this._touching) this._scheduleNext();
    },

    onAnimationFinish(e) {
      const next = Number(e && e.detail ? e.detail.current : this._current);
      if (!Number.isInteger(next) || next < 0 || next >= this.data.posters.length) return;
      const source = e && e.detail ? e.detail.source : '';
      if (source !== 'touch' && next !== this._current) return;
      this._current = next;
      const patch = {};
      if (this.data.swiperCurrent !== next) patch.swiperCurrent = next;
      if (this.data.activeIndex !== next) {
        patch.activeIndex = next;
        patch.canOpenShop = this.data.posters[next].action === 'shop';
      }
      if (Object.keys(patch).length) this.setData(patch);
      if (!this._touching) this._scheduleNext();
    },

    onPosterTap(e) {
      const raw = e && e.currentTarget && e.currentTarget.dataset ? e.currentTarget.dataset.index : this._current;
      const index = Number(raw);
      const poster = Number.isInteger(index) ? this.data.posters[index] : this.data.posters[this._current];
      if (!poster) return;
      if (poster.action === 'shop') {
        this._clearTimer();
        this.triggerEvent('openshop', { posterId: poster.id });
      } else if (poster.action === 'menu') {
        this._clearTimer();
        this.triggerEvent('openmenu', { posterId: poster.id });
      }
    },

    onOpenShopTap() {
      const poster = this.data.posters[this._current];
      if (!poster) return;
      if (poster.action === 'shop') {
        this._clearTimer();
        this.triggerEvent('openshop', { posterId: poster.id });
      } else if (poster.action === 'menu') {
        this._clearTimer();
        this.triggerEvent('openmenu', { posterId: poster.id });
      }
    },

    close() {
      this._clearTimer();
      this.triggerEvent('close');
    },

    stop() {},

    onError(e) {
      const id = e && e.currentTarget && e.currentTarget.dataset ? e.currentTarget.dataset.id : '';
      if (!id) return;
      this.setData({ ['failedMap.' + id]: true });
    }
  }
});
