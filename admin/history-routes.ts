import type { Library } from './store.ts'
import { AdminError } from './types.ts'

// The caller verifies local origin, host and JSON request headers before passing POST.
export function historyRoute(library:Library, method:string, path:string,
                             data?:Record<string,unknown>): unknown | undefined {
  const match=/^\/api\/history\/([a-zA-Z0-9_-]{1,100})(?:\/([1-9]\d{0,14}))?$/.exec(path)
  if(!match)return undefined
  const [,id,target]=match
  if(method==='GET'||method==='HEAD')return target ? library.revision(id,Number(target)) : library.history(id)
  if(method==='POST'&&target){
    const expected=data?.version
    if(typeof expected!=='number'||!Number.isSafeInteger(expected)||expected<1) {
      throw new AdminError(400,'現在の版番号を確認してください。')
    }
    return library.restore(id,expected,Number(target))
  }
  throw new AdminError(405,'この操作には対応していません。')
}
