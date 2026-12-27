const { themes, copy, pose, selectionFrames, selectionDuration, landingFrames } = require('./motion');

Component({
  properties: { pointsText: { type: String, value: '—' }, resume: Boolean, lang: String, target: Object, saving: Boolean },
  data: { duration: selectionDuration, words: copy.zh, cards: [], stage: 'rise', chosen: -1, focus: 0, angle: 0, back: false,
    sample: { name: 'Tevo', memberNumber: 'Tevo', phone: '123******567', points: '—', birthday: '' } },
  observers: { pointsText(value) { this.setData({ 'sample.points': value }); }, lang(value) { this.setData({ words: copy[value] || copy.zh }); } },
  lifetimes: {
    ready() {
      const query = this.createSelectorQuery();
      query.select('.arena').boundingClientRect();
      query.select('.motion-preference').fields({ computedStyle: ['opacity'] });
      query.exec(([arena, pref]) => {
        if (!arena || !this.data.target) return;
        this.reduced = pref && pref.opacity === '0';
        const width = Math.min(arena.width * .31, arena.height * .25, this.data.target.width * .62);
        this.scale = Math.min(this.data.target.width, arena.height / 1.42) / width;
        const art = this.data.target;
        this.setData({ width, height: width * art.height / art.width, artWidth: art.width,
          artHeight: art.height, artScale: width / art.width, unit: art.width / 248 });
        if (this.data.resume) return this.render('browse');
        this.render('rise');
        this.defer(() => this.render('stack'), this.reduced ? 0 : 60);
      });
    },
    detached() { clearTimeout(this.timer); this.gone = true; }
  },
  methods: {
    noop() {},
    defer(fn, delay) { clearTimeout(this.timer); this.timer = setTimeout(fn, delay); },
    state() { return { angle: this.data.angle, focus: this.data.focus, chosen: this.data.chosen, scale: this.scale }; },
    render(stage) {
      const layout = {review:'settle', returning:'browse', unflipping:'settle', landing:'settle', selecting:'settle'}[stage] || stage;
      const cards = themes.map((theme, i) => {
        let {transform, opacity, filter, z} = pose(layout, i, this.state());
        if (this.reduced && ['browse','settle'].includes(layout)) {
          const current = layout === 'browse' ? this.data.focus : this.data.chosen;
          transform = 'translate(-50%,-50%) scale(' + this.scale + ')';
          opacity = i === current ? 1 : 0;
          z = i === current ? 10 : 0;
        }
        let trajectory = '';
        if (stage === 'selecting' || stage === 'returning') {
          const frames = selectionFrames(i, this.state());
          trajectory = frames.map((frame, k) =>
            '--pose'+k+':'+frame.transform+';--alpha'+k+':'+frame.opacity+';--light'+k+':'+frame.filter+';'
          ).join('');
          z = i === this.data.chosen ? 10 : themes.length - i;
        }
        return {theme, style: trajectory + 'transform:'+transform+';opacity:'+opacity+';filter:'+filter+';z-index:'+z+';pointer-events:'+(opacity ? 'auto' : 'none')};
      });
      this.setData({stage, cards});
    },
    spread() { if (this.data.stage === 'stack') this.render('browse'); },
    touchStart(e) {
      if (this.data.stage !== 'browse') return;
      this.startX = e.touches[0].clientX; this.startAngle = this.data.angle; this.dragged = false;
    },
    touchMove(e) {
      if (this.startX == null || this.data.stage !== 'browse') return;
      const dx = e.touches[0].clientX - this.startX;
      if (Math.abs(dx) < 6) return;
      this.dragged = true;
      if (!this.reduced) {
        const angle = this.startAngle + dx * .6;
        this.setData({ angle, focus: ((Math.round(-angle / 60) % 6) + 6) % 6 });
        this.render('browse');
      }
    },
    touchEnd(e) {
      if (this.reduced && this.dragged && this.startX != null) {
        const step = e.changedTouches[0].clientX < this.startX ? 1 : -1;
        this.setData({ focus: (this.data.focus + step + 6) % 6 });
        this.render('browse');
      }
      this.startX = null;
    },
    tapCard(e) {
      if (this.dragged) { this.dragged = false; return; }
      if (this.data.stage === 'stack') return this.spread();
      if (this.data.stage === 'review' && !this.data.saving) return this.setData({back: !this.data.back});
      if (this.data.stage !== 'browse') return;
      this.setData({ chosen: Number(e.currentTarget.dataset.index), back: false });
      this.transition(false);
    },
    transition(reverse) {
      const end = reverse ? 'browse' : 'review';
      if (this.reduced) return this.render(end);
      this.render(reverse ? 'returning' : 'selecting');
    },
    animationDone(e) {
      if (Number(e.currentTarget.dataset.index) !== this.data.chosen) return;
      const stage = this.data.stage;
      if (stage === 'selecting') this.render('review');
      if (stage === 'returning') this.render('browse');
      if (stage === 'landing') this.triggerEvent('landed');
    },
    again() {
      if (this.data.stage !== 'review' || this.data.saving) return;
      if (!this.data.back) return this.transition(true);
      this.setData({back:false, stage:'unflipping'});
      this.defer(() => this.transition(true), this.reduced ? 0 : 380);
    },
    confirm() {
      if (this.data.stage !== 'review' || this.data.saving) return;
      this.setData({stage:'confirming'}, () => this.triggerEvent('pick', {theme:themes[this.data.chosen]}));
    },
    land(target) {
      const id = '#petal'+this.data.chosen;
      this.setData({back:false});
      this.createSelectorQuery().select(id).boundingClientRect(from => {
        if (this.gone) return;
        if (!from || !target || this.reduced) return this.triggerEvent('landed');

        // The arena remains in place. Apply the viewport landing frames to its child at the target rect.
        this.createSelectorQuery().select('.arena').boundingClientRect(arena => {
          if (this.gone) return;
          if (!arena) return this.triggerEvent('landed');
          const cards = this.data.cards.slice();
          const frames = landingFrames(from, target);
          cards[this.data.chosen] = {...cards[this.data.chosen], style:
            '--flight0:'+frames[0].transform+';--flight1:'+frames[1].transform+';left:'+(target.left-arena.left)+'px;top:'+(target.top-arena.top)+'px;width:'+target.width+'px;height:'+target.height+'px;transform:none;transform-origin:0 0;z-index:10;transition:none'};
          this.setData({stage:'landing', cards, artWidth:target.width, artHeight:target.height, artScale:1, unit:target.width / 248});
        }).exec();
      }).exec();
    }
  }
});
