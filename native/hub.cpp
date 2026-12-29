// Visible-page system status. No file contents, process list, network addresses or audio data.
#define _WIN32_WINNT 0x0601
#define WIN32_LEAN_AND_MEAN
#define NOMINMAX
#include <winsock2.h>
#include <ws2tcpip.h>
#include <windows.h>
#include <iphlpapi.h>
#include <netioapi.h>
#include <mmdeviceapi.h>
#include <endpointvolume.h>
#include <cstdio>
#include <cstring>
#include <cmath>
#include <cstdlib>
#include <map>
#include <string>

using U64=unsigned long long;
struct CPU {U64 idle=0,total=0;};
static U64 ticks(FILETIME v){return U64(v.dwHighDateTime)<<32|v.dwLowDateTime;}
static CPU readCpu(){
    FILETIME i{},k{},u{};
    if(!GetSystemTimes(&i,&k,&u))return {};
    return {ticks(i),ticks(k)+ticks(u)};
}
struct Net {U64 rx=0,tx=0;};
using Table=std::map<U64,Net>;
struct Traffic {
    Table prev;
    U64 at=0;
    void sample(){
        PMIB_IF_TABLE2 table=nullptr;
        if(GetIfTable2(&table)!=NO_ERROR){std::printf("null");return;}
        U64 now=GetTickCount64(),rx=0,tx=0;
        bool wifi=false,ether=false,matched=false;
        Table current;
        for(ULONG n=0;n<table->NumEntries;++n){
            auto &r=table->Table[n];
            if(r.OperStatus!=IfOperStatusUp||!r.InterfaceAndOperStatusFlags.HardwareInterface)continue;
            if(r.Type==IF_TYPE_IEEE80211)wifi=true;
            else if(r.Type==IF_TYPE_ETHERNET_CSMACD)ether=true;
            else continue;
            U64 id=r.InterfaceLuid.Value;
            current[id]={r.InOctets,r.OutOctets};
            auto it=prev.find(id);
            if(it!=prev.end()&&r.InOctets>=it->second.rx&&r.OutOctets>=it->second.tx){
                rx+=r.InOctets-it->second.rx;tx+=r.OutOctets-it->second.tx;matched=true;
            }
        }
        FreeMibTable(table);
        std::printf("{\"wifi\":%s,\"ether\":%s",wifi?"true":"false",ether?"true":"false");
        if(matched&&now>at&&now-at<8000)
            std::printf(",\"rx\":%.0f,\"tx\":%.0f",rx*1000./(now-at),tx*1000./(now-at));
        std::printf("}");at=now;prev.swap(current);
    }
};
static std::string quote(const wchar_t* label){
    std::string s="\"";
    while(label&&*label){
        char b[12];std::snprintf(b,sizeof(b),"\\u%04x",unsigned(*label++));s+=b;
    }
    return s+'"';
}
static bool audio(const char* action=nullptr,int value=0){
    IMMDeviceEnumerator* list=nullptr;
    IMMDevice* device=nullptr;
    IAudioEndpointVolume* out=nullptr;
    IPropertyStore* props=nullptr;
    float vol=0;BOOL muted=FALSE;
    std::string name="null";
    bool ok=SUCCEEDED(CoCreateInstance(__uuidof(MMDeviceEnumerator),nullptr,CLSCTX_INPROC_SERVER,IID_PPV_ARGS(&list)))&&
        SUCCEEDED(list->GetDefaultAudioEndpoint(eRender,eMultimedia,&device))&&
        SUCCEEDED(device->Activate(__uuidof(IAudioEndpointVolume),CLSCTX_INPROC_SERVER,nullptr,reinterpret_cast<void**>(&out)));
    if(ok&&action){
        if(!std::strcmp(action,"--volume"))ok=SUCCEEDED(out->SetMasterVolumeLevelScalar(float(value)/100,nullptr));
        else ok=SUCCEEDED(out->SetMute(value?TRUE:FALSE,nullptr));
    }
    if(ok)ok=SUCCEEDED(out->GetMasterVolumeLevelScalar(&vol))&&SUCCEEDED(out->GetMute(&muted));
    if(ok&&SUCCEEDED(device->OpenPropertyStore(STGM_READ,&props))){
        const PROPERTYKEY friendly={{0xa45c254e,0xdf1c,0x4efd,{0x80,0x20,0x67,0xd1,0x46,0xa8,0x50,0xe0}},14};
        PROPVARIANT v{};
        if(SUCCEEDED(props->GetValue(friendly,&v))&&v.vt==VT_LPWSTR)name=quote(v.pwszVal);
        PropVariantClear(&v);props->Release();
    }
    if(ok)std::printf("{\"name\":%s,\"volume\":%d,\"mute\":%s}",name.c_str(),int(std::round(vol*100)),muted?"true":"false");
    else std::printf("null");
    if(out)out->Release();
    if(device)device->Release();
    if(list)list->Release();
    return ok;
}
static HMODULE scaling=nullptr;
template<typename T> static T scalingFn(const char* name){
    FARPROC fn=scaling?GetProcAddress(scaling,name):nullptr;
    T result=nullptr;
    static_assert(sizeof(fn)==sizeof(result));
    std::memcpy(&result,&fn,sizeof(result));
    return result;
}
static BOOL CALLBACK describeScreen(HMONITOR display,HDC,LPRECT,LPARAM data){
    MONITORINFOEXW m{};m.cbSize=sizeof(m);
    DEVMODEW mode{};mode.dmSize=sizeof(mode);
    if(!GetMonitorInfoW(display,&m)||!EnumDisplaySettingsW(m.szDevice,ENUM_CURRENT_SETTINGS,&mode))return TRUE;
    using Dpi=HRESULT (WINAPI*)(HMONITOR,int,UINT*,UINT*);
    static Dpi get=scalingFn<Dpi>("GetDpiForMonitor");
    UINT x=0,y=0;
    if(get&&FAILED(get(display,0,&x,&y)))x=0;
    auto& first=*reinterpret_cast<bool*>(data);
    std::printf("%s{\"w\":%lu,\"h\":%lu,\"hz\":%lu,\"scale\":%u,\"primary\":%s}",first?"":",",
        mode.dmPelsWidth,mode.dmPelsHeight,mode.dmDisplayFrequency>1?mode.dmDisplayFrequency:0,(x*100+48)/96,
        m.dwFlags&MONITORINFOF_PRIMARY?"true":"false");
    first=false;return TRUE;
}
static void drives(){
    std::printf("[");
    const DWORD bits=GetLogicalDrives();
    bool first=true;
    for(int i=0;i<26;i++)if(bits&(1u<<i)){
        wchar_t root[]=L"A:\\";root[0]+=i;
        ULARGE_INTEGER space{},cap{};
        if(GetDriveTypeW(root)!=DRIVE_FIXED||!GetDiskFreeSpaceExW(root,&space,&cap,nullptr)||!cap.QuadPart)continue;
        std::printf("%s{\"letter\":\"%c\",\"free\":%llu,\"capacity\":%llu}",first?"":",",'A'+i,space.QuadPart,cap.QuadPart);
        first=false;
    }
    std::printf("]");
}
int main(int argc,char** argv){
    SetErrorMode(SEM_FAILCRITICALERRORS|SEM_NOOPENFILEERRORBOX);
    CoInitializeEx(nullptr,COINIT_MULTITHREADED);
    if(argc==3&&(!std::strcmp(argv[1],"--volume")||!std::strcmp(argv[1],"--mute"))){
        char* end=nullptr;
        auto n=std::strtol(argv[2],&end,10);
        if(end==argv[2]||*end||n<0||n>(!std::strcmp(argv[1],"--mute")?1:100))return 2;
        bool ok=audio(argv[1],int(n));CoUninitialize();return ok?0:1;
    }
    bool once=argc==2&&!std::strcmp(argv[1],"--once");
    if(!once&&(argc!=3||std::strcmp(argv[1],"--watch")))return 2;
    HANDLE parent=once?nullptr:OpenProcess(SYNCHRONIZE,FALSE,std::strtoul(argv[2],nullptr,10));
    if(!once&&!parent)return 3;
    CPU prev=readCpu(); Traffic net;
    scaling=LoadLibraryExW(L"shcore.dll",nullptr,LOAD_LIBRARY_SEARCH_SYSTEM32);
    const auto aware=scalingFn<HRESULT (WINAPI*)(int)>("SetProcessDpiAwareness");
    if(aware)aware(2);
    else SetProcessDPIAware();
    Sleep(140);
    do{
        CPU current=readCpu();
        MEMORYSTATUSEX m{};m.dwLength=sizeof(m);GlobalMemoryStatusEx(&m);
        SYSTEM_POWER_STATUS ps{};bool power=GetSystemPowerStatus(&ps);
        std::printf("{\"cpu\":");
        if(current.total>prev.total&&current.idle>=prev.idle&&current.idle-prev.idle<=current.total-prev.total)
            std::printf("%.1f",100.*(1.-double(current.idle-prev.idle)/(current.total-prev.total)));
        else std::printf("null");
        prev=current;
        std::printf(",\"ram\":%llu,\"available\":%llu,\"battery\":%d,\"ac\":%d,\"seconds\":%lld,\"uptime\":%llu,\"net\":",
            m.ullTotalPhys,m.ullAvailPhys,power&&ps.BatteryLifePercent<=100?int(ps.BatteryLifePercent):-1,
            power&&ps.ACLineStatus<=1?int(ps.ACLineStatus):-1,power&&ps.BatteryLifeTime!=DWORD(-1)?(long long)ps.BatteryLifeTime:-1LL,GetTickCount64()/1000);
        net.sample();
        std::printf(",\"displays\":[");
        bool first=true;
        EnumDisplayMonitors(nullptr,nullptr,describeScreen,reinterpret_cast<LPARAM>(&first));
        std::printf("],\"drives\":");drives();
        std::printf(",\"audio\":");audio();
        if(std::puts("}")<0||std::fflush(stdout)!=0)break;
    }while(!once&&WaitForSingleObject(parent,2000)==WAIT_TIMEOUT);
    if(parent)CloseHandle(parent);
    CoUninitialize();
}
