// Public UI types contain summaries only. Provider session data stays in the worker.
export type Target='aws'|'cloudflare'
export type AwsConfig={domain:string,account:string,bucket:string,region:string,distribution:string,functionName:string,profile?:string,configFile?:string,loginDir?:string,concurrency?:number}
export type CloudflareConfig={domain:string,account:string,bucket:string,project:string,branch:string,limiter:string,wrangler:string,configHome?:string}
export type PublishConfig={canonical:string, aws?:AwsConfig, cloudflare?:CloudflareConfig}
export type Release={id:string,dir:string,version:string,articles:number,js:string,css:string,groups?:{id:string,count:number}}
export type Progress=(message:string)=>void
export type Remote={key:string,state:string,prior?:Remote}

export type Counts={works:number,articles:number,characters:number}
export type Summary=Counts & {id:string,at:string,programVersion?:string,programId?:string}
export type Change={id:string,title:string,author:string,kind:'add'|'edit'|'delete',delta:number,fields:string[]}
export type PublishMode='works'|'program'|'full'
export type Action='deploy'|'rollback'|'verify'|'login'
export type Publication={id:string, target:Target, action:Action,mode?:PublishMode,uiOnly?:boolean,at:string,finished?:string,status:'running'|'success'|'failed'|'interrupted',message:string,release?:Summary,changes:Change[],switched:boolean}
export type Destination={
  target:Target,domain:string,configured:boolean,login:boolean,blocked?:string,programBlocked?:string,
  modeTokens:Record<PublishMode,string>,
  current:Summary|null,previous:Summary|null,changes:Change[],rollbackChanges:Change[],token:string
}
export type PublishState={
  version:string,preview:Summary|null,stale:boolean,building:boolean,
  targets:Destination[],busy:boolean,records:Publication[],error?:string
}
export type PublishRequest={action:Action,mode?:PublishMode,targets:Partial<Record<Target,string>>}
