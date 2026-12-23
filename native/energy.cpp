// 轻能管家 core.py 的只读 Win32 采样路径。每次一个进程快照，不读取窗口标题或命令行。
#define WIN32_LEAN_AND_MEAN
#define NOMINMAX
#define _WIN32_WINNT 0x0601
#include <windows.h>
#include <winternl.h>
#include <powrprof.h>
#include <setupapi.h>
#include <algorithm>
#include <cmath>
#include <cstdio>
#include <cstdlib>
#include <cstring>
#include <map>
#include <unordered_map>
#include <string>
#include <vector>

using U64 = unsigned long long;
static U64 ticks(FILETIME t) {return (U64(t.dwHighDateTime)<<32) | t.dwLowDateTime;}
static std::string quote(const std::wstring& name) {
    std::string s="\"";
    for (unsigned c:name) {
        if (c>=32 && c<127 && c!='"' && c!='\\') s+=char(c);
        else {char hex[12]; std::snprintf(hex,sizeof(hex),"\\u%04x",c); s+=hex;}
    }
    return s+'"';
}

// EMI v2 的封装通道。子通道与封装重叠，不能相加。
class Meter {
    HANDLE file=INVALID_HANDLE_VALUE;
    unsigned count=0, index=0;
    struct Reading {U64 energy,time;};
    Reading last{};
    bool read(unsigned code,void* p,DWORD size) {
        DWORD n=0;
        return DeviceIoControl(file,(0x22<<16)|(1<<14)|(code<<2),nullptr,0,p,size,&n,nullptr) && n==size;
    }
public:
    Meter() {
        const GUID id={0x45bd8344,0x7ed6,0x49cf,{0xa4,0x40,0xc2,0x76,0xc9,0x33,0xb0,0x53}};
        HDEVINFO ds=SetupDiGetClassDevsW(&id,nullptr,nullptr,DIGCF_PRESENT|DIGCF_DEVICEINTERFACE);
        if(ds==INVALID_HANDLE_VALUE) return;
        SP_DEVICE_INTERFACE_DATA data{}; data.cbSize=sizeof(data);
        if(SetupDiEnumDeviceInterfaces(ds,nullptr,&id,0,&data)){
            alignas(8) BYTE path[4096]{};
            auto info=reinterpret_cast<SP_DEVICE_INTERFACE_DETAIL_DATA_W*>(path);
            info->cbSize=sizeof(*info);
            if(SetupDiGetDeviceInterfaceDetailW(ds,&data,info,sizeof(path),nullptr,nullptr))
                file=CreateFileW(info->DevicePath,GENERIC_READ,FILE_SHARE_READ|FILE_SHARE_WRITE,nullptr,OPEN_EXISTING,0,nullptr);
        }
        SetupDiDestroyDeviceInfoList(ds);
        USHORT ver[2]{}; DWORD n=0;
        if(file==INVALID_HANDLE_VALUE || !read(0,ver,4) || ver[0]<2 || !read(1,&n,4) || n<68 || n>65536) return;
        std::vector<BYTE> b(n);
        if(!read(2,b.data(),n)) return;
        unsigned channels=b[66]+256*b[67], pos=68;
        if(channels>32) return;
        for(unsigned i=0;i<channels && pos+6<=n;i++){
            unsigned bytes=b[pos+4]+256*b[pos+5]; pos+=6;
            if(!bytes || bytes%2 || pos+bytes>n) return;
            std::wstring name(bytes/2,0);
            std::memcpy(name.data(),b.data()+pos,bytes);
            if(std::wcscmp(name.c_str(),L"RAPL_Package0_PKG")==0){count=channels;index=i;return;}
            pos+=bytes;
        }
    }
    ~Meter(){if(file!=INVALID_HANDLE_VALUE)CloseHandle(file);}
    double watts(){
        Reading r[32]{};
        if(!count || !read(3,r,sizeof(Reading)*count)) {last={};return -1;}
        Reading a=last,b=r[index];last=b;
        if(!a.time || b.time<=a.time || b.energy<=a.energy) return -1;
        double w=(b.energy-a.energy)*0.036/(b.time-a.time);
        return w<600?w:-1;
    }
};

struct Row {std::wstring name; U64 cpu=0,mem=0; DWORD id=0,instances=0;};
class Processes {
    struct Record {LONGLONG born;U64 cpu;};
    std::unordered_map<DWORD,Record> prev;
    std::vector<BYTE> buffer=std::vector<BYTE>(1024*1024);
public:
    std::vector<Row> scan(){
        ULONG length=0;
        NTSTATUS rc;
        while((rc=NtQuerySystemInformation(SystemProcessInformation,buffer.data(),ULONG(buffer.size()),&length))<0){
            if(ULONG(rc)!=0xc0000004 || length>64*1024*1024 || buffer.size()>=64*1024*1024){prev.clear();return {};}
            buffer.resize(std::max<size_t>(buffer.size()*2,length+65536));
        }
        std::map<std::wstring,Row> groups;
        std::unordered_map<DWORD,Record> next;
        for(size_t pos=0;pos+sizeof(SYSTEM_PROCESS_INFORMATION)<=length;){
            const auto& p=*reinterpret_cast<const SYSTEM_PROCESS_INFORMATION*>(buffer.data()+pos);
            DWORD id=DWORD(reinterpret_cast<ULONG_PTR>(p.UniqueProcessId));
            if(id && p.ImageName.Buffer && p.ImageName.Length){
                std::wstring name(p.ImageName.Buffer,p.ImageName.Length/sizeof(wchar_t));
                std::wstring key=name; CharLowerBuffW(key.data(),DWORD(key.size()));
                Row& row=groups[key];row.name=name;row.instances++;
                if(!row.id) row.id=id;
                row.mem+=p.VirtualMemoryCounters.WorkingSetSize;
                Record cur{p.CreateTime.QuadPart,U64(p.UserTime.QuadPart+p.KernelTime.QuadPart)};
                next[id]=cur;
                auto old=prev.find(id);
                if(old!=prev.end() && old->second.born==cur.born && cur.cpu>=old->second.cpu)
                    row.cpu+=cur.cpu-old->second.cpu;
            }
            if(!p.NextEntryOffset) break;
            pos+=p.NextEntryOffset;
        }
        prev.swap(next);
        std::vector<Row> rows;
        for(auto& kv:groups)rows.push_back(std::move(kv.second));
        std::sort(rows.begin(),rows.end(),[](const Row&a,const Row&b){return a.cpu!=b.cpu?a.cpu>b.cpu:a.mem>b.mem;});
        return rows;
    }
};

class Sensor {
    Meter emi;
    Processes processes;
    U64 total=0,idle=0;
    double factor=0.55,overhead=10;
    unsigned cal=0,oh=0;
public:
    bool sample(bool warm) {
        LARGE_INTEGER freq,t0,t1;
        QueryPerformanceFrequency(&freq); QueryPerformanceCounter(&t0);
        FILETIME i,k,u,now;
        if(!GetSystemTimes(&i,&k,&u))return false;
        U64 t=ticks(k)+ticks(u),z=ticks(i),dt=t>total?t-total:0;
        double cpu=dt && z>=idle ? std::clamp(100.0*(1.0-double(z-idle)/dt),0.0,100.0):0;
        total=t;idle=z;
        const double pkg=emi.watts();
        auto rows=processes.scan();
        if(warm || !dt)return true;
        MEMORYSTATUSEX mem{};mem.dwLength=sizeof(mem);
        if(!GlobalMemoryStatusEx(&mem))return false;
        SYSTEM_POWER_STATUS ps{};
        bool valid=GetSystemPowerStatus(&ps);
        SYSTEM_BATTERY_STATE b{};
        bool battery=CallNtPowerInformation(SystemBatteryState,nullptr,0,&b,sizeof(b))==0 && b.BatteryPresent;
        double cell=-1;
        if(battery && b.Discharging && !b.AcOnLine && b.Rate!=0xffffffff){
            double rate=std::abs(double(LONG(b.Rate)))/1000;
            if(rate>0.1 && rate<600)cell=rate;
        }
        if(cell>0 && cpu>=3 && cell/cpu>=0.12 && cell/cpu<=2.5)
            factor+=(cell/cpu-factor)*(++cal>10?0.15:0.4);
        if(cell>0 && pkg>0 && cell-pkg>=2 && cell-pkg<=45)
            overhead+=(cell-pkg-overhead)*(++oh>12?0.12:0.35);
        const double estimate=std::max(3.0,cpu*factor);
        double book=cell>0?cell:pkg>0?pkg+overhead:estimate;
        const double cpuW=std::min(book,pkg>0?pkg:estimate-3.0);
        U64 used=0;for(const auto& r:rows)used+=r.cpu;
        GetSystemTimeAsFileTime(&now);
        QueryPerformanceCounter(&t1);
        const auto num=[](double n){return n<0?std::string("null"):std::to_string(n);};
        double capacity=battery && b.MaxCapacity>=1000 && b.MaxCapacity<500000?b.MaxCapacity/1000.0:-1;
        const char* plugged=valid && ps.ACLineStatus<=1?(ps.ACLineStatus?"true":"false"):"null";
        std::printf("{\"ts\":%llu,\"cpu\":{\"pct\":%.2f,\"cores\":%lu},\"mem\":{\"used_gb\":%.3f,\"total_gb\":%.3f,\"pct\":%lu},"
            "\"power\":{\"w\":%.3f,\"scope\":\"%s\",\"package_w\":%s,\"plugged\":%s},"
            "\"battery\":{\"pct\":%s,\"capacity_wh\":%s},\"meta\":{\"sample_ms\":%.3f,\"uptime\":%llu},\"apps\":[",
            ticks(now)/10000-11644473600000ULL,cpu,GetActiveProcessorCount(ALL_PROCESSOR_GROUPS),
            (mem.ullTotalPhys-mem.ullAvailPhys)/1073741824.,mem.ullTotalPhys/1073741824.,mem.dwMemoryLoad,
            book,cell>0?"system":"estimate",num(pkg).c_str(),plugged,
            num(valid && ps.BatteryLifePercent<=100?int(ps.BatteryLifePercent):-1).c_str(),num(capacity).c_str(),
            (t1.QuadPart-t0.QuadPart)*1000.0/freq.QuadPart,GetTickCount64()/1000);
        bool first=true;
        for(const auto& r:rows){
            std::printf("%s{\"name\":%s,\"pid\":%lu,\"instances\":%lu,\"cpu_pct\":%.3f,\"mem_gb\":%.4f,\"power_w\":%.4f}",
                first?"":",",quote(r.name).c_str(),r.id,r.instances,std::min(100.,100.*r.cpu/dt),
                r.mem/1073741824.,used?cpuW*r.cpu/used:0.);
            first=false;
        }
        return std::puts("]}")>=0 && std::fflush(stdout)==0;
    }
};
int main(int argc,char** argv){
    bool test=argc==2 && std::strcmp(argv[1],"--once")==0;
    if(!test && argc!=3)return 2;
    HANDLE parent=test?GetCurrentProcess():OpenProcess(SYNCHRONIZE,FALSE,std::strtoul(argv[1],nullptr,10));
    if(!parent)return 3;
    DWORD period=test?500:std::clamp(std::atoi(argv[2]),2,60)*1000;
    Sensor sensor;
    if(!sensor.sample(true))return 4;
    DWORD wait=std::min<DWORD>(period,750);
    while(WaitForSingleObject(parent,wait)==WAIT_TIMEOUT){
        if(!sensor.sample(false))return 5;
        if(test)break;
        wait=period;
    }
    if(!test)CloseHandle(parent);
    return 0;
}
