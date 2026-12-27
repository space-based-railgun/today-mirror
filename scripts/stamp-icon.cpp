// Build step for TodayMirror's unpacked Windows distribution.
#include <windows.h>
#include <cstdio>
#include <vector>
#include <cstring>
#include <iterator>
#include <string>
#include <iostream>

struct Group {
    WORD id=0,lang=0;
    std::wstring name;
    LPCWSTR key() const {return name.empty()?MAKEINTRESOURCEW(id):name.c_str();}
};
BOOL CALLBACK selectLanguage(HMODULE,LPCWSTR,LPCWSTR,WORD lang,LONG_PTR ptr){
    reinterpret_cast<Group*>(ptr)->lang=lang;
    return FALSE;
}
BOOL CALLBACK selectIcon(HMODULE mod,LPCWSTR type,LPWSTR name,LONG_PTR ptr){
    auto& group=*reinterpret_cast<Group*>(ptr);
    if(IS_INTRESOURCE(name))group.id=LOWORD(reinterpret_cast<ULONG_PTR>(name));
    else group.name=name;
    EnumResourceLanguagesW(mod,type,name,selectLanguage,ptr);
    return FALSE;
}
int wmain(int argc,wchar_t** argv){
    if(argc!=3)return 1;
    std::wstring target=argv[1];
    if(target.substr(target.find_last_of(L"\\/")+1)!=L"今日镜.exe")return 1;
    auto file=_wfopen(argv[2],L"rb");
    if(!file)return 2;
    std::vector<unsigned char> src(1<<20);
    src.resize(fread(src.data(),1,src.size(),file));
    fclose(file);
    if(src.size()<22||src[2]!=1||src[5]!=0)return 2;
    const unsigned count=src[4];
    if(!count||count>32||src.size()<6+16*count)return 3;
    std::vector<unsigned char> info(6+14*count);
    memcpy(info.data(),src.data(),6);
    Group g;
    auto mod=LoadLibraryExW(argv[1],nullptr,LOAD_LIBRARY_AS_DATAFILE|LOAD_LIBRARY_AS_IMAGE_RESOURCE);
    if(!mod)return 4;
    EnumResourceNamesW(mod,RT_GROUP_ICON,selectIcon,reinterpret_cast<LONG_PTR>(&g));
    FreeLibrary(mod);
    if(!g.key())return 5;
    HANDLE update=BeginUpdateResourceW(argv[1],FALSE);
    if(!update)return 6;
    for(unsigned i=0;i<count;i++){
        unsigned char* item=src.data()+6+16*i;
        unsigned char* dest=info.data()+6+14*i;
        DWORD len,offset;
        memcpy(&len,item+8,4);
        memcpy(&offset,item+12,4);
        const WORD id=31000+i;
        memcpy(dest,item,12);
        memcpy(dest+12,&id,2);
        if(offset>src.size()||!len||len>src.size()-offset||
           !UpdateResourceW(update,RT_ICON,MAKEINTRESOURCEW(id),g.lang,src.data()+offset,len)){
            EndUpdateResourceW(update,TRUE);
            return 7;
        }
    }
    if(!UpdateResourceW(update,RT_GROUP_ICON,g.key(),g.lang,info.data(),info.size())){
        EndUpdateResourceW(update,TRUE);
        return 8;
    }
    if(!EndUpdateResourceW(update,FALSE))return 9;
    mod=LoadLibraryExW(argv[1],nullptr,LOAD_LIBRARY_AS_DATAFILE|LOAD_LIBRARY_AS_IMAGE_RESOURCE);
    if(!mod)return 10;
    auto res=FindResourceW(mod,g.key(),RT_GROUP_ICON);
    bool ok=res&&SizeofResource(mod,res)==info.size()&&
        memcmp(LockResource(LoadResource(mod,res)),info.data(),info.size())==0;
    FreeLibrary(mod);
    return ok?0:11;
}
