import type { DesktopTarget } from './agenda'
export const kinds={fact:'长期记忆',memo:'备忘录',task:'任务',report:'日报'}
export type Kind=keyof typeof kinds
export type Hit={id:string;title:string;excerpt:string;day:string;kind:Kind}
export type Fact={id:string;title:string;body:string;type:'偏好'|'项目'|'人物'|'约定'|'结论';updated:number}
export type RecallRequest={query:string;kind:Kind|'all';period:0|7|30;previous?:{q:string;ids:string[]}[];direct?:boolean}
export type Turn={question:string;answer:string;hits:Hit[];ai:boolean}
export type FileStep='brief'|'meeting'|'answer'
export type Step=DesktopTarget|FileStep|'folder'|'file'|'output'
export const stepNames:Record<Step,string>={
  notepad:'打开记事本',calculator:'打开计算器',documents:'打开文档文件夹',downloads:'打开下载文件夹',desktop:'打开桌面文件夹',
  output:'打开上一步生成的文件',folder:'打开指定文件夹',file:'打开指定文档',brief:'导出今日简报',meeting:'新建会议纪要',answer:'导出助理答复'
}
export type ActionStep={kind:Step;ref?:string;label?:string}
export type Routine={id:string;title:string;steps:ActionStep[]}
export type Prepared={token:string;entries:{label:string;body?:string;path?:string}[]}
export type Receipt={label:string;ok:boolean;message:string}[]
export type WorkspaceCommands={
  capture:['status'|'scan'|'enable'|'rotate'|'disable',{enabled:boolean;url:string;key?:string;error?:string;running:boolean;last:number;message:string;sources:string[]}]
  digest:[string,string]
  alarm:[{id:string;reminder:import('./types').MemoReminder|null},import('./types').MemoReminder|null]
  later:[{id:string;minutes:number},boolean]
  pending:[undefined,import('./types').Memo[]]
  facts:[undefined,Fact[]]
  remember:[Fact,Fact]
  forget:[string,boolean]
  recall:[RecallRequest,Turn]
  routines:[undefined,Routine[]]
  pick:['file'|'folder',ActionStep|null]
  preset:[Routine,Routine]
  remove:[string,boolean]
  prepare:[{steps:ActionStep[];answer?:string},Prepared]
  execute:[string,Receipt]
}
export type RequestKey=keyof WorkspaceCommands
