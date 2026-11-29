// All dimensions and circle definitions remain editable in the shared sketch editor.
export const templates = {
  plate: 'Montageplatte',
  flange: 'Rundflansch',
  sleeve: 'Distanzhülse',
};

export function templateSketch(key) {
  if (!Object.hasOwn(templates,key)) throw Error('Unbekannte Vorlage.');
  const elements = [], loops = [];
  function loop(role, curves) {
    const id = 'loop-' + (loops.length + 1);
    const ids = curves.map((curve,index) => {
      const elementId = id + '-' + (index + 1);
      elements.push({...curve,id:elementId,construction:false});
      return elementId;
    });
    loops.push({id,role,elements:ids});
  }
  function circle(role,center,diameter) {
    loop(role,[{type:'circle',center,diameter}]);
  }
  let parameters;
  if (key === 'plate') {
    parameters = {breite:80,tiefe:50,hoehe:6,rand:10,bohrung:6};
    const corners = [['-breite/2','-tiefe/2'],['breite/2','-tiefe/2'],['breite/2','tiefe/2'],['-breite/2','tiefe/2']];
    loop('outer',corners.map((start,i)=>({type:'line',start,end:corners[(i+1)%4]})));
    for (const x of ['rand-breite/2','breite/2-rand'])
      for (const y of ['rand-tiefe/2','tiefe/2-rand']) circle('hole',[x,y],'bohrung');
  } else {
    parameters = key === 'flange'
      ? {aussen:80,innen:30,hoehe:8,lochkreis:58,bohrung:6}
      : {aussen:18,innen:8,hoehe:22};
    circle('outer',['0','0'],'aussen');
    circle('hole',['0','0'],'innen');
    if (key === 'flange') {
      for (const center of [['lochkreis/2','0'],['0','lochkreis/2'],['-lochkreis/2','0'],['0','-lochkreis/2']])
        circle('hole',center,'bohrung');
    }
  }
  return {version:2,kind:'profile',dimensions:{height:'hoehe'},elements,loops,
    variables:Object.entries(parameters).map(([name,value])=>({name,value:String(value)}))};
}
