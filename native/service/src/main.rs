#![cfg_attr(not(test),windows_subsystem="windows")]
mod tray;
use std::{env,io::{self,BufRead,BufReader,Read,Write},os::windows::process::CommandExt,
    path::{Path,PathBuf},process::{self,Child,Command,Stdio},ptr::null,
    sync::mpsc::{self,Sender},thread,time::{Duration,Instant}};
use windows_sys::Win32::{Foundation::*,System::Threading::*,UI::HiDpi::*};
use tray::{Tray,wide};
fn stop_event()->Vec<u16>{
    let id=env::args().nth(2).unwrap_or_default();
    if id.len()!=24||!id.bytes().all(|b|b.is_ascii_hexdigit()){process::exit(2)}
    wide(&format!(r"Local\TodayMirror.Rust.Stop.{id}"))
}
const HIDDEN:u32=0x08000000;
const LOOP:Duration=Duration::from_millis(150);
type Result<T>=io::Result<T>;
fn error()->io::Error{io::Error::other("background unavailable")}

struct Signal(HANDLE);
impl Drop for Signal{fn drop(&mut self){unsafe{CloseHandle(self.0);}}}
fn drain()->bool{unsafe{
    let name=stop_event();
    for _ in 0..120 {
        let h=OpenEventW(EVENT_MODIFY_STATE,0,name.as_ptr());
        if h.is_null(){return GetLastError()==ERROR_FILE_NOT_FOUND}
        SetEvent(h);
        CloseHandle(h);
        thread::sleep(Duration::from_millis(50));
    }
    false
}}

struct Pipe(Child);
type Frame=(u32,String);
impl Pipe{
    fn spawn(mut cmd:Command,out:&Sender<Frame>)->Result<Self>{
        let mut child=cmd.stdin(Stdio::piped()).stdout(Stdio::piped()).stderr(Stdio::null())
            .creation_flags(HIDDEN).spawn()?;
        let pid=child.id();
        let reader=BufReader::new(child.stdout.take().unwrap());
        let tx=out.clone();
        thread::spawn(move||{
            for line in reader.lines().map_while(|x|x.ok()){
                if tx.send((pid,line)).is_err(){break}
            }
            let _=tx.send((pid,String::new()));
        });
        Ok(Self(child))
    }
    fn send(&mut self,s:&str)->Result<()> {writeln!(self.0.stdin.as_mut().unwrap(),"{s}")}
    fn stop(&mut self){
        let _=self.send("QUIT");
        for _ in 0..60{
            if let Ok(Some(_))=self.0.try_wait(){return}
            thread::sleep(Duration::from_millis(25));
        }
    }
}
impl Drop for Pipe{fn drop(&mut self){
    if let Ok(None)=self.0.try_wait(){let _=self.0.kill();}
    let _=self.0.wait();
}}
fn helper(bin:&Path,name:&str,out:&Sender<Frame>)->Result<Pipe>{
    let mut cmd=Command::new(bin.join(name));
    cmd.arg(process::id().to_string());
    Pipe::spawn(cmd,out)
}
#[derive(Default,Debug)]
struct State{
    blocked:bool,orb:bool,key:bool,show:bool,x:i32,y:i32,size:u32
}
impl State{
    fn update(&mut self,line:&str)->Result<()>{
        let a:Vec<_>=line.split_ascii_whitespace().collect();
        if a.len()!=8{return Err(error())}
        self.orb=a[2]=="1";self.key=a[3]=="1";self.show=a[4]=="1";
        self.x=a[5].parse().map_err(|_|error())?;
        self.y=a[6].parse().map_err(|_|error())?;
        self.size=a[7].parse().map_err(|_|error())?;
        Ok(())
    }
    fn render(&self,orb:&mut Pipe)->Result<()>{
        orb.send(if !self.blocked&&self.key{"KEY 1"}else{"KEY 0"})?;
        if !self.blocked&&self.orb&&self.show{
            orb.send(&format!("SHOW {} {} {}",self.x,self.y,self.size))
        }else{orb.send("HIDE")}
    }
}
enum End{Stop,Open(&'static str)}
fn serve(root:&Path,exe:&Path,parent:u32,committed:&mut bool)->Result<End>{
    let signal=unsafe{
        let h=CreateEventW(null(),1,0,stop_event().as_ptr());
        if h.is_null()||GetLastError()==ERROR_ALREADY_EXISTS{return Err(error())}
        Signal(h)
    };
    let parent=unsafe{Signal(OpenProcess(PROCESS_SYNCHRONIZE,0,parent))};
    if parent.0.is_null(){return Err(error())}
    let bin=root.join("native/bin");
    let (tx,rx)=mpsc::channel();
    let mut cmd=Command::new(exe);
    cmd.env("ELECTRON_RUN_AS_NODE","1").env_remove("NODE_OPTIONS").env_remove("NODE_PATH")
        .arg(root.join("out/main/background.cjs"));
    let mut worker=Pipe::spawn(cmd,&tx)?;
    // No socket or key file. The parent hands over one 32-byte session key.
    let mut input=io::stdin().lock();
    let mut secret=[0u8;32];
    input.read_exact(&mut secret)?;
    let copied=worker.0.stdin.as_mut().unwrap().write_all(&secret);
    secret.fill(0);
    copied?;
    let mut boot=String::new();
    input.read_line(&mut boot)?;
    worker.send(boot.trim_end())?;
    let (_,hello)=rx.recv_timeout(Duration::from_secs(8)).map_err(|_|error())?;
    if hello!="LOADED"{return Err(error())}
    writeln!(io::stdout(),"READY")?;
    let mut reply=String::new();
    input.read_line(&mut reply)?;
    if reply.trim()!="GO"{return Ok(End::Stop)}
    if unsafe{WaitForSingleObject(parent.0,10000)}!=WAIT_OBJECT_0{return Err(error())}
    *committed=true;
    let mut tray=Tray::new(&root.join("build")).ok_or_else(error)?;
    let mut orb=helper(&bin,"resident.exe",&tx)?;
    let mut fg:Option<Pipe>=None;
    let mut state=State{blocked:tray::locked(),..Default::default()};
    worker.send(if state.blocked{"GO 1"}else{"GO 0"})?;
    let mut tick=Instant::now();
    let mut pulse=tick;
    let mut ready=false;
    let mut orb_ready=false;
    let result='service:loop{
        if unsafe{WaitForSingleObject(signal.0,0)}==WAIT_OBJECT_0{break End::Stop}
        for action in tray.pump(state.orb){
            match action{
                "exit"=>break 'service End::Stop,
                "popup"=>{},
                "LOCK"|"SUSPEND"|"RESUME"|"CHECK"=>{
                    state.blocked=matches!(action,"LOCK"|"SUSPEND")||tray::locked();
                    if state.blocked{fg=None}
                    state.render(&mut orb)?;
                    worker.send(match action {
                        "RESUME"=>if state.blocked{"RESUME 1"}else{"RESUME 0"},
                        "CHECK"=>if state.blocked{"LOCK"}else{"UNLOCK"},
                        _=>action
                    })?
                },
                "ORB"|"PAUSE 0"|"PAUSE 15"|"PAUSE 30"|"PAUSE 60"=>worker.send(action)?,
                _=>if !state.blocked{break 'service End::Open(action)}
            }
        }
        if (!ready||!orb_ready)&&tick.elapsed()>Duration::from_secs(15){return Err(error())}
        if pulse.elapsed()>=Duration::from_secs(2){
            pulse=Instant::now();
            worker.send("PULSE")?;
        }
        if tick.elapsed()>=Duration::from_secs(20){
            tick=Instant::now();
            worker.send("TICK")?;
        }
        let Ok((pid,msg))=rx.recv_timeout(LOOP)else{continue};
        if pid==worker.0.id(){
            match msg.as_str(){
                ""=>return Err(error()),
                "READY"=>ready=true,
                "FG ON" if !state.blocked&&fg.is_none()=>fg=Some(helper(&bin,"foreground.exe",&tx)?),
                "FG OFF"=>fg=None,
                "CLIP"=>if state.blocked{worker.send("TEXT \"\"")?}else{worker.send(&tray::json_text(&tray::clipboard()))?},
                s if s.starts_with("NOTICE ")&&!state.blocked=>tray.notice(&s[7..]),
                s if s.starts_with("STATE ")=>{
                    state.update(s)?;
                    tray.update(s.split_ascii_whitespace().nth(1).unwrap_or("off"));
                    state.render(&mut orb)?;
                }
                _=>{}
            }
        }else if pid==orb.0.id(){
            match msg.as_str(){
                ""=>return Err(error()),
                "READY"=>orb_ready=true,
                "OPEN"|"TOGGLE" if !state.blocked=>break End::Open("menu"),
                s if s.starts_with("MOVE ")=>worker.send(&format!("{} {}",s,state.size))?,
                _=>{}
            }
        }else if fg.as_ref().is_some_and(|p|p.0.id()==pid)&&!state.blocked{
            if msg.is_empty(){return Err(error())}
            worker.send(&format!("FRAME {msg}"))?
        }
    };
    drop(fg);
    orb.stop();
    worker.stop();
    Ok(result)
}
fn paths()->Option<(PathBuf,PathBuf)>{
    let bin=env::current_exe().ok()?;
    let root=bin.ancestors().nth(3)?.to_owned();
    let exe=root.parent()?.parent()?.join("今日镜.exe");
    Some((root,exe))
}
fn main(){
    let args:Vec<_>=env::args().collect();
    if args.get(1).is_some_and(|s|s=="--drain"){process::exit(if drain(){0}else{2})}
    let Some(pid)=args.get(1).and_then(|s|s.parse::<u32>().ok())else{process::exit(2)};
    let Some((root,exe))=paths()else{process::exit(3)};
    unsafe{SetProcessDpiAwarenessContext(DPI_AWARENESS_CONTEXT_PER_MONITOR_AWARE_V2);}
    let mut committed=false;
    let end=serve(&root,&exe,pid,&mut committed);
    let mut ui=Command::new(&exe);
    match end{
        Ok(End::Stop)=>return,
        Ok(End::Open(target))=>{ui.arg(format!("--mirror-open={target}"));},
        Err(_) if committed=>{ui.args(["--autostart","--mirror-compat"]);},
        Err(_)=>process::exit(4)
    }
    let _=ui.stdin(Stdio::null()).stdout(Stdio::null()).stderr(Stdio::null()).spawn();
}
#[cfg(test)]
mod tests{
    use super::*;
    #[test]fn lock_survives_config_update(){
        let mut s=State{blocked:true,..Default::default()};
        s.update("STATE on 1 1 1 -500 750 87").unwrap();
        assert!(s.blocked&&s.orb&&s.key&&s.show);
        assert_eq!(s.x,-500);
        assert!(s.update("STATE off").is_err());
    }
    #[test]fn one_message_per_line(){
        assert_eq!(tray::json_text("汉字\n\"\\\t"),"TEXT \"汉字\\u000a\\\"\\\\\\u0009\"");
    }
}
