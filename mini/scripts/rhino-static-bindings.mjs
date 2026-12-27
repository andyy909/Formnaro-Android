// rhino3dm 9.2 ships Emscripten bindings that compile wrappers at runtime.
// Use static closures so the application can retain its strict script policy.
export function rhinoStaticBindings() {
 return {
  name:'formnaro-rhino-static-bindings', enforce:'pre',
  transform(code,id){
    if (!id.replaceAll('\\','/').endsWith('/rhino3dm.module.js')) return;
    function replaceBlock(start,end,body) {
      const i=code.indexOf(start),j=code.indexOf(end,i+start.length);
      if(i<0||j<0) throw Error('Check rhino3dm binding version before packaging.');
      code=code.slice(0,i)+body+code.slice(j);
    }
    replaceBlock('function createJsInvoker(', 'var heap32VectorToArray=', `
      function craftInvokerFunction(name,types,cls,invoke,fn,asyncFlag) {
        const method=types[1]!==null && cls!==null;
        const stack=usesDestructorStack(types);
        return createNamedFunction(name,function(...args){
          const cleanup=stack?[]:null, first=method?1:2, params=[fn];
          for(let k=first;k<types.length;k++)
            params.push(types[k].toWireType(cleanup,k===1?this:args[k-2]));
          const result=invoke(...params);
          if(cleanup) runDestructors(cleanup);
          else for(let k=first;k<types.length;k++) types[k].destructorFunction?.(params[k-first+1]);
          if(!types[0].isVoid) return types[0].fromWireType(result);
        });
      }
    `);
    replaceBlock('var captures={toValue:Emval.toValue}', 'var functionName=`methodCaller', `
      const invokerFunction=function(handle,methodName,destructorsRef,args){
        const values=argFromPtr.map((read,k)=>read(args+k*GenericWireTypeSize));
        const obj=kind===3?undefined:Emval.toValue(handle);
        let result;
        switch(kind){
          case 0:result=obj(...values);break;
          case 1:result=obj[getStringOrSymbol(methodName)](...values);break;
          case 2:result=Reflect.construct(obj,values);break;
          case 3:result=values.at(-1);break; // emval cast
          default:throw Error('Unsupported Rhino binding');
        }
        if(!retType.isVoid)return emval_returnValue(toReturnWire,destructorsRef,result);
      };
    `);
    if(code.includes('new Function('))throw Error('Unexpected Rhino bindings');
    return {code,map:null};
  }
 };
}
