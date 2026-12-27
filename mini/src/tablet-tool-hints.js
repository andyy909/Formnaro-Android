// Kurze Bedienhinweise für die Android-Oberfläche von Formnaro.
// Die Schlüssel der Kopf- und Werkzeugleisten sind die DOM-ids aus dem Layoutvertrag.

const TOOL_HINTS = {
  // Kopfzeile
  new: 'Beginnt ein leeres Projekt. Speichere den aktuellen Stand vorher.',
  open: 'Öffnet eine Mini-Projektdatei. Der aktuelle Stand wird ersetzt.',
  'ai-open': 'Öffnet den KI-Chat. Wähle dort zuerst Anbieter und Modell.',
  'library-open': 'Öffnet die Teilebibliothek. Wähle ein Teil zum Einfügen.',
  save: 'Speichert das Projekt als Formnaro-Mini-Datei auf diesem Gerät.',
  'theme-toggle': 'Wechselt zwischen hellem und dunklem Bildschirm.',
  'settings-open': 'Öffnet die Einstellungen für Allgemein, Layout, KI und Hinweise.',

  // Werkzeugleiste
  copy: 'Merkt die markierten Teile in der Zwischenablage. Zuerst markieren.',
  paste: 'Fügt kopierte Teile versetzt ein. Vorher Teile kopieren.',
  duplicate: 'Erstellt versetzte Kopien der markierten Teile. Zuerst markieren.',
  delete: 'Löscht die markierten Teile. Rückgängig stellt sie wieder her.',
  undo: 'Nimmt den letzten Schritt zurück.',
  redo: 'Stellt den zuletzt zurückgenommenen Schritt wieder her.',
  'show-all': 'Blendet alle ausgeblendeten Teile wieder ein.',
  'visibility-tool': 'Öffnet das Menü zum Ausblenden oder Einblenden von Teilen.',
  group: 'Verbindet markierte Körper. Lochformen schneiden Material aus.',
  ungroup: 'Löst eine Gruppe in ihre Ursprungsteile auf. Zuerst die Gruppe markieren.',
  'align-tool': 'Richtet mindestens zwei markierte Teile an einer Kante aus.',
  'align-options': 'Zeigt die Ausrichtoptionen. Erst Ausrichten starten und Teile markieren.',
  'mirror-tool': 'Öffnet das Spiegeln-Menü. Wähle danach die Spiegelachse.',
  place: 'Setzt genau ein markiertes Teil mit einem Tipp auf eine Fläche.',
  measure: 'Misst Breite, Höhe und Tiefe der markierten Teile in Millimetern.',
  drop: 'Setzt die markierten Teile mit der Unterseite auf die Bodenebene.',
  repair: 'Prüft markierte Netze und schließt einfache Lücken automatisch.',
  import: 'Lädt eine STL-, STEP- oder Projektdatei. Das Format erkennt die Datei.',
  export: 'Speichert die markierten Körper als STL-Datei in Millimetern.',

  // Tablet-Bedienung
  'tablet-shapes': 'Zeigt die Formenleiste. Tippe eine Form zum Platzieren an.',
  'tablet-tree': 'Zeigt den Baugruppenbaum mit allen Teilen und Gruppen.',
  'tablet-joints': 'Zeigt die Gelenke. Zuerst ein CAD-Projekt mit Gelenken öffnen.',
  'tablet-properties': 'Zeigt Maße, Farbe und Lochform des markierten Teils.',
  'tablet-view': 'Schaltet die Fingerbedienung zwischen Bearbeiten und Drehen um.',
  'tablet-multi': 'Schaltet die Mehrfachauswahl um. Tippe danach mehrere Teile an.',
  'tablet-sketch': 'Öffnet die 2D-Skizze. Zeichne eine Kontur und extrudiere sie.',
  'tablet-sketchbook': 'Öffnet den Skizzenblock für freie Handskizzen.',
  'tablet-templates': 'Wählt eine CAD-Vorlage. Die Skizze öffnet sich zum Anpassen.',
  'tablet-gestures': 'Öffnet die Gesteneinstellungen für Finger, Stift und Ansicht.',
  'tablet-face-sketches': 'Öffnet vom PC gesendete Flächenskizzen. Erscheint nur bei Eingang.',
  'tablet-cad-project': 'Öffnet das CAD-Projekt mit Baum, Flächen und Bohrungen.',
  'tablet-sketch-hidden-edges': 'Blendet die verdeckten Kanten des Bezugskörpers als Führungslinie in der Skizze ein oder aus.',

  // Ansicht
  move: 'Verschiebt das markierte Teil am Achsenpfeil. Zuerst markieren.',
  rotate: 'Dreht das markierte Teil um die Achsen. Zuerst markieren.',
  'tablet-send-part': 'Koppelt den PC oder sendet ein markiertes Teil dorthin.',
  fit: 'Passt die Ansicht so an, dass alle Teile sichtbar sind.',
  top: 'Zeigt das Modell von oben in der Draufsicht.',
  iso: 'Zeigt das Modell schräg in der Isometrie-Ansicht.',

  // Skizzenleiste, gefunden über die id
  'sketch-fit': 'Passt die Skizze so an, dass die ganze Kontur sichtbar ist.',
  'sketch-undo': 'Nimmt den letzten Zeichenschritt in der Skizze zurück.',
  'sketch-redo': 'Stellt den zuletzt zurückgenommenen Zeichenschritt wieder her.',
  'sketch-preview': 'Berechnet die 3D-Vorschau der gezeichneten Kontur.',
  'sketch-apply': 'Übernimmt die Kontur als Körper. Prüfe vorher die Vorschau.',
  'sketch-cancel': 'Schließt die Skizze ohne Übernahme in das Modell.',
};

// Formenkacheln aus `#palette`; der Schlüssel ist `data-shape`.
const SHAPE_HINTS = {
  box: 'Bereitet einen Quader vor. Tippe auf eine Fläche; Maße folgen in den Eigenschaften.',
  cylinder: 'Bereitet einen Zylinder vor. Tippe auf eine Fläche; Durchmesser und Höhe folgen.',
  sphere: 'Bereitet eine Kugel vor. Tippe auf eine Fläche; der Durchmesser folgt.',
  cone: 'Bereitet einen Kegel vor. Tippe auf eine Fläche; Durchmesser und Höhe folgen.',
  roundbox: 'Bereitet einen Rundquader vor. Tippe auf eine Fläche; Radius und Maße folgen.',
  tube: 'Bereitet ein Rohr vor. Tippe auf eine Fläche; Wandstärke und Durchmesser folgen.',
  hexagon: 'Bereitet ein Sechseck vor. Tippe auf eine Fläche; Größe und Höhe folgen.',
  pyramid: 'Bereitet eine Pyramide vor. Tippe auf eine Fläche; Grundfläche und Höhe folgen.',
  torus: 'Bereitet einen Ring vor. Tippe auf eine Fläche; Durchmesser und Ringstärke folgen.',
  star: 'Bereitet einen Stern vor. Tippe auf eine Fläche; Zacken und Größe folgen.',
  heart: 'Bereitet ein Herz vor. Tippe auf eine Fläche; Größe und Tiefe folgen.',
  halfSphere: 'Bereitet eine Halbkugel vor. Tippe auf eine Fläche; der Durchmesser folgt.',
};

// Schaltflächen der Skizzenleiste tragen keinen eindeutigen Schlüssel; ihr aria-label genügt.
const LABEL_HINTS = {
  'Stift erkennen': 'Erkennt Linie, Bogen, Kreis oder Langloch. Kurz halten und zum Einfügen abheben.',
  'Linie zeichnen': 'Zeichnet eine gerade Linie zwischen zwei Punkten mit Fang.',
  'Kreis zeichnen': 'Zeichnet einen Kreis. Wähle vorher Außen oder Loch als Rolle.',
  'Kreis durch 3 Punkte': 'Zeichnet einen Kreis durch drei angetippte Punkte.',
  'Rechteck zeichnen': 'Zeichnet ein Rechteck aus zwei gegenüberliegenden Ecken.',
  'Dreipunktbogen zeichnen': 'Zeichnet einen Bogen durch Start-, Mittel- und Endpunkt.',
  'Hilfslinie zeichnen': 'Zeichnet eine Hilfslinie. Sie gehört nicht zur fertigen Kontur.',
  'Punkte wählen und ziehen': 'Wählt Konturpunkte aus und zieht sie an eine neue Stelle.',
  'Kontur verschieben': 'Verschiebt die gewählte Kontur mit Finger oder Stift.',
  'Größe ändern': 'Skaliert die gewählte Kontur über einen Griff.',
  Ausrichten: 'Richtet markierte Konturen an den X- und Y-Punkten oder an einer festen Referenz aus.',
  Gruppieren: 'Verbindet markierte Konturen zu einer gemeinsam verschiebbaren Gruppe.',
  'Gruppe lösen': 'Löst die gewählte Gruppe in ihre einzelnen Konturen auf.',
  Kopieren: 'Kopiert die ausgewählte Skizzengeometrie in die Zwischenablage.',
  Einfügen: 'Fügt eine versetzte Kopie der Skizzengeometrie ein.',
  'Skizzenleiste anpassen': 'Öffnet die Einstellungen für Position und Reihenfolge der Skizzenwerkzeuge.',
  'Ansicht verschieben und zoomen': 'Verschiebt die Skizzenansicht und zoomt mit zwei Fingern.',
  Einpassen: 'Passt die Skizze so an, dass die ganze Kontur sichtbar ist.',
  Rückgängig: 'Nimmt den letzten Zeichenschritt in der Skizze zurück.',
  Wiederholen: 'Stellt den zuletzt zurückgenommenen Zeichenschritt wieder her.',
  'Raster einstellen': 'Öffnet die Rastereinstellungen mit Abstand und Fangpunkten.',
  'Maße und Details': 'Blendet Maße, Konturrolle und Rastereinstellungen ein oder aus.',
  'Maße': 'Zeichnungsmaße (Länge, Radius, Durchmesser) ein- oder ausblenden.',
  'Ecken verrunden': 'Zwei gerade Kanten antippen und den Verrundungsradius eingeben.',
  'Kante stutzen': 'Zu stutzende Kante antippen, dann die Schnittkante.',
  'Kontur versetzen': 'Geschlossene Kontur antippen, Abstand ziehen und bestätigen.',
  'Zeichnen üben': 'Startet eine Übung mit Schritt-für-Schritt-Anleitung.',
};

function attribute(element, name) {
  return typeof element?.getAttribute === 'function' ? element.getAttribute(name) : null;
}

function clean(value) {
  if (typeof value !== 'string') return null;
  const text = value.trim();
  return text ? text : null;
}

function labelHint(label) {
  if (!label) return null;
  // Die Raster-Schaltfläche hängt ihren Abstand an: „Raster einstellen · 5 mm“.
  const base = label.split(' · ')[0].trim();
  const exact = LABEL_HINTS[base];
  if (exact) return exact;
  // Der Panel-Schalter wechselt zwischen „einblenden“ und „ausblenden“.
  const toggle = base.replace(/ (ein|aus)blenden$/, '').trim();
  return toggle === base ? null : LABEL_HINTS[toggle] ?? null;
}

// Liefert den kurzen Hinweis zu einem Element der Android-Oberfläche.
export function tabletToolHint(element) {
  if (!element) return null;
  const control = typeof element.closest === 'function'
    ? element.closest('button, select, [data-shape]') ?? element
    : element;

  const hint = TOOL_HINTS[control.id]
    ?? SHAPE_HINTS[attribute(control, 'data-shape')]
    ?? labelHint(clean(attribute(control, 'aria-label')));
  if (hint) return hint;

  return clean(attribute(control, 'title')) ?? clean(attribute(control, 'aria-label'));
}
