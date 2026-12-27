import {defineConfig} from 'vite'
export default defineConfig({base:'./',plugins:[{name:'legacy-webview-asset-tags',enforce:'post',transformIndexHtml:html=>html.replace(/ crossorigin/g,'')}],build:{outDir:'dist'}})
