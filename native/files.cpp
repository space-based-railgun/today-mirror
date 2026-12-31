// ReadDirectoryChangesW supplies names and actions only. Existing application
// exclusions and name redaction still run in the main process before storage.
#ifndef UNICODE
#define UNICODE
#endif
#define _UNICODE
#define NOMINMAX
#define _WIN32_WINNT 0x0601
#include <windows.h>
#include <algorithm>
#include <array>
#include <cstddef>
#include <cstdio>
#include <cwchar>
#include <map>
#include <string>
#include <vector>

namespace {
constexpr DWORD capacity=64*1024;
struct Root {
    alignas(DWORD) unsigned char data[capacity];
    OVERLAPPED io{};
    HANDLE dir=INVALID_HANDLE_VALUE;
    bool active=false;
    bool open(const wchar_t* path){
        dir=CreateFileW(path,FILE_LIST_DIRECTORY,FILE_SHARE_READ|FILE_SHARE_WRITE|FILE_SHARE_DELETE,
            nullptr,OPEN_EXISTING,FILE_FLAG_BACKUP_SEMANTICS|FILE_FLAG_OVERLAPPED,nullptr);
        if(dir==INVALID_HANDLE_VALUE)return false;
        io.hEvent=CreateEventW(nullptr,TRUE,FALSE,nullptr);
        return io.hEvent&&arm();
    }
    bool arm(){
        ResetEvent(io.hEvent);
        active=ReadDirectoryChangesW(dir,data,capacity,TRUE,FILE_NOTIFY_CHANGE_FILE_NAME|
            FILE_NOTIFY_CHANGE_LAST_WRITE|FILE_NOTIFY_CHANGE_SIZE,nullptr,&io,nullptr);
        return active;
    }
    bool receive(unsigned char* buf,DWORD& bytes){
        if(!GetOverlappedResult(dir,&io,&bytes,FALSE))return false;
        active=false;
        if(!bytes||bytes>capacity)return false;
        CopyMemory(buf,data,bytes);
        return arm();
    }
    ~Root(){
        if(active){
            CancelIoEx(dir,&io);
            DWORD ignored;
            GetOverlappedResult(dir,&io,&ignored,TRUE);
        }
        if(dir!=INVALID_HANDLE_VALUE)CloseHandle(dir);
        if(io.hEvent)CloseHandle(io.hEvent);
    }
};
struct Change {ULONGLONG due=0;bool added=false;};
using Pending=std::map<std::pair<DWORD,std::wstring>,Change>;
bool accept(Pending& changes,DWORD root,const unsigned char* buf,DWORD len){
    auto now=GetTickCount64();
    constexpr auto header=offsetof(FILE_NOTIFY_INFORMATION,FileName);
    while(len>=header){
        auto& row=*reinterpret_cast<const FILE_NOTIFY_INFORMATION*>(buf);
        if(row.FileNameLength>len-header||row.FileNameLength%2)return false;
        std::wstring name(row.FileName,row.FileNameLength/2);
        if(!name.empty()&&std::count(name.begin(),name.end(),L'\\')<=4&&
           name.find_first_of(L"\n\r\t")==std::wstring::npos){
            auto id=std::make_pair(root,name);
            if(row.Action==FILE_ACTION_REMOVED||row.Action==FILE_ACTION_RENAMED_OLD_NAME)changes.erase(id);
            else if(row.Action==FILE_ACTION_ADDED||row.Action==FILE_ACTION_RENAMED_NEW_NAME||row.Action==FILE_ACTION_MODIFIED){
                Change& c=changes[id];
                c.added|=row.Action!=FILE_ACTION_MODIFIED;
                c.due=now+700;
                if(changes.size()>4096)return false;
            }
        }
        if(!row.NextEntryOffset)return true;
        if(row.NextEntryOffset>len||row.NextEntryOffset<header||row.NextEntryOffset%4)return false;
        len-=row.NextEntryOffset;buf+=row.NextEntryOffset;
    }
    return false;
}
bool send(DWORD root,const std::wstring& file,bool added){
    int n=WideCharToMultiByte(CP_UTF8,WC_ERR_INVALID_CHARS,file.data(),int(file.size()),nullptr,0,nullptr,nullptr);
    if(n<=0)return true;
    std::string utf8(n,0);
    if(!WideCharToMultiByte(CP_UTF8,WC_ERR_INVALID_CHARS,file.data(),int(file.size()),utf8.data(),n,nullptr,nullptr))return true;
    return std::printf("%lu\t%c\t%s\n",root,added?'A':'M',utf8.c_str())>=0;
}
}
int wmain(int argc,wchar_t** argv){
    if(argc<3||argc>5)return 2;
    HANDLE parent=OpenProcess(SYNCHRONIZE,FALSE,std::wcstoul(argv[1],nullptr,10));
    if(!parent)return 3;
    const DWORD count=argc-2;
    std::vector<Root> roots(count);
    HANDLE wait[4]={parent};
    for(DWORD i=0;i<count;++i){
        if(!roots[i].open(argv[i+2]))return 4;
        wait[i+1]=roots[i].io.hEvent;
    }
    Pending changes;
    alignas(DWORD) unsigned char copy[capacity];
    std::puts("READY");
    if(std::fflush(stdout))return 5;
    for(;;){
        const DWORD event=WaitForMultipleObjects(count+1,wait,FALSE,changes.empty()?INFINITE:120);
        if(event==WAIT_OBJECT_0)break;
        if(event!=WAIT_TIMEOUT){
            const DWORD idx=event-WAIT_OBJECT_0-1;
            DWORD bytes=0;
            if(idx>=count||!roots[idx].receive(copy,bytes)||!accept(changes,idx,copy,bytes))return 6;
        }
        const auto now=GetTickCount64();
        for(auto it=changes.begin();it!=changes.end();){
            if(it->second.due>now){++it;continue;}
            if(!send(it->first.first,it->first.second,it->second.added))return 7;
            it=changes.erase(it);
        }
        if(std::fflush(stdout))return 7;
    }
    CloseHandle(parent);
    return 0;
}
