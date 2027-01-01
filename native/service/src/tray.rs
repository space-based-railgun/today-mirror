use std::{cell::RefCell, path::Path, ptr::{null,null_mut}};
use windows_sys::Win32::{Foundation::*,System::{LibraryLoader::GetModuleHandleW, RemoteDesktop::*,DataExchange::*,Memory::*}, UI::{Shell::*,WindowsAndMessaging::*}};

const CALLBACK:u32=WM_APP+7;
const ITEMS:&[(&str,&str)]=&[
    ("打开今日镜","home"),("快捷面板","menu"),("搜索文件与应用","find"),("轻能管家","energy"),
    ("随手记","note"),("安排日程","assistant"),("提醒中心","inbox"),("",""),
    ("问问今日镜","ask"),("中英翻译","translate"),("整理笔记","summary"),
    ("截图","clip"),("Windows 实时字幕","captions"),("画图","paint"),
    ("显示悬浮球","ORB"),("重置悬浮球位置","reset"),("",""),
    ("暂停 15 分钟","PAUSE 15"),("暂停 30 分钟","PAUSE 30"),("暂停 60 分钟","PAUSE 60"),
    ("恢复采集","PAUSE 0"),("",""),("日报与周报","report"),("立即生成日报","digest"),
    ("设置","settings"),("",""),("退出","exit")
];

thread_local! {
    static ACTIONS:RefCell<Vec<&'static str>>=const{RefCell::new(Vec::new())};
}
fn push(s:&'static str){ACTIONS.with(|v|v.borrow_mut().push(s))}
pub fn wide(s:&str)->Vec<u16>{s.encode_utf16().chain([0]).collect()}
fn fill<const N:usize>(a:&mut [u16;N],s:&str){
    a.fill(0);
    for (dst,src) in a.iter_mut().take(N-1).zip(s.encode_utf16()){*dst=src}
}
unsafe extern "system" fn window(hwnd:HWND,msg:u32,w:WPARAM,l:LPARAM)->LRESULT{
    match msg {
        CALLBACK=>match l as u32 {
            WM_LBUTTONUP=>push("home"),WM_RBUTTONUP=>push("popup"),
            NIN_BALLOONUSERCLICK=>push("inbox"),_=>{}
        },
        WM_WTSSESSION_CHANGE=>match w as u32 {
            WTS_SESSION_LOCK|WTS_CONSOLE_DISCONNECT|WTS_REMOTE_DISCONNECT=>push("LOCK"),
            WTS_SESSION_UNLOCK|WTS_CONSOLE_CONNECT|WTS_REMOTE_CONNECT=>push("CHECK"),_=>{}
        },
        WM_POWERBROADCAST=>match w as u32{
            PBT_APMSUSPEND=>push("SUSPEND"),
            PBT_APMRESUMEAUTOMATIC|PBT_APMRESUMESUSPEND|PBT_APMRESUMECRITICAL=>push("RESUME"),_=>{}
        },
        WM_ENDSESSION if w!=0=>push("exit"),
        WM_CLOSE=>push("exit"),
        _=>return DefWindowProcW(hwnd,msg,w,l)
    }
    0
}
pub fn locked()->bool{unsafe{
    let mut p=null_mut();
    let mut n=0;
    if WTSQuerySessionInformationW(null_mut(),WTS_CURRENT_SESSION,WTSSessionInfoEx,&mut p,&mut n)==0{return true}
    let info=p.cast::<WTSINFOEXW>();
    let blocked=(n as usize)<std::mem::size_of::<WTSINFOEXW>()||(*info).Level!=1||
        (*info).Data.WTSInfoExLevel1.SessionFlags!=1||(*info).Data.WTSInfoExLevel1.SessionState!=WTSActive;
    WTSFreeMemory(p.cast());
    blocked
}}
pub struct Tray{
    data:NOTIFYICONDATAW,
    icon:HICON,
    green:HICON,
    taskbar:u32,
    state:String
}
impl Tray {
    pub fn new(dir:&Path)->Option<Self>{unsafe{
        let class=wide("TodayMirrorRustTray");
        let wc=WNDCLASSW{lpfnWndProc:Some(window),lpszClassName:class.as_ptr(),hInstance:GetModuleHandleW(null()),..Default::default()};
        if RegisterClassW(&wc)==0{return None}
        let hwnd=CreateWindowExW(WS_EX_TOOLWINDOW,class.as_ptr(),class.as_ptr(),WS_POPUP,0,0,0,0,null_mut(),null_mut(),wc.hInstance,null());
        if hwnd.is_null()||WTSRegisterSessionNotification(hwnd,NOTIFY_FOR_THIS_SESSION)==0{return None}
        let load=|name:&str|LoadImageW(null_mut(),wide(&dir.join(name).to_string_lossy()).as_ptr(),IMAGE_ICON,0,0,LR_LOADFROMFILE|LR_DEFAULTSIZE);
        let icon=load("icon.ico");
        let green=load("icon-green.ico");
        if icon.is_null()||green.is_null(){return None}
        let mut data=NOTIFYICONDATAW{cbSize:std::mem::size_of::<NOTIFYICONDATAW>() as u32,hWnd:hwnd,uID:1,uFlags:NIF_ICON|NIF_TIP|NIF_MESSAGE,uCallbackMessage:CALLBACK,hIcon:icon,..Default::default()};
        fill(&mut data.szTip,"今日镜 · 正在启动");
        if Shell_NotifyIconW(NIM_ADD,&data)==0{return None}
        Some(Self{data,icon,green,taskbar:RegisterWindowMessageW(wide("TaskbarCreated").as_ptr()),state:String::new()})
    }}
    pub fn update(&mut self,state:&str){
        if state==self.state{return}
        self.state=state.to_owned();
        self.data.hIcon=if state=="on"{self.green}else{self.icon};
        fill(&mut self.data.szTip,match state{"on"=>"今日镜 · 采集中","paused"=>"今日镜 · 暂停中",_=>"今日镜 · 采集已关闭"});
        unsafe{Shell_NotifyIconW(NIM_MODIFY,&self.data);}
    }
    pub fn notice(&self,line:&str){
        let mut parts=line.splitn(3,'\t');
        let mut data=self.data;
        data.uFlags=NIF_INFO;
        data.dwInfoFlags=NIIF_INFO|NIIF_RESPECT_QUIET_TIME|if parts.next()==Some("0"){NIIF_NOSOUND}else{0};
        fill(&mut data.szInfoTitle,parts.next().unwrap_or("今日镜"));
        fill(&mut data.szInfo,parts.next().unwrap_or(""));
        unsafe{Shell_NotifyIconW(NIM_MODIFY,&data);}
    }
    pub fn pump(&self,orb:bool)->Vec<&'static str>{unsafe{
        let mut msg=MSG::default();
        while PeekMessageW(&mut msg,null_mut(),0,0,PM_REMOVE)!=0{
            if msg.message==self.taskbar{Shell_NotifyIconW(NIM_ADD,&self.data);}
            DispatchMessageW(&msg);
        }
        let mut actions=ACTIONS.with(|v|std::mem::take(&mut *v.borrow_mut()));
        if actions.contains(&"popup"){
            let menu=CreatePopupMenu();
            for (i,(label,key)) in ITEMS.iter().enumerate(){
                let flags=if key.is_empty(){MF_SEPARATOR}else if *key=="ORB"&&orb{MF_CHECKED}else{MF_STRING};
                AppendMenuW(menu,flags,i+1,wide(label).as_ptr());
            }
            let mut p=POINT::default();
            GetCursorPos(&mut p);
            SetForegroundWindow(self.data.hWnd);
            let id=TrackPopupMenu(menu,TPM_RETURNCMD|TPM_RIGHTBUTTON,p.x,p.y,0,self.data.hWnd,null());
            DestroyMenu(menu);
            PostMessageW(self.data.hWnd,WM_NULL,0,0);
            if id>0{actions.push(ITEMS[id as usize-1].1)}
        }
        actions
    }}
}
impl Drop for Tray{
    fn drop(&mut self){unsafe{
        Shell_NotifyIconW(NIM_DELETE,&self.data);
        WTSUnRegisterSessionNotification(self.data.hWnd);
        DestroyWindow(self.data.hWnd);
        DestroyIcon(self.icon);
        DestroyIcon(self.green);
    }}
}
// Respond only to a poll from the existing authorised clipboard sensor.
pub fn clipboard()->String{unsafe{
    if OpenClipboard(null_mut())==0{return String::new()}
    let data=GetClipboardData(13);
    let mut out=String::new();
    if !data.is_null(){
        let p=GlobalLock(data).cast::<u16>();
        if !p.is_null(){
            let n=GlobalSize(data)/2;
            if n>0&&n<=1_048_576{
                let chars=std::slice::from_raw_parts(p,n);
                if let Some(len)=chars.iter().position(|&c|c==0){out=String::from_utf16_lossy(&chars[..len]);}
            }
            GlobalUnlock(data);
        }
    }
    CloseClipboard();
    out
}}
pub fn json_text(s:&str)->String{
    let mut text=String::from("TEXT \"");
    for c in s.chars(){
        match c{
            '"'| '\\'=>{text.push('\\');text.push(c)},
            '\0'..='\u{1f}'=>text.push_str(&format!("\\u{:04x}",c as u32)),
            _=>text.push(c)
        }
    }
    text.push('"');
    text
}
