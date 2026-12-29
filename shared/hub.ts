export type AudioOutput={name:string|null;volume:number;mute:boolean}
export type HubFrame={
  cpu:number|null;ram:number;available:number;battery:number;ac:number;seconds:number;uptime:number
  net:{wifi:boolean;ether:boolean;rx?:number;tx?:number}|null
  drives:{letter:string;free:number;capacity:number}[]
  audio:AudioOutput|null
  displays:{w:number;h:number;scale:number;hz:number;primary:boolean}[]
}
export type HubView=HubFrame&{ts:number;system:string;threads:number;model:string;os:string
}
export const tools=[
  ['task','任务管理器','系统','CPU 内存 卡顿 进程','cpu'],
  ['storage','存储空间','系统','临时文件 清理 磁盘','disk'],
  ['startup','启动应用','系统','开机 自启','power'],
  ['apps','已安装应用','系统','卸载 软件','grid'],
  ['update','Windows 更新','系统','补丁 升级','sync'],
  ['power','电源和睡眠','系统','电量 休眠 节能 电池','power'],
  ['about','系统信息','系统','处理器 版本 电脑 设备','monitor'],
  ['display','显示设置','设备','分辨率 亮度 刷新率 投影 缩放','monitor'],
  ['sound','声音设备','设备','麦克风 耳机 音箱 扬声器 音频','volume'],
  ['mixer','音量合成器','设备','分应用 音量 混音','sliders'],
  ['bluetooth','蓝牙和设备','设备','耳机 配对 鼠标','bt'],
  ['printers','打印机','设备','扫描仪','print'],
  ['mouse','鼠标','设备','指针 滚动 速度','mouse'],
  ['network','网络状态','网络','连接 以太网 网卡 宽带','network'],
  ['wifi','Wi-Fi','网络','无线 wifi 热点','wifi'],
  ['vpn','VPN','网络','专用网络','network'],
  ['proxy','系统代理','网络','proxy','sliders'],
  ['downloads','下载','文件','文件夹 downloads','download'],
  ['desktop','桌面','文件','文件夹 desktop','monitor'],
  ['documents','文档','文件','文件夹 documents','folder'],
  ['pictures','图片','文件','文件夹 pictures','image'],
  ['clip','截图','工具','截屏 截图工具','clip'],
  ['calculator','计算器','工具','计算 calc','calc'],
  ['notepad','记事本','工具','文本 notepad','note'],
  ['captions','实时字幕','工具','听力 字幕','chat'],
  ['paint','画图','工具','绘图 图片','image']
] as const
export type ToolId=typeof tools[number][0]
export const defaultPins:ToolId[]=['task','downloads','bluetooth','display','network','clip']
export const isTool=(key:unknown):key is ToolId=>tools.some(t=>t[0]===key)
export function validPins(source:unknown):ToolId[]{
  return Array.isArray(source)?[...new Set(source.filter(isTool))].slice(0,8):[...defaultPins]
}
export function bytes(value:number){
  return value>=1024**4?(value/1024**4).toFixed(2)+' TB':(value/1024**3).toFixed(1)+' GB'
}
export function speed(value?:number){
  if(value==null)return '—'
  if(value>=1048576)return (value/1048576).toFixed(1)+' MB/s'
  if(value>=1024)return Math.round(value/1024)+' KB/s'
  return Math.round(value)+' B/s'
}
export function alerts(s:HubView){
  const messages:{info:string;action:ToolId;button:string}[]=[]
  if(s.ac===0&&s.battery>=0&&s.battery<=20)messages.push({info:'正在用电池，剩余 '+s.battery+'%，建议接通电源。',action:'power',button:'电源设置'})
  for(const d of s.drives)if(d.free/d.capacity<.1&&d.free<30*1024**3)
    messages.push({info:d.letter+' 盘仅剩 '+bytes(d.free)+'，可查看哪些文件占用空间。',action:'storage',button:'查看存储'})
  if(s.ram&&s.available/s.ram<.1)messages.push({info:'可用内存仅剩 '+bytes(s.available)+'，检查暂时不用的应用。',action:'task',button:'查看进程'})
  return messages
}
