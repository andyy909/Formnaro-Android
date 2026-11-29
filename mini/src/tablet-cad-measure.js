export const measureAxes = Object.freeze(['X', 'Y', 'Z']);
const drillWords = {eine:1,zwei:2,drei:3,vier:4,fünf:5,sechs:6,sieben:7,acht:8,neun:9,zehn:10};

export function drillChangeFromQuestion(question) {
  const match = /^\s*(?:ändere|setze)\s+(?:die\s+)?(eine|zwei|drei|vier|fünf|sechs|sieben|acht|neun|zehn|\d{1,2})\s+bohrung(?:en)?\s+auf\s+(?:ø\s*)?(\d+(?:[.,]\d+)?)\s*mm\s*[.!]?\s*$/iu.exec(question);
  if (!match) return null;
  const count = drillWords[match[1].toLowerCase()] ?? Number(match[1]);
  const diameter = Number(match[2].replace(',','.'));
  return {count,diameter};
}

export function axisFromThicknessQuestion(question) {
  if (!/\b(?:dick|dicke|thick|thickness)\b/i.test(question))
    throw Error('Die CAD-Auskunft versteht Fragen zur Dicke sowie eindeutige Änderungen von Bohrungsdurchmessern.');
  const axes = new Set((question.match(/\b[xyz]\b/gi) ?? []).map(axis => axis.toUpperCase()));
  if (axes.size > 1) throw Error('Bitte eine einzige Messachse nennen.');
  return axes.values().next().value ?? 'shortest';
}

const millimetres = new Intl.NumberFormat('de-DE', {maximumSignificantDigits: 8});

function formatThickness(measurement) {
  const {name, value, unit, axis, axisChoice} = measurement;
  const measured = `„${name || 'Ausgewählter Körper'}“ misst ${millimetres.format(value)} ${unit} entlang der ${axis}-Achse.`;
  return axisChoice === 'shortest'
    ? measured + ' Das ist die kleinste gemessene Ausdehnung im Weltkoordinatensystem.'
    : measured;
}

export async function answerThicknessQuestion(question, {request, revision, targetId}) {
  const axis = axisFromThicknessQuestion(question);
  const context = await request('project.context', {revision, targetId});
  const selected = context.selection[0];
  if (!selected) throw Error('Wähle zuerst einen sichtbaren CAD-Körper.');
  const measurement = await request('project.measure', {revision: context.revision, targetId: selected.rootId, axis});
  return {answer: formatThickness(measurement), context, measurement};
}
