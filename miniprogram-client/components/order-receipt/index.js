const { optionLabel }=require('../../utils/format');
const images=require('../../utils/product-images');
Component({
  properties:{receipt:{type:Object,value:null},detail:{type:Boolean,value:false},joinedFooter:{type:Boolean,value:false}},
  data:{photos:[],lines:[],refundLines:[],statesExpanded:false},
  observers:{receipt(receipt){
    if(!this._receipt || !receipt || this._receipt.id!==receipt.id)this.setData({statesExpanded:false});
    this._receipt=receipt;
    this._failedImages=new Set();
    this._showPhotos();
    if(!receipt)return;
    const stores=[...new Set(receipt.items.map(item=>item.storeId).filter(Boolean))];
    Promise.all(stores.map(store=>images.ensure(store))).then(()=>{
      if(!this._detached && this._receipt===receipt)this._showPhotos();
    });
  }},
  lifetimes:{attached(){this._detached=false;},detached(){this._detached=true;this._receipt=null;}},
  methods:{
    toggleStates(){this.setData({statesExpanded:!this.data.statesExpanded});},
    _showPhotos(){
      const rows=this._receipt?this._receipt.items:[];
      const lines=rows.map(item=>{
        const src=item.image || images.get(item.storeId,item.itemId);
        return {...item,options:optionLabel(item.options,this._receipt.lang==='en'),name:images.displayName(item,this._receipt.lang),src:this._failedImages.has(src)?'':src};
      });
      const refundLines=(this._receipt && this._receipt.refund?this._receipt.refund.lines:[])
        .map(item=>({...item,options:optionLabel(item.options,this._receipt.lang==='en'),name:images.displayName(item,this._receipt.lang)}));
      this.setData({lines,refundLines,photos:lines.filter(item=>item.src)});
    },
    imageError(event){this._failedImages.add(event.currentTarget.dataset.src);this._showPhotos();}
  }
});
