import {defineConfig} from 'vite'
export default defineConfig({base:'./',css:{postcss:{plugins:[]}},plugins:[{name:'mini-app-local-assets',enforce:'post',transformIndexHtml:html=>html.replace(/ crossorigin/g,'')}],build:{assetsInlineLimit:4096}})
