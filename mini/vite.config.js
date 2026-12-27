import {defineConfig} from 'vite';
import {rhinoStaticBindings} from './scripts/rhino-static-bindings.mjs';
import {fileURLToPath} from 'node:url';
export default defineConfig({plugins:[rhinoStaticBindings()],optimizeDeps:{exclude:['rhino3dm']},
  root:fileURLToPath(new URL('.',import.meta.url)),base:'./',
  build:{outDir:'dist',emptyOutDir:true,target:'chrome140'},
  worker:{format:'es'},
});
