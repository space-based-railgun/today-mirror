export type Point={x:number;y:number}
export type Area=Point&{width:number;height:number}
export type MiniMode='menu'|'note'|'translate'|'ask'|'summary'|'closed'
export type MiniTarget='find'|'assistant'|'inbox'|'report'|'memo'|'settings'|'energy'
export type MiniState={mode:MiniMode;right:boolean;bottom:boolean;theme?:string;ai:boolean;hm?:string;title?:string;answer?:string;error?:string}
export const orbSize=58
export function placeOrb(p:Point,a:Area){
  const x=Math.round(Math.max(a.x,Math.min(p.x,a.x+a.width-orbSize)))
  const y=Math.round(Math.max(a.y,Math.min(p.y,a.y+a.height-orbSize)))
  return {x,y}
}
// Keep the collapsed position independent of the growing panel, including on negative-coordinate monitors.
export function miniLayout(p:Point,a:Area,mode:MiniMode){
  const pin=placeOrb(p,a)
  const right=pin.x+orbSize/2>=a.x+a.width/2,bottom=pin.y+orbSize/2>=a.y+a.height/2
  const width=Math.min(a.width,mode==='closed'?orbSize:mode==='menu'?324:384)
  const height=Math.min(a.height,mode==='closed'?orbSize:mode==='menu'?486:398)
  const x=Math.max(a.x,Math.min(pin.x-(right?width-orbSize:0),a.x+a.width-width))
  const y=Math.max(a.y,Math.min(pin.y-(bottom?height-orbSize:0),a.y+a.height-height))
  return {pin,right,bottom,bounds:{x,y,width,height}}
}
export function dragPoint(pin:Point,start:Point,current:Point){
  const dx=current.x-start.x,dy=current.y-start.y
  return Math.hypot(dx,dy)<5?null:{x:pin.x+dx,y:pin.y+dy}
}
