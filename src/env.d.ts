/// <reference types="vite/client" />
// TypeScript tools without the Vue plugin need a module type for .vue imports.
// The project's typecheck uses vue-tsc to validate the components themselves.
declare module '*.vue' {
  import type { DefineComponent } from 'vue'
  const component: DefineComponent
  export default component
}
