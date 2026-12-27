// SVG coordinates are paper millimetres. Compensate for both sheet scale and WebView zoom.
export function actualCssScale(nativePxPerMm, dpr, zoom, paperScale) {
  if (
    ![nativePxPerMm, dpr, zoom, paperScale].every(
      (n) => Number.isFinite(n) && n > 0,
    )
  )
    throw Error("Displaymaßstab ist nicht verfügbar.");
  return nativePxPerMm / (dpr * zoom * paperScale);
}

export async function showDrawingViewer(
  bridge,
  { svg, name, notice = "", sheet, actual = false, canSave = true },
) {
  const dialog = document.createElement("dialog");
  dialog.style.cssText =
    "width:98vw;max-width:98vw;height:96vh;max-height:96vh;padding:12px;box-sizing:border-box;overflow:hidden";
  dialog.innerHTML =
    '<div style="display:flex;align-items:center;gap:8px;flex-wrap:wrap;justify-content:flex-start"><strong>Technische Zeichnung</strong>' +
    '<button title="Originalgröße auf dem Bildschirm">1:1</button><button>Einpassen</button><button aria-label="Verkleinern">−</button><button aria-label="Vergrößern">+</button>' +
    '<button class="primary">SVG speichern …</button><button>Schließen</button></div>' +
    '<div style="display:flex;align-items:center;gap:14px;min-height:32px;margin:6px 0"><span role="status"></span><span hidden style="flex:none;border:solid currentColor;border-width:0 1px 2px;box-sizing:border-box;text-align:center;line-height:19px;font-size:13px">50 mm</span></div>' +
    '<div style="overflow:auto;flex:1;min-height:0;width:100%;background:#e5e9ec;overscroll-behavior:contain;touch-action:pan-x pan-y"><div style="display:grid;place-items:center;min-height:100%;min-width:100%;width:max-content"></div></div>';
  const [one, fit, minus, plus, save, close] =
    dialog.querySelectorAll("button");
  const [status, ruler] = dialog.querySelectorAll("span");
  const paper = dialog.lastElementChild,
    center = paper.firstElementChild;
  center.innerHTML = svg;
  const graphic = center.firstElementChild;
  graphic.style.cssText =
    "display:block;background:white;max-width:none;max-height:none;flex:none;margin:0";
  const view = graphic.viewBox.baseVal;
  const { width, height } = view,
    scale = Number(graphic.dataset.paperScale ?? sheet?.scale);
  const focus =
    sheet?.views?.find((v) => v.kind === "top" && !v.scale) ??
    sheet?.views?.find((v) => !v.scale);
  const fx = focus
    ? focus.position[0] +
      ((focus.projection.bounds.min[0] + focus.projection.bounds.max[0]) / 2) *
        scale
    : Number(graphic.dataset.focusX ?? width / 2);
  const fy = focus
    ? focus.position[1] -
      ((focus.projection.bounds.min[1] + focus.projection.bounds.max[1]) / 2) *
        scale
    : Number(graphic.dataset.focusY ?? height / 2);
  let mode = "fit",
    unit,
    display,
    frame;
  function paint() {
    if (!dialog.open) return;
    const real = mode === "actual",
      zoom = window.visualViewport?.scale || 1;
    one.setAttribute("aria-pressed", String(real));
    one.classList.toggle("active", real);
    ruler.hidden = !real;
    if (real) {
      unit = actualCssScale(
        display.pixelsPerMm,
        window.devicePixelRatio,
        zoom,
        scale,
      );
      ruler.style.width = 50 * unit * scale + "px";
      status.textContent =
        "1:1 am Display · " +
        display.profile +
        " · Korrektur × " +
        display.factor.toLocaleString("de-DE", { maximumFractionDigits: 4 }) +
        " · Zum Verschieben wischen" +
        (sheet?.views.some((v) => v.scale && v.scale !== scale)
          ? " · Detailansichten haben eigenen Maßstab"
          : "");
    } else {
      status.textContent =
        mode === "fit"
          ? notice
          : "Vergrößerte Ansicht · Mit 1:1 zur Originalgröße";
      if (mode === "fit")
        unit = Math.min(
          (paper.clientWidth - 4) / width,
          (paper.clientHeight - 4) / height,
        );
    }
    graphic.style.width = width * unit + "px";
    graphic.style.height = height * unit + "px";
    paper.scrollLeft = fx * unit - paper.clientWidth / 2;
    paper.scrollTop = fy * unit - paper.clientHeight / 2;
  }
  function queue() {
    cancelAnimationFrame(frame);
    frame = requestAnimationFrame(paint);
  }
  async function actualSize() {
    try {
      display = await bridge.drawingDisplayScale();
      if (!display.ok)
        throw Error(display.error || "Displaymaßstab ist nicht verfügbar.");
      actualCssScale(display.pixelsPerMm, window.devicePixelRatio, 1, scale);
      mode = "actual";
      paint();
    } catch (error) {
      status.textContent = error.message;
    }
  }
  one.onclick = actualSize;
  fit.onclick = () => {
    mode = "fit";
    paint();
  };
  minus.onclick = () => {
    mode = "zoom";
    unit = Math.max(0.1, unit / 1.35);
    paint();
  };
  plus.onclick = () => {
    mode = "zoom";
    unit = Math.min(30000 / Math.max(width, height), unit * 1.35);
    paint();
  };
  close.onclick = () => dialog.close();
  save.hidden = !canSave;
  save.onclick = async () => {
    save.disabled = true;
    try {
      const r = await bridge.saveCadDrawing(name + " - Maße", svg);
      status.textContent = r.ok
        ? "Zeichnung als SVG gespeichert."
        : r.error || notice;
    } catch (error) {
      status.textContent = error.message;
    } finally {
      save.disabled = false;
    }
  };
  dialog.addEventListener(
    "close",
    () => {
      cancelAnimationFrame(frame);
      window.removeEventListener("resize", queue);
      window.visualViewport?.removeEventListener("resize", queue);
      dialog.remove();
    },
    { once: true },
  );
  document.body.append(dialog);
  dialog.showModal();
  dialog.style.display = "flex";
  dialog.style.flexDirection = "column";
  window.addEventListener("resize", queue);
  window.visualViewport?.addEventListener("resize", queue);
  paint();
  if (actual) await actualSize();
}
