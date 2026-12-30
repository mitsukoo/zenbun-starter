import {createSearch} from './scale-search.ts'
declare const __GRAM_ROOT__:string
declare const __ARTICLE_COUNT__:number
declare const __FILTERS__:Record<'prefecture'|'category',string[]>
declare const __PUBLICATION__:boolean
export const {prepare,search}=createSearch(__GRAM_ROOT__,__ARTICLE_COUNT__,__PUBLICATION__,__FILTERS__)
