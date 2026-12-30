import type {Snapshot} from './snapshot.ts'
import type {Publication,PublishConfig,Remote} from './contract.ts'
export type Point={snap:Snapshot,remote:Remote|null,shellHash?:string}
export type Job={config:PublishConfig,record:Publication,current:Point,next:Point,zip:string,work:string}
export type Event={step:'progress'|'error'|'done',message:string}|{step:'current'|'switch',remote:Remote,shellHash?:string}
export function safeError(err:unknown){
  const message=err instanceof Error?err.message:''
  if(!/[ぁ-んァ-ヶ一-龠]/.test(message)||/[\r\n]|[A-Za-z0-9_=-]{34,}|\/Users\/|Bearer |https?:\/\//i.test(message))
    return '処理が完了しませんでした。接続・権限・配信設定・空き容量を確認してください。'
  return message.slice(0,240)
}
