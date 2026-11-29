export function tabletDrillFeature(node, allowPattern = false) {
  const source = node?.source === 'finish' && node.children?.length === 1 ? node.children[0] : node;
  const drill = source?.drill;
  if (drill?.kind === 'plain' && [1, 2].includes(drill.version) && ['depth', 'through'].includes(drill.termination)
      && (allowPattern || !drill.pattern) && !drill.stop && !source.finish && !source.partition && !source.extraction && !source.modeling
      && !source.suppressed && source.solid !== false && source.children?.length === 1 && source.children[0].source === 'native')
    return source;
  return null;
}

export function tabletDrillMode(node) {
  if (tabletDrillFeature(node)) return 'edit';
  if (node?.source !== 'native') return null;
  const {type, size, params} = node.recipe ?? {};
  if (type === 'box' || (type === 'cylinder' && Array.isArray(size) && size[0] === size[1]
      && (!params?.edgeSize || params.edgeStyle === 'none'))) return 'pick';
  return null;
}
