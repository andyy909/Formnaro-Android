export function createTabletPanelToggle({panel, side, label, onToggle}) {
  const button = panel.ownerDocument.createElement('button');
  button.type = 'button';
  button.className = 'tablet-panel-toggle';
  button.dataset.side = side;
  button.setAttribute('aria-controls', panel.id);
  button.onclick = onToggle;

  function setExpanded(expanded) {
    button.setAttribute('aria-expanded', String(expanded));
    button.setAttribute('aria-label', label + (expanded ? ' ausblenden' : ' einblenden'));
  }

  return {button, setExpanded};
}
