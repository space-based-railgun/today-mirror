export type DesktopKind='file'|'app'
export type DesktopEntry={
  id:string; kind:DesktopKind; name:string; location:string; aliases:string; used:number
  open:boolean; reveal:boolean
}
export type DesktopRequest='files'|'apps'|'open'|'reveal'|'icon'
export type DesktopList={items:DesktopEntry[];notice?:string}

const norm=(s:string)=>s.normalize('NFKC').toLowerCase()
const compact=(s:string)=>norm(s).replace(/[\s._-]/g,'')
export function indexDesktop(items:DesktopEntry[]){
  return items.map(item=>({item,name:norm(item.name),key:compact(item.name),
    terms:compact(item.aliases),location:norm(item.location)}))
}
export function findDesktop(index:ReturnType<typeof indexDesktop>,text:string){
  const words=norm(text.trim()).split(/\s+/).filter(Boolean)
  const result:{item:DesktopEntry;score:number}[]=[]
  for(const {item,name,key,terms,location} of index){
    let score=0
    for(const w of words){
      const v=compact(w)
      const points=name===w||v&&key===v?100:name.startsWith(w)||v&&key.startsWith(v)?70:
        name.includes(w)||v&&key.includes(v)?55:v&&terms.includes(v)?45:location.includes(w)?10:0
      if(!points){score=-1;break}
      score+=points
    }
    if(score>=0)result.push({item,score})
  }
  return result.sort((a,b)=>b.score-a.score||b.item.used-a.item.used||a.item.name.localeCompare(b.item.name,'zh-CN'))
    .map(x=>x.item)
}
