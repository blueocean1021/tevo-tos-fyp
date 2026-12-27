Component({
  properties: {
    theme: {type:String,value:'silver'}, side: {type:String,value:'front'},
    values:{type:Object,value:{name:'—',memberNumber:'— — — —',points:'—',phone:'—'}}, lang:String, canCopy:Boolean, loading:Boolean,
    unit:{type:Number,value:1},paused:Boolean,reducedMotion:Boolean
  },
  data:{artReady:false,assetFailed:false,artMounted:true,menuRows: [{"kind": "drinks", "items": [{"key": 0, "style": "width:calc(var(--card-unit) * 72.0000);height:calc(var(--card-unit) * 72.0000);", "imageStyle": "width:calc(var(--card-unit) * 216.0000);height:100%;left:calc(var(--card-unit) * 0.0000);"}, {"key": 1, "style": "width:calc(var(--card-unit) * 72.0000);height:calc(var(--card-unit) * 72.0000);", "imageStyle": "width:calc(var(--card-unit) * 216.0000);height:100%;left:calc(var(--card-unit) * -72.0000);"}, {"key": 2, "style": "width:calc(var(--card-unit) * 72.0000);height:calc(var(--card-unit) * 72.0000);", "imageStyle": "width:calc(var(--card-unit) * 216.0000);height:100%;left:calc(var(--card-unit) * -144.0000);"}]}, {"kind": "food", "items": [{"key": 0, "style": "width:calc(var(--card-unit) * 69.2308);height:calc(var(--card-unit) * 70.0000);", "imageStyle": "width:calc(var(--card-unit) * 207.7885);height:100%;left:calc(var(--card-unit) * 0.0000);"}, {"key": 1, "style": "width:calc(var(--card-unit) * 64.4231);height:calc(var(--card-unit) * 70.0000);", "imageStyle": "width:calc(var(--card-unit) * 207.7885);height:100%;left:calc(var(--card-unit) * -69.2308);"}, {"key": 2, "style": "width:calc(var(--card-unit) * 70.0000);height:calc(var(--card-unit) * 66.0960);", "imageStyle": "width:calc(var(--card-unit) * 196.1997);height:100%;left:calc(var(--card-unit) * -126.1997);"}]}]},
  observers:{'theme, side'(){if(this._attached)this._prepareMaterial();}},
  lifetimes:{attached(){this._attached=true;this._prepareMaterial();},detached(){this._attached=false;}},
  methods:{
    _prepareMaterial(){
      const {theme,side}=this.data;
      const base={silver:'pearl-grain.png',sand:'ice-facets.png',gold:'paper.jpg',wine:side==='front'?'rose-checker.jpg':'rose-back-checker.jpg',black:'doodle.jpg',green:'daisy.jpg',blue:'blue.jpg'}[theme];
      this._pendingAssets=new Set([base,'card-finish-grain.png']);
      if(theme==='sand')this._pendingAssets.add('mountain.png');
      if(theme==='gold'&&side==='back')this._pendingAssets.add('nono.png');
      if(theme==='blue'&&side==='back'){this._pendingAssets.add('drinks.png');this._pendingAssets.add('food.png');}
      this._loadedAssets=this._loadedAssets||new Set();
      for(const asset of this._loadedAssets)this._pendingAssets.delete(asset);
      const artReady=this._pendingAssets.size===0;
      this.setData({artReady,assetFailed:false});
      if(artReady)this._notifyReady();
    },
    _notifyReady(){
      const {theme,side}=this.data;
      wx.nextTick(()=>{if(this._attached&&this.data.theme===theme&&this.data.side===side&&this.data.artReady)this.triggerEvent('skinready',{theme,side});});
    },
    onMaterialLoad(event){
      if(!this._attached||event.currentTarget.dataset.theme!==this.data.theme||event.currentTarget.dataset.side!==this.data.side)return;
      this._loadedAssets.add(event.currentTarget.dataset.material);
      this._pendingAssets.delete(event.currentTarget.dataset.material);
      if(!this._pendingAssets.size&&!this.data.artReady&&!this.data.assetFailed){
        this.setData({artReady:true});
        this._notifyReady();
      }
    },
    onMaterialError(event){
      if(!this._attached||event.currentTarget.dataset.theme!==this.data.theme||event.currentTarget.dataset.side!==this.data.side)return;
      this.setData({assetFailed:true,artReady:false});
      this.triggerEvent('skinerror',{theme:this.data.theme,side:this.data.side});
    },
    retryMaterial(){
      this._prepareMaterial();
      this.setData({artMounted:false},()=>wx.nextTick(()=>{if(this._attached)this.setData({artMounted:true});}));
    },
    onCopy(){if(this.data.canCopy)this.triggerEvent('copymemberid');}
  }
});
