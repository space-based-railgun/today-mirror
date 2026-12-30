import {bytes,speed,tools,type HubView,type ToolId} from './hub'

export const topics=['电脑卡顿','没有声音','网络慢','空间不足','电池不耐用'] as const
export type Topic=typeof topics[number]
export const durations=[30,60,120] as const
export const pinsKey='today.hub.pins.1'
export type Sample={cpu:number|null;mem:number;ts:number}
export type Review={at:number;count:number;partial:boolean;items:{id:string;name:string;size:number;modified:number}[]}
export type CareStatus={until:number}
type Advice={title:string;notes:string[];actions:ToolId[];attention:boolean}
const pct=(v:number)=>Math.round(v)+'%'
export const labelOf=(id:ToolId)=>tools.find(row=>row[0]===id)![1]
export function readable(n:number){
  return n>=1024**3?bytes(n):n>=1048576?(n/1048576).toFixed(1)+' MB':n>=1024?Math.round(n/1024)+' KB':n+' B'
}
export function assess(topic:Topic,v:HubView,history:Sample[]):Advice{
  switch(topic){
    case '电脑卡顿':{
      const h=history.filter(s=>v.ts-s.ts<=60000)
      const cpu=h.flatMap(s=>s.cpu==null?[]:[s.cpu])
      const valid=cpu.length>=5
      const average=cpu.reduce((sum,n)=>sum+n,0)/Math.max(1,cpu.length)
      const full=v.available/v.ram<.10
      const high=valid&&average>=85
      const overview=valid?'近 '+Math.round((v.ts-h[0].ts)/1000)+' 秒 CPU 平均 '+pct(average)+'，最高 '+pct(Math.max(...cpu))+'。':'留在此页约 10 秒，等读数稳定后再看平均负载。'
      return {title:full?'内存余量偏低':high?'CPU 平均占用偏高':valid?'这段时间 CPU 和内存未持续高占用':'正在观察 CPU 和内存',
        attention:full||high,notes:[overview+' 可用内存 '+bytes(v.available)+'。',full?'任务管理器中按内存排序，先保存工作，再关闭暂时不用的应用。':
        high?'打开任务管理器，按 CPU 排序。查看是否正在更新、编译或导出视频。':'如果只有某个应用卡顿，先检查该应用的进程和磁盘活动。开机后卡顿可检查启动应用。'],
        actions:['task','startup']}
    }
    case '没有声音':{
      const a=v.audio
      return {title:!a?'没有读到默认输出设备':a.mute?'系统已静音':!a.volume?'系统音量为零':'系统音量已打开',attention:!a||a.mute||!a.volume,
        notes:[a?(a.name||'默认设备')+' · 音量 '+a.volume+'%。'+(a.mute?'请在下方确认音量后再取消静音。':''):'请检查插头或蓝牙连接，再查看声音设置中的输出设备。','只有单个应用没声音时，检查音量合成器中该应用的音量和输出设备。'],
        actions:['sound','mixer','bluetooth']}
    }
    case '网络慢':{
      const n=v.net,kind=n?.wifi?(n.ether?'Wi-Fi 和有线':'Wi-Fi'):n?.ether?'有线':''
      return {title:!n?'网卡状态不可用':kind?kind+'网卡已连接':'未检测到已连接的 Wi-Fi 或有线网卡',attention:!!n&&!kind,
        notes:[kind&&n?'当前接收 '+speed(n.rx)+'，发送 '+speed(n.tx)+'。这是当前流量，不能判断宽带上限或外网连通性。':'检查网线或无线连接。使用移动网络或虚拟网卡时，请在系统里查看网络状态。',
          kind?'先看任务管理器的网络列。如果只有浏览器连不上，再检查代理设置。':'检查 Wi-Fi 是否打开、是否已连接正确的无线网络。'],actions:kind?['task','network','proxy']:['wifi','network']}
    }
    case '空间不足':{
      const d=[...v.drives].sort((a,b)=>a.free/a.capacity-b.free/b.capacity)[0]
      const ratio=d?100*d.free/d.capacity:0
      return {title:d?d.letter+' 盘可用空间占比最低 · '+(ratio>0&&ratio<1?'不足 1%':pct(ratio)):'无法获取固定磁盘容量',attention:!!d&&ratio<10,
        notes:[d?d.letter+' 盘可用 '+bytes(d.free)+'，总容量 '+bytes(d.capacity)+'。可在存储设置里查看应用和临时文件的占用。':'请打开存储设置查看可用空间。',
          '下载目录可能在其他盘。可先检查下方的大文件，再定位到资源管理器核对。'],actions:['storage','apps','downloads']}
    }
    case '电池不耐用':{
      const low=v.ac===0&&v.battery>=0&&v.battery<=20
      return {title:v.battery<0?'未读到电量':low?'电量较低，建议接通电源':(v.ac===1?'已接电':v.ac===0?'正在用电池':'电池')+' · '+v.battery+'%',
        notes:[v.ac===0&&v.seconds>0?'按当前负载预计可用 '+Math.ceil(v.seconds/60)+' 分钟。':'目前没有可靠的剩余续航预估。','先看能耗与进程中的高占用应用，再检查屏幕亮度、刷新率和电源模式。'],actions:['power','display'],attention:low}
    }
  }
}
