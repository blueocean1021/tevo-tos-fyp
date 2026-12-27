// Search only the currently published menu; prices and availability are unchanged.
function text(value){return typeof value==='string'?value.toLocaleLowerCase().trim():'';}
function filter(categories,query){
  const terms=text(query).split(/\s+/).filter(Boolean);
  if(!terms.length)return categories;
  return categories.map(category=>({...category,items:category.items.filter(item=>{
    const haystack=[item.name,item.en,item.desc,item.story,category.name,category.en,
      ...(item.tags || []).map(tag=>tag.t)].map(text).join(' ');
    return terms.every(term=>haystack.includes(term));
  })})).filter(category=>category.items.length);
}
module.exports={filter};
