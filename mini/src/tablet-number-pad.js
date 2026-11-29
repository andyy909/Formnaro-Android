import './tablet-number-pad.css';
import { parseSketchDirectMeasure } from '../../src/sketch-direct-measure.js';

const sketchFormulaField = '.tablet-sketch-dialog :is(input[data-sketch-dimension], '
  + '#sketch-variables input[id^="sketch-variable-value-"], #sketch-points input, '
  + 'input[data-profile-field], input#sketch-constraint-value, input#sketch-direct-value)';
const numberField = 'input[type="number"], input[data-tablet-decimal]';
const decimalNumber = /^-?(?:\d+(?:[.,]\d+)?|[.,]\d+)$/;
let pad;

export function usesTabletNumberPad(event) {
  return event.pointerType === 'touch' || event.pointerType === 'pen';
}

export function installTabletNumberPad() {
  const panel = document.createElement('section');
  panel.className = 'tablet-number-pad';
  panel.setAttribute('aria-label', 'Ziffernblock');
  panel.setAttribute('popover', 'manual');
  panel.tabIndex = -1;
  panel.hidden = true;
  panel.innerHTML = `
    <strong class="number-pad-label"></strong>
    <output aria-live="polite"></output>
    <small class="number-pad-error" role="alert" hidden></small>
    <div class="number-pad-keys">
      ${['7', '8', '9', '4', '5', '6', '1', '2', '3', '−', '0', ','].map(key =>
        `<button type="button" data-key="${key}">${key}</button>`).join('')}
      <button type="button" data-key="Backspace" aria-label="Letzte Ziffer löschen">⌫</button>
      <button type="button" data-key="Escape" aria-label="Abbrechen">✕</button>
      <button type="button" class="primary" data-key="Enter">OK</button>
      <div class="number-pad-operators" hidden>
        <button type="button" data-key="+">+</button>
        <button type="button" data-key="subtract">−</button>
        <button type="button" data-key="*">×</button>
        <button type="button" data-key="/">÷</button>
      </div>
      <button type="button" class="number-pad-formula" hidden>Formel eingeben</button>
    </div>`;
  const label = panel.querySelector('.number-pad-label');
  const output = panel.querySelector('output');
  const error = panel.querySelector('.number-pad-error');
  const minus = panel.querySelector('[data-key="−"]');
  const formula = panel.querySelector('.number-pad-formula');
  const operators = panel.querySelector('.number-pad-operators');
  let current;
  let formulaInput;
  let scrollSpace;

  function releaseScrollSpace() {
    if (!scrollSpace) return;
    scrollSpace.container.style.paddingBlockEnd = scrollSpace.padding;
    scrollSpace = undefined;
  }

  function reserveScrollSpace(anchor, height) {
    for (let container = anchor.parentElement; container && container !== document.body;
      container = container.parentElement) {
      const style = getComputedStyle(container);
      if (!['auto', 'scroll'].includes(style.overflowY)) continue;
      scrollSpace = {container, padding: container.style.paddingBlockEnd};
      container.style.paddingBlockEnd = Number.parseFloat(style.paddingBlockEnd) + height + 'px';
      return;
    }
  }

  function positionPanel(tryScroll = false) {
    if (!current) return;
    const { anchor } = current;
    if (!anchor.isConnected || !anchor.getClientRects().length) {
      close();
      return;
    }

    const gap = 8;
    panel.style.maxHeight = '';
    const popup = panel.getBoundingClientRect();
    let target = anchor.getBoundingClientRect();
    if (tryScroll && target.bottom + popup.height + 2 * gap > innerHeight) {
      anchor.scrollIntoView({ block: 'start', inline: 'nearest', behavior: 'instant' });
      target = anchor.getBoundingClientRect();
      if (target.bottom + popup.height + 2 * gap > innerHeight) {
        reserveScrollSpace(anchor, popup.height + 2 * gap);
        anchor.scrollIntoView({ block: 'start', inline: 'nearest', behavior: 'instant' });
        target = anchor.getBoundingClientRect();
      }
    }
    if (target.bottom <= 0 || target.top >= innerHeight) {
      close();
      return;
    }

    const below = Math.max(0, innerHeight - target.bottom - 2 * gap);
    const above = Math.max(0, target.top - 2 * gap);
    const openBelow = below >= popup.height || below >= above;
    const available = openBelow ? below : above;
    const y = openBelow ? target.bottom + gap : target.top - gap - Math.min(popup.height, available);
    const x = Math.max(gap, Math.min(target.left, innerWidth - popup.width - gap));
    panel.style.top = y + 'px';
    panel.style.left = x + 'px';
    panel.style.maxHeight = available + 'px';
  }

  function render() {
    output.textContent = current.value.replace('.', ',') || ' ';
    output.classList.toggle('replace-on-type', current.replace);
    error.hidden = true;
  }

  function close(restoreFocus = false) {
    if (!current) return;
    const { anchor } = current;
    current = undefined;
    panel.hidePopover?.();
    panel.hidden = true;
    panel.remove();
    releaseScrollSpace();
    if (restoreFocus && anchor.isConnected) anchor.focus({ preventScroll: true });
  }

  async function key(value) {
    if (!current || current.busy) return;
    if (value === 'Escape') { close(true); return; }
    if (value === 'Enter') {
      const entry = current;
      entry.busy = true;
      try {
        if (entry.value !== entry.initial) {
          if (!entry.arithmetic && !decimalNumber.test(entry.value)) throw Error('Bitte eine Zahl eingeben.');
          const result = entry.arithmetic
            ? parseSketchDirectMeasure(entry.value, Number(entry.initial))
            : Number(entry.value.replace(',', '.'));
          await entry.accept(result);
        }
        if (current === entry) close(true);
      } catch (failure) {
        if (current !== entry) return;
        error.textContent = failure.message;
        error.hidden = false;
        positionPanel();
      } finally {
        entry.busy = false;
      }
      return;
    }
    const previous = current.replace ? '' : current.value;
    if (value === 'Backspace') {
      current.value = previous.slice(0, -1);
    } else if (current.arithmetic && ['+', 'subtract', '*', '/'].includes(value)) {
      if (value === 'subtract' && !previous) return;
      current.value = previous + (value === 'subtract' ? '-' : value);
    } else if (value === '-' || value === '−') {
      if (!current.signed) return;
      const number = current.value;
      current.value = current.replace ? '-' : number.startsWith('-') ? number.slice(1) : '-' + number;
    } else if (value === '.' || value === ',') {
      const term = previous.split(/[+*/-]/).at(-1);
      if (/[.,]/.test(term)) return;
      current.value = previous + (term === '' ? '0,' : ',');
    } else if (previous.length < 16) {
      current.value = previous + value;
    }
    current.replace = false;
    render();
  }

  function open({ anchor, value, caption, accept, signed = false, allowFormula = false, arithmetic = false }) {
    if (current) close();
    current = { anchor, initial: value, value, accept, signed, arithmetic, replace: true };
    label.textContent = caption;
    minus.disabled = !signed;
    formula.hidden = !allowFormula;
    operators.hidden = !arithmetic;
    render();
    panel.hidden = false;
    (anchor.closest('dialog[open]') ?? document.body).append(panel);
    panel.showPopover?.();
    positionPanel(true);
    if (current) panel.focus({ preventScroll: true });
  }

  formula.addEventListener('click', () => {
    const input = current?.anchor;
    if (!input?.isConnected) return;
    close();
    formulaInput = input;
    input.inputMode = 'text';
    input.addEventListener('blur', () => {
      input.inputMode = 'none';
      formulaInput = undefined;
    }, {once: true});
    input.focus({preventScroll: true});
    input.select();
  });

  const editableField = numberField + ', ' + sketchFormulaField;
  pad = { open, closeFor(anchor) { if (current?.anchor === anchor) close(); } };
  document.addEventListener('pointerdown', event => {
    const input = event.target.closest(editableField) ?? event.target.closest('label')?.control;
    if (input?.matches(editableField) && input !== formulaInput)
      input.inputMode = usesTabletNumberPad(event) ? 'none' : 'decimal';
    if (current && !current.busy && !panel.contains(event.target)) close();
  }, true);
  document.addEventListener('click', event => {
    const input = event.target.closest(editableField);
    if (!usesTabletNumberPad(event) || !input || input === formulaInput || input.readOnly || input.matches(':disabled')) return;
    input.inputMode = 'none';
    open({
      anchor: input,
      value: input.value,
      caption: input.getAttribute('aria-label') || input.labels?.[0]?.textContent.trim() || 'Maß',
      signed: !input.min || Number(input.min) < 0,
      allowFormula: input.matches(sketchFormulaField),
      accept(value) {
        if (input.min && value < Number(input.min)) throw Error(`Mindestwert ${input.min}`);
        if (input.max && value > Number(input.max)) throw Error(`Höchstwert ${input.max}`);
        input.value = String(value);
        input.dispatchEvent(new Event('input', { bubbles: true }));
        input.dispatchEvent(new Event('change', { bubbles: true }));
      },
    });
  });
  panel.addEventListener('click', event => {
    const value = event.target.closest('[data-key]')?.dataset.key;
    if (value) key(value);
  });
  panel.addEventListener('keydown', event => {
    if (event.altKey || event.ctrlKey || event.metaKey ||
        !(/^(\d|[.,-]|Backspace|Escape|Enter)$/.test(event.key) ||
          current?.arithmetic && /^[+*/]$/.test(event.key))) return;
    if (event.key === 'Enter' && event.target.closest('button')) return;
    event.preventDefault();
    event.stopPropagation();
    key(event.key === '-' && current?.arithmetic && !current.replace && current.value ? 'subtract' : event.key);
  });
  document.addEventListener('close', event => { if (event.target.contains(panel)) close(); }, true);
  document.addEventListener('scroll', event => {
    if (current && !panel.contains(event.target)) positionPanel();
  }, true);
  window.addEventListener('resize', () => positionPanel());
  window.addEventListener('mini-background', () => close());
  window.addEventListener('mini-back', event => {
    if (!current) return;
    event.stopImmediatePropagation();
    close(true);
  }, true);
}

export function openTabletDimensionPad(options) {
  pad.open(options);
}

export function closeTabletDimensionPad(anchor) {
  pad?.closeFor(anchor);
}
