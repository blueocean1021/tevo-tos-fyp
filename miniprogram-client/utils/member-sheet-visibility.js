// Shared by the two member sheets. Keep the node mounted through its exit.
function clearSheetVisibility(component) {
  clearTimeout(component._sheetTimer);
  component._sheetRevision = (component._sheetRevision || 0) + 1;
}
function setSheetVisibility(component, show) {
  clearSheetVisibility(component);
  const revision = component._sheetRevision;
  if (show) {
    component.setData({ mounted: true, entered: false }, () => {
      if (revision !== component._sheetRevision) return;
      component._sheetTimer = setTimeout(() => {
        if (revision === component._sheetRevision) component.setData({ entered: true });
      }, 40);
    });
  } else {
    component.setData({ entered: false });
    component._sheetTimer = setTimeout(() => {
      if (revision === component._sheetRevision) component.setData({ mounted: false });
    }, 480);
  }
}
module.exports = { setSheetVisibility, clearSheetVisibility };
