// Native collapsed orb and hotkey. The only inputs are commands on an inherited
// pipe and window messages. No network, config, database or account access.
#define UNICODE
#define _UNICODE
#define NOMINMAX
#define _WIN32_WINNT 0x0A00
#include <windows.h>
#include <windowsx.h>
#include <algorithm>
#include <cmath>
#include <cstdio>
#include <cstdlib>
#include <cstring>
#include <string>

namespace {
constexpr UINT showOrb=WM_APP+1, hideOrb=WM_APP+2, keyMode=WM_APP+3;
constexpr int hotkeyId=31;
DWORD owner=0;
int side=0,originSize=58;
bool dragging=false,moved=false,registered=false;
POINT anchor{},down{},origin{};
std::wstring iconPath;

void emit(const char* message){
    std::puts(message);
    std::fflush(stdout);
}
int extent(UINT dpi){return std::clamp(MulDiv(58,dpi,96),32,384);}
using MonitorDpi=HRESULT(WINAPI*)(HMONITOR,int,UINT*,UINT*);
MonitorDpi monitorDpi=nullptr;
int cursorSize(POINT cur){
    UINT x=0,y=0;
    if(monitorDpi&&SUCCEEDED(monitorDpi(MonitorFromPoint(cur,MONITOR_DEFAULTTONEAREST),0,&x,&y))&&x)
        return extent(x);
    return side;
}
POINT clampToArea(POINT p, RECT area, int n){
    return {std::max(area.left,std::min(area.right-n,p.x)),
            std::max(area.top,std::min(area.bottom-n,p.y))};
}
bool render(HWND hwnd, POINT p, int n){
    BITMAPINFO bi{};
    bi.bmiHeader.biSize=sizeof(BITMAPINFOHEADER);
    bi.bmiHeader.biWidth=n;bi.bmiHeader.biHeight=-n;
    bi.bmiHeader.biPlanes=1;bi.bmiHeader.biBitCount=32;bi.bmiHeader.biCompression=BI_RGB;
    HDC dc=CreateCompatibleDC(nullptr);
    if(!dc)return false;
    void* bits=nullptr;
    HBITMAP bmp=CreateDIBSection(dc,&bi,DIB_RGB_COLORS,&bits,nullptr,0);
    if(!bmp){DeleteDC(dc);return false;}
    const auto old=SelectObject(dc,bmp);
    auto* pixels=static_cast<DWORD*>(bits);
    for(int y=0;y<n;++y)for(int x=0;x<n;++x){
        const double dx=(x+.5)/n,dy=(y+.5)/n;
        const double edge=(.5-std::hypot(dx-.5,dy-.5))*n;
        const double a=std::clamp(edge+.5,0.,1.);
        const double glow=std::max(0.,1.-std::hypot(dx-.27,dy-.1)*2);
        const double gold=std::max(0.,1.-std::hypot(dx-.78,dy-1.)*2.7);
        const int rim=edge<1.3?48:0;
        pixels[y*n+x]=(DWORD(255*a)<<24)|(DWORD((12+80*glow+138*gold+rim)*a)<<16)
            |(DWORD((27+134*glow+86*gold+rim)*a)<<8)|DWORD((45+145*glow+36*gold+rim)*a);
    }
    const int d=MulDiv(n,42,58),pad=(n-d)/2;
    HICON logo=(HICON)LoadImageW(nullptr,iconPath.c_str(),IMAGE_ICON,d,d,LR_LOADFROMFILE);
    const bool drawn=logo&&DrawIconEx(dc,pad,pad,logo,d,d,0,nullptr,DI_NORMAL);
    if(logo)DestroyIcon(logo);
    SIZE size{n,n};POINT zero{};
    BLENDFUNCTION blend{AC_SRC_OVER,0,255,AC_SRC_ALPHA};
    bool ok=drawn&&UpdateLayeredWindow(hwnd,nullptr,&p,&size,dc,&zero,0,&blend,ULW_ALPHA);
    SelectObject(dc,old);DeleteObject(bmp);DeleteDC(dc);
    return ok;
}
bool place(HWND hwnd,POINT p,int n,POINT monitorPoint){
    MONITORINFO info{};info.cbSize=sizeof(info);
    if(!GetMonitorInfoW(MonitorFromPoint(monitorPoint,MONITOR_DEFAULTTONEAREST),&info))return false;
    p=clampToArea(p,info.rcWork,n);
    if(n!=side){
        if(!render(hwnd,p,n))return false;
    }else if(!SetWindowPos(hwnd,HWND_TOPMOST,p.x,p.y,n,n,SWP_NOACTIVATE))return false;
    anchor=p;side=n;
    return true;
}
void cancelDrag(HWND hwnd){
    dragging=false;
    if(GetCapture()==hwnd)ReleaseCapture();
}
void action(const char* event){
    if(owner)AllowSetForegroundWindow(owner);
    emit(event);
}
LRESULT CALLBACK proc(HWND hwnd,UINT msg,WPARAM wp,LPARAM lp){
    switch(msg){
    case showOrb:{
        cancelDrag(hwnd);
        const int n=std::clamp(int(wp),32,384);
        POINT p{GET_X_LPARAM(lp),GET_Y_LPARAM(lp)};
        if(!place(hwnd,p,n,{p.x+n/2,p.y+n/2})){PostQuitMessage(5);return 0;}
        ShowWindow(hwnd,SW_SHOWNOACTIVATE);
        if(!IsWindowVisible(hwnd))ShowWindow(hwnd,SW_SHOWNOACTIVATE);
        return 0;
    }
    case hideOrb:cancelDrag(hwnd);ShowWindow(hwnd,SW_HIDE);return 0;
    case keyMode:
        if(!wp&&registered){UnregisterHotKey(hwnd,hotkeyId);registered=false;}
        if(wp&&!registered)registered=RegisterHotKey(hwnd,hotkeyId,MOD_CONTROL|MOD_SHIFT|MOD_NOREPEAT,VK_SPACE);
        emit(registered?"KEY 1":"KEY 0");
        return 0;
    case WM_HOTKEY:if(registered&&wp==hotkeyId)action("TOGGLE");return 0;
    case WM_MOUSEACTIVATE:return MA_NOACTIVATE;
    case WM_RBUTTONUP:if(!dragging)action("OPEN");return 0;
    case WM_LBUTTONDOWN:
        if(!GetCursorPos(&down))return 0;
        origin=anchor;originSize=side;dragging=true;moved=false;SetCapture(hwnd);return 0;
    case WM_MOUSEMOVE:
    case WM_LBUTTONUP:{
        if(!dragging)return 0;
        POINT cur{};
        if(!GetCursorPos(&cur)){cancelDrag(hwnd);return 0;}
        const LONG dx=cur.x-down.x,dy=cur.y-down.y;
        if(!moved&&std::hypot(dx,dy)>=5.*side/58.)moved=true;
        if(moved){
            const int n=cursorSize(cur);
            POINT p{cur.x-MulDiv(down.x-origin.x,n,originSize),cur.y-MulDiv(down.y-origin.y,n,originSize)};
            if(!place(hwnd,p,n,cur)){PostQuitMessage(6);return 0;}
        }
        if(msg==WM_LBUTTONUP){
            cancelDrag(hwnd);
            if(moved){std::printf("MOVE %ld %ld\n",anchor.x,anchor.y);std::fflush(stdout);}
            else action("OPEN");
        }
        return 0;
    }
    case WM_CANCELMODE:case WM_CAPTURECHANGED:dragging=false;return 0;
    case WM_CLOSE:PostQuitMessage(0);return 0;
    }
    return DefWindowProcW(hwnd,msg,wp,lp);
}
DWORD WINAPI readCommands(void* arg){
    HWND hwnd=static_cast<HWND>(arg);
    char line[96];
    while(std::fgets(line,sizeof line,stdin)){
        int x,y,n;
        if(std::sscanf(line,"SHOW %d %d %d",&x,&y,&n)==3){
            if(x < -32768 || x > 32767 || y < -32768 || y > 32767 || n<32 || n>384)break;
            PostMessageW(hwnd,showOrb,n,MAKELPARAM(x,y));
        }else if(!std::strcmp(line,"HIDE\n"))PostMessageW(hwnd,hideOrb,0,0);
        else if(!std::strcmp(line,"KEY 1\n"))PostMessageW(hwnd,keyMode,1,0);
        else if(!std::strcmp(line,"KEY 0\n"))PostMessageW(hwnd,keyMode,0,0);
        else break;
    }
    PostMessageW(hwnd,WM_CLOSE,0,0);
    return 0;
}
}
int main(int argc,char** argv){
    if(argc!=2)return 2;
    const bool test=!std::strcmp(argv[1],"--self-test");
    owner=test?0:std::strtoul(argv[1],nullptr,10);
    HANDLE parent=test?nullptr:OpenProcess(SYNCHRONIZE,FALSE,owner);
    if(!test&&!parent)return 3;
    using SetDpi=BOOL(WINAPI*)(HANDLE);
    auto setDpi=reinterpret_cast<SetDpi>(reinterpret_cast<void*>(GetProcAddress(GetModuleHandleW(L"user32.dll"),"SetProcessDpiAwarenessContext")));
    if(!setDpi||!setDpi(reinterpret_cast<HANDLE>(-4)))return 11;
    HMODULE shcore=LoadLibraryExW(L"shcore.dll",nullptr,LOAD_LIBRARY_SEARCH_SYSTEM32);
    if(shcore)monitorDpi=reinterpret_cast<MonitorDpi>(reinterpret_cast<void*>(GetProcAddress(shcore,"GetDpiForMonitor")));
    wchar_t path[32768]{};
    if(!GetModuleFileNameW(nullptr,path,ARRAYSIZE(path)))return 4;
    iconPath=path;
    iconPath.resize(iconPath.find_last_of(L'\\'));
    iconPath+=L"\\..\\..\\build\\icon.ico";
    WNDCLASSW wc{};wc.hInstance=GetModuleHandleW(nullptr);
    wc.lpszClassName=L"TodayMirrorResident";wc.lpfnWndProc=proc;wc.hCursor=LoadCursorW(nullptr,IDC_HAND);
    if(!RegisterClassW(&wc))return 4;
    HWND hwnd=CreateWindowExW(WS_EX_TOPMOST|WS_EX_NOACTIVATE|WS_EX_LAYERED|WS_EX_TOOLWINDOW,
        wc.lpszClassName,L"今日镜快捷面板",WS_POPUP,0,0,58,58,nullptr,nullptr,wc.hInstance,nullptr);
    if(!hwnd)return 4;
    if(test){
        auto p=clampToArea({-30,-400},{-1920,-100,0,960},87);
        if(p.x!=-87||p.y!=-100||extent(144)!=87||extent(192)!=116)return 7;
        if(!render(hwnd,{0,0},87)||IsWindowVisible(hwnd))return 8;
        DestroyWindow(hwnd);emit("PASS");return 0;
    }
    HANDLE input=CreateThread(nullptr,0,readCommands,hwnd,0,nullptr);
    if(!input)return 9;
    CloseHandle(input);
    emit("READY");
    int code=0;
    MSG msg{};
    while(true){
        auto wait=MsgWaitForMultipleObjects(1,&parent,FALSE,INFINITE,QS_ALLINPUT);
        if(wait==WAIT_OBJECT_0)break;
        if(wait!=WAIT_OBJECT_0+1){code=10;break;}
        while(PeekMessageW(&msg,nullptr,0,0,PM_REMOVE)){
            if(msg.message==WM_QUIT){code=int(msg.wParam);goto done;}
            DispatchMessageW(&msg);
        }
    }
done:
    if(registered)UnregisterHotKey(hwnd,hotkeyId);
    DestroyWindow(hwnd);CloseHandle(parent);
    return code;
}
