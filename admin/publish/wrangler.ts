import {execFile, type ExecFileOptions} from 'node:child_process'
import {win32} from 'node:path'
import {promisify} from 'node:util'

// npm creates a shell script and a .cmd shim in .bin on Windows. Neither can
// be passed to execFile directly. Run the installed JS entry with Node and
// keep every argument separate, including paths containing spaces.
export function wranglerCommand(file:string,args:string[],platform=process.platform){
  if(platform==='win32'&&/[/\\]node_modules[/\\]\.bin[/\\]wrangler(?:\.cmd)?$/i.test(file)){
    const js=win32.resolve(win32.dirname(file),'../wrangler/bin/wrangler.js')
    return {exe:process.execPath,args:[js,...args]}
  }
  if(/\.[cm]?js$/i.test(file))return {exe:process.execPath,args:[file,...args]}
  return {exe:file,args}
}
const run=promisify(execFile)
export function runWrangler(file:string,args:string[],options:ExecFileOptions){
  const command=wranglerCommand(file,args)
  return run(command.exe,command.args,{...options,encoding:'utf8',shell:false,windowsHide:true})
}
