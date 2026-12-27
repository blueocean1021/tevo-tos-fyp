// Shared by the WeChat page and the self-contained browser proof.
(function (root, create) {
  if (typeof module !== 'undefined' && module.exports) module.exports = create();
  else root.TevoVoucherLocale = create();
})(typeof window !== 'undefined' ? window : this, function () {
  const messages = {
    zh: {
      pageTitle: '积分兑换券', previewLabel: 'Tévo 积分兑换券预览', ticketLabel: '商品兑换券',
      language: '语言', languageZh: '中文', languageEn: 'English',
      category: '类别', product: '商品', design: '票面', drinks: '饮品', food: '餐食',
      reset: '还原票券', tearStart: '按住票根，向右慢慢撕', tearOpening: '沿虚线继续向右撕',
      tearDone: '票根已撕下', tearClick: '按住票根并向右拖动', tearAction: '试撕票根',
      tearA11y: '向右拖动，或按回车键试撕票根', brandZh: '汀梵茶集'
    },
    en: {
      pageTitle: 'Rewards Vouchers', previewLabel: 'Tévo rewards voucher preview', ticketLabel: 'Reward voucher',
      language: 'Language', languageZh: 'Chinese', languageEn: 'English',
      category: 'Category', product: 'Item', design: 'Design', drinks: 'Drinks', food: 'Food',
      reset: 'Reset voucher', tearStart: 'Hold the stub and drag slowly to the right.',
      tearOpening: 'Keep pulling along the perforation.', tearDone: 'Stub detached.',
      tearClick: 'Hold the stub and drag it to the right.', tearAction: 'Tear off stub',
      tearA11y: 'Drag the stub to the right, or press Enter to tear it off.', brandZh: ''
    }
  };

  function copyFor(lang) {
    return lang === 'en' ? messages.en : messages.zh;
  }

  function styleName(style, lang) {
    return lang === 'en' ? style.nameEn : style.name;
  }

  function offerFor(product, lang) {
    const ticket = product.ticket;
    if (lang === 'en') {
      return {
        ...ticket, productName: ticket.productNameEn, nameParts: ticket.namePartsEn,
        title: product.group === 'drinks' ? 'Drink Voucher' : 'Food Voucher',
        specification: ticket.specificationEn, pointsLabel: 'points',
        brandNameZh: '', titleEn: '', caption: ''
      };
    }
    return {
      ...ticket, pointsLabel: '积分', brandNameZh: messages.zh.brandZh,
      titleEn: 'Voucher', caption: ticket.productNameEn
    };
  }

  return {copyFor, offerFor, styleName};
});
