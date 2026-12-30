<script setup lang="ts">
import { computed, h, nextTick, onBeforeUnmount, onMounted, ref, shallowRef } from 'vue'
import { api, num, safeLink } from './api'
import type { Action, Change, Destination, Publication, PublishMode, PublishRequest, PublishState, Summary, Target } from './publish/contract'
import Icon from './Icon.vue'
import './publish.css'

const emit=defineEmits<{back:[];build:[];pending:[value:boolean]}>()
const names:Record<Target,string>={aws:'AWS版',cloudflare:'クラウドフレア版'}
const actions:Record<Action,string>={deploy:'公開',rollback:'前回版へ復元',verify:'動作確認',login:'ログイン'}
const modes:Record<PublishMode,{title:string;description:string;confirmation:string}>={
  works:{title:'作品の更新',description:'作品を追加・編集・削除したとき',confirmation:'変更した作品を含む静的版と検索索引を公開します。'},
  program:{title:'プログラムのみ更新',description:'作品を変えずに検索や表示を改善するとき',confirmation:'公開中の作品と検索索引を使い、プログラムだけを更新します。'},
  full:{title:'全体の再構築',description:'検索索引を含めて文庫全体を配信し直すとき',confirmation:'確認した静的版を使い、作品・検索索引・プログラムをまとめて公開します。作品の変更がなくても全体を処理します。'}
}
const operation=(r:Publication)=>r.action!=='deploy'?actions[r.action]:
  r.mode?modes[r.mode].title:r.uiOnly?'画面更新（旧方式）':actions.deploy
const version=(v:string)=>v.startsWith('v')?v:'v'+v
const program=(s:Summary)=>[s.programVersion&&version(s.programVersion),s.programId&&'ビルド '+s.programId].filter(Boolean).join(' ・ ')||'版の記録なし'
const sameRelease=(a:Summary|undefined|null,b:Summary)=>a?.id===b.id&&a.programId===b.programId&&a.programVersion===b.programVersion
const kinds:Record<Change['kind'],string>={add:'追加',edit:'編集',delete:'削除'}
const date=(at:string)=>at?new Date(at).toLocaleString('ja-JP',{year:'numeric',month:'2-digit',day:'2-digit',hour:'2-digit',minute:'2-digit'}):''
const counts=(s:Summary)=>num(s.works)+'作品・'+num(s.articles)+'節・'+num(s.characters)+'文字'
const delta=(n:number)=>(n>0?'+':'')+num(n)+'字'
const statusText=(r:Publication)=>{
  if(r.status==='running')return '実行中'
  if(r.status==='interrupted')return '中断'
  if(r.status==='failed')return r.switched?'切替後にエラー':'失敗'
  return r.action==='login'?'完了':'動作確認済み'
}
function lastCheck(d:Destination) {
  const check=state.value?.records.find(r=>r.target===d.target&&d.current&&sameRelease(r.release,d.current)&&
    (r.action==='verify'||r.switched))
  if(!check||check.status==='running')return ''
  return check.status==='success'?'動作確認済み　'+date(check.finished||check.at):'動作確認を再実行してください'
}
function changeSummary(list:Change[]){
  return (Object.keys(kinds) as Change['kind'][]).map(k=>kinds[k]+' '+num(list.filter(c=>c.kind===k).length)+'件').join('　')
}
// Use the same before/after details in the preview, final confirmation and journal.
function ChangeList({list}:{list:Change[]}){
  return h('div',{class:'pub-changes'},[
    h('p',{class:'pub-totals'},changeSummary(list)),
    h('ul',{'aria-label':'変更する作品',tabindex:list.length>4?0:undefined},list.map(c=>
      h('li',{key:c.id},[
        h('b',{class:'pub-kind kind-'+c.kind},kinds[c.kind]),
        h('div',[h('strong',c.title),h('small',[c.author,...c.fields].filter(Boolean).join('　／　'))]),
        h('span',delta(c.delta))
      ])
    ))
  ])
}

const state=shallowRef<PublishState>()
const mode=ref<PublishMode>('works')
const checking=ref(false), latestVersion=ref(''), checkError=ref('')
async function checkVersion(){
  if(checking.value)return
  checking.value=true
  checkError.value=''
  latestVersion.value=''
  try{latestVersion.value=(await api.latestProgram()).version}
  catch(e){checkError.value=message(e)}
  finally{checking.value=false}
}
const selected=ref<Target[]>([])
const selection=computed(()=>state.value?.targets.filter(d=>selected.value.includes(d.target))??[])
const sending=ref(false), failure=ref(''), actionError=ref('')
const busy=computed(()=>sending.value||!!state.value?.busy)
const current=computed(()=>state.value?.preview)
const active=computed(()=>state.value?.records.filter(r=>r.status==='running')??[])
const limit=ref(10)
const dialog=ref<HTMLDialogElement>()
type Review={sites:Destination[];preview:Summary}&({action:'deploy';mode:PublishMode}|{action:'rollback'})
const review=shallowRef<Review>()
const problem=computed(()=>{
  if(!state.value||failure.value)return '公開情報を確認できません。'
  if(state.value.building)return '静的版を生成しています。完了後に公開できます。'
  if(!current.value)return '公開する静的版がありません。静的プレビューで生成してください。'
  if(state.value.stale)return '静的版が古くなっています。「静的プレビュー」で再生成してください。'
  return ''
})
function blocked(d:Destination) {
  if(d.blocked)return d.blocked
  if(mode.value==='program'){
    if(d.changes.length)return '未公開の作品変更があります。「作品の更新」か「全体の再構築」を選んでください。'
    return d.programBlocked
  }
  return ''
}
function selectable(d:Destination) {
  return d.configured&&!problem.value&&!blocked(d)&&!!d.modeTokens?.[mode.value]&&(mode.value!=='works'||d.changes.length>0)
}
const canPublish=computed(()=>!busy.value&&selection.value.length>0&&selection.value.length===selected.value.length&&selection.value.every(selectable))
const guidance=computed(()=>{
  if(busy.value)return ['処理が終わるまでお待ちください','進捗と結果は公開履歴で確認できます。']
  if(!state.value?.targets.some(d=>d.configured))return ['公開先が未設定です','このPCで公開先を設定すると、変更内容を確認できます。']
  if(problem.value)return ['公開の準備ができていません','最新の静的版と公開先を確認できると、公開に進めます。']
  if(!state.value.targets.some(selectable))return state.value.targets.some(d=>d.configured&&blocked(d))
    ?['この方法で公開できるサイトがありません','公開先ごとの案内を確認してください。']
    :['作品の変更はありません','検索や表示の修正を反映するには「プログラムのみ更新」を選んでください。']
  if(selection.value.length&&!canPublish.value)return ['公開先を選び直してください','この方法で公開できるサイトだけを選んでください。']
  return [selection.value.length?selection.value.map(d=>names[d.target]).join('・')+'を選択中':'反映する公開先を選んでください',
    '選んだサイトだけを更新し、公開後に自動で動作を確認します。']
})
const outdated=computed(()=>{
  const draft=review.value, latest=state.value
  if(!draft||!latest)return true
  if(failure.value||latest.busy)return true
  if(draft.action==='deploy'&&(problem.value||draft.mode!==mode.value||!sameRelease(latest.preview,draft.preview)))return true
  return draft.sites.some(d=>{
    const live=latest.targets.find(item=>item.target===d.target)
    if(!live?.configured||d.domain!==live.domain)return true
    return draft.action==='deploy'
      ?!selectable(live)||d.modeTokens[draft.mode]!==live.modeTokens[draft.mode]
      :d.token!==live.token||!sameRelease(live.previous,draft.preview)
  })
})
const message=(e:unknown)=>e instanceof Error?e.message:'公開情報を更新できませんでした。'
let closed=false,timer=0,serial=0
function schedule(){
  clearTimeout(timer)
  if(!closed)timer=window.setTimeout(refresh,state.value?.busy||state.value?.building?1500:12000)
}
async function refresh(){
  if(closed||sending.value)return
  const ticket=++serial
  try{
    const next=await api.publications()
    if(closed||ticket!==serial)return
    state.value=next
    failure.value=''
  }catch(e){if(!closed&&ticket===serial)failure.value=message(e)}
  finally{if(ticket===serial)schedule()}
}
onMounted(()=>{void refresh();window.addEventListener('focus',refresh)})
onBeforeUnmount(()=>{closed=true;clearTimeout(timer);window.removeEventListener('focus',refresh)})

async function openReview(rollback?:Destination){
  if(busy.value||review.value||failure.value)return
  if(rollback){
    if(!rollback.configured||!rollback.previous)return
    review.value={action:'rollback',sites:[rollback],preview:rollback.previous}
  }else{
    if(!canPublish.value||!current.value)return
    review.value={action:'deploy',mode:mode.value,sites:selection.value,preview:current.value}
  }
  actionError.value=''
  await nextTick()
  dialog.value?.showModal()
}
function closeReview(){
  review.value=undefined
  actionError.value=''
}
async function run(action:Action,sites:Destination[]){
  if(busy.value||failure.value||!sites.length)return
  if((action==='deploy'||action==='rollback')&&(!review.value||outdated.value))return
  const targets:PublishRequest['targets']={}
  const reviewedMode=action==='deploy'&&review.value?.action==='deploy'?review.value.mode:undefined
  for(const d of sites)targets[d.target]=reviewedMode?d.modeTokens[reviewedMode]:d.token
  ++serial
  clearTimeout(timer)
  sending.value=true;emit('pending',true)
  actionError.value=''
  try{
    const request:PublishRequest={action,targets}
    if(reviewedMode)request.mode=reviewedMode
    state.value=await api.publish(request)
    if(action==='deploy')selected.value=[]
    if(dialog.value?.open)dialog.value.close()
    await nextTick()
    document.querySelector('.pub-activity, .pub-journal')?.scrollIntoView({block:'nearest'})
  }catch(e){actionError.value=message(e)}
  finally{
    sending.value=false;emit('pending',false)
    if(actionError.value)void refresh()
    else schedule()
  }
}
</script>

<template>
<main class="wrap publication">
  <div class="pub-top">
    <button class="link" @click="emit('back')"><Icon name="back" :size="16"/>作品一覧に戻る</button>
    <div class="pub-version" v-if="state?.version">
      <span>このPCの管理室 {{ version(state.version) }}</span>
      <button class="link" @click="checkVersion" :disabled="checking||busy" title="GitHubで配布版を調べます">{{ checking?'確認中…':'最新版を確認' }}</button>
    </div>
  </div>
  <div role="status" class="pub-version-status">
    <template v-if="state&&(latestVersion||checkError)">
      <span v-if="checkError">{{ checkError }}</span>
      <span v-else-if="latestVersion===state.version">このPCの管理室は最新の配布版です。</span>
      <span v-else>GitHubの最新の配布版は {{ version(latestVersion) }} です。このPCのファイルは変更していません。</span>
      <a href="https://mitsukoo.github.io/zenbun-manual/recovery.html#upgrade" target="_blank" rel="noopener noreferrer">更新手順 <Icon name="external" :size="14"/></a>
    </template>
  </div>
  <div class="banner">
    <div class="sun"></div>
    <div class="caption">文庫管理室　／　静的版を配信</div>
    <h1>公開管理</h1>
    <div v-if="current" class="stats"><span><b>{{ num(current.works) }}</b> 作品</span><span><b>{{ num(current.articles) }}</b> 節</span><span><b>{{ num(current.characters) }}</b> 文字</span></div>
  </div>
  <div v-if="failure" role="alert" class="alert">{{ failure }} <button class="link" @click="refresh">再読み込み</button></div>
  <p v-if="!state&&!failure" role="status" class="empty">公開状況を確認しています…</p>
  <template v-if="state">
    <p v-if="state.error" role="alert" class="alert">{{ state.error }}</p>
    <p v-if="actionError&&!review" class="alert" role="alert">{{ actionError }}</p>
    <section v-if="state.busy" class="card pub-activity" aria-label="処理状況">
      <progress aria-label="処理中"></progress>
      <div role="status">
        <p v-if="!active.length">処理中です…</p>
        <p v-for="r in active" :key="r.id"><b>{{ names[r.target] }}　{{ operation(r) }}</b>　{{ r.message }}</p>
      </div>
      <p>完了するまで、このPCと管理室のサーバーを起動したままにしてください。</p>
    </section>
    <fieldset class="pub-methods" :disabled="busy">
      <legend>公開方法</legend>
      <div class="pub-choices">
        <label v-for="(choice,key) in modes" :key="key" class="card pub-choice" :class="{picked:mode===key}">
          <input type="radio" name="publish-mode" v-model="mode" :value="key" :aria-label="choice.title"
            :aria-describedby="'pub-desc-'+key" @change="selected=[]">
          <span>
            <strong>{{ choice.title }}</strong>
            <small :id="'pub-desc-'+key">{{ choice.description }}</small>
          </span>
        </label>
      </div>
    </fieldset>
    <div v-if="mode!=='works'" class="pub-instructions">
      <Icon name="info"/>
      <div>
        <p v-if="mode==='program'">このPCで用意したプログラムを公開します。ソースを更新する場合は<a href="https://mitsukoo.github.io/zenbun-manual/recovery.html#upgrade" target="_blank" rel="noopener noreferrer">更新手順</a>に沿って <code>admin:refresh</code> を実行し、管理室で静的版を再生成してください。</p>
        <p v-else>先に「静的プレビュー」で全作品と検索索引を再生成してください。作品の変更がなくても公開できます。処理時間や転送量が増える場合があります。</p>
        <button type="button" class="link" :disabled="busy" @click="emit('build')">静的プレビューへ<Icon name="arrow" :size="15"/></button>
      </div>
    </div>
    <div class="pub-heading">
      <div>
        <h2>公開先と変更内容</h2>
        <p v-if="!problem&&current" class="pub-build"><span>静的版 {{ program(current) }}</span><time>{{ date(current.at) }} 生成</time></p>
      </div>
      <a v-if="current&&!problem" href="/static-preview" target="_blank" rel="noopener" class="link">静的版を開く<Icon name="external" :size="15"/></a>
      <button v-else-if="mode==='works'" class="link" :disabled="busy" @click="emit('build')">静的プレビューへ<Icon name="arrow" :size="16"/></button>
    </div>
    <div v-if="problem&&!failure" class="pub-caution" role="status">
      <Icon name="info"/><p>{{ problem }}</p>
    </div>
    <div class="pub-targets" v-if="state.targets.length">
      <section v-for="d in state.targets" :key="d.target" class="card pub-target" :class="{picked:selected.includes(d.target)}" :aria-label="names[d.target]">
        <div class="pub-site">
          <label :class="{available:selectable(d)&&!busy}">
            <input type="checkbox" v-model="selected" :value="d.target" :aria-label="names[d.target]" :disabled="busy||(!selectable(d)&&!selected.includes(d.target))">
            <strong>{{ names[d.target] }}</strong>
          </label>
          <a v-if="d.configured&&d.domain" :href="safeLink('https://'+d.domain+'/')" target="_blank" rel="noopener noreferrer">{{ d.domain }} <Icon name="external" :size="14"/></a>
        </div>
        <template v-if="d.configured">
          <p v-if="d.current" class="pub-current"><b>公開中</b> {{ counts(d.current) }}<br>プログラム {{ program(d.current) }}</p>
          <p class="pub-current" v-else>公開中の版はありません。</p>
          <p v-if="lastCheck(d)" class="pub-current">{{lastCheck(d)}}</p>
          <p v-if="d.blocked||(!problem&&blocked(d))" class="pub-caution">{{ blocked(d) }}</p>
          <template v-if="!problem">
            <ChangeList v-if="d.changes.length" :list="d.changes"/>
            <p class="pub-matched" v-else-if="!blocked(d)"><Icon name="check" :size="16"/>{{ mode==='program'?'作品と検索索引をそのまま使います':'作品の変更はありません' }}</p>
          </template>
          <div class="pub-tools">
            <button v-if="d.login" class="link" :disabled="busy||!!failure" @click="run('login',[d])"><Icon name="lock" :size="15"/>ログイン</button>
            <button v-if="d.current" class="link" :disabled="busy||!!failure" @click="run('verify',[d])"><Icon name="check" :size="16"/>動作確認</button>
            <button v-if="d.previous" class="link pub-restore" :disabled="busy||!!failure" @click="openReview(d)"><Icon name="undo" :size="15"/>前回の公開版に戻す</button>
          </div>
        </template>
        <p v-else class="pub-caution">{{ d.blocked||'公開先が未設定です。このPCで公開設定を行ってください。' }}</p>
      </section>
    </div>
    <p v-else class="pub-caution">このPCに公開先を設定してください。</p>
    <div class="pub-next">
      <div role="status">
        <strong>{{ guidance[0] }}</strong>
        <p>{{ guidance[1] }}</p>
      </div>
      <button class="btn green" :disabled="!canPublish" @click="openReview()">公開内容を確認<Icon name="arrow" :size="17"/></button>
    </div>
    <section class="card pub-journal">
      <h2><Icon name="history" :size="21"/>公開履歴</h2>
      <p v-if="!state.records.length" class="pub-no-logs">このPCからの公開や動作確認の記録は、ここに表示されます。</p>
      <details v-for="(r,i) in state.records.slice(0,limit)" :key="r.id" :open="i===0">
        <summary>
          <time>{{ date(r.at) }}</time><strong>{{ names[r.target] }}</strong>
          <span>{{ operation(r) }}</span><b class="pub-result" :class="r.status">{{ statusText(r) }}</b>
          <Icon name="down" :size="16"/>
        </summary>
        <div class="pub-log">
          <template v-if="r.release">
            <p>プログラム {{ program(r.release) }}</p>
            <p>{{ counts(r.release) }}　<span>作品の版 {{ r.release.id }}</span></p>
          </template>
          <p v-if="r.message" class="pub-msg" :class="{warn:r.status==='failed'||r.status==='interrupted'}">{{ r.message }}</p>
          <ChangeList v-if="r.changes.length&&r.action!=='verify'" :list="r.changes"/>
        </div>
      </details>
      <button v-if="state.records.length>limit" class="link" @click="limit+=10">さらに履歴を表示<Icon name="down" :size="15"/></button>
    </section>
  </template>
  <dialog ref="dialog" class="pub-confirm" aria-labelledby="publish-title" @close="closeReview" @cancel="sending&&$event.preventDefault()">
    <template v-if="review">
      <h2 id="publish-title">{{ review.action==='deploy'?'この内容で公開しますか？':'前回の公開版に戻しますか？' }}</h2>
      <p v-if="review.action==='deploy'"><b>{{ modes[review.mode].title }}</b>　{{ modes[review.mode].confirmation }}</p>
      <p v-else>選んだサイトのプログラムと作品を前回の公開版に戻します。このPCに保存した作品と編集履歴はそのまま残ります。</p>
      <div class="pub-draft">
        <b>{{ counts(review.preview) }}</b>
        <small>作品の版 {{ review.preview.id }}</small>
      </div>
      <div v-for="site in review.sites" :key="site.target" class="pub-review">
        <strong>{{ names[site.target] }}</strong>　{{ site.domain }}
        <div v-if="site.current">公開中　{{ program(site.current) }}</div>
        <div>{{ review.action==='deploy'?'公開後':'復元後' }}　{{ program(review.preview) }}</div>
        <ChangeList v-if="review.action==='deploy'?site.changes.length:site.rollbackChanges.length" :list="review.action==='deploy'?site.changes:site.rollbackChanges"/>
        <div class="pub-matched" v-else><Icon name="check" :size="16"/>作品の変更はありません</div>
      </div>
      <p class="pub-check">切り替え後、公開サイトで検索と本文の表示を自動確認します。</p>
      <p v-if="actionError" role="alert" class="alert">{{ actionError }}</p>
      <p v-else-if="outdated" role="alert" class="alert">公開情報が変わりました。閉じてから変更内容をもう一度確認してください。</p>
      <div class="row">
        <button autofocus class="btn" :disabled="sending" @click="dialog?.close()">キャンセル</button>
        <button class="btn" :class="review.action==='deploy'?'green':'red'" :disabled="sending||outdated||!!actionError" @click="run(review.action,review.sites)">
          {{ sending?'受付中…':review.action==='deploy'?'公開する':'前回版に戻す' }}
        </button>
      </div>
    </template>
  </dialog>
</main>
</template>
