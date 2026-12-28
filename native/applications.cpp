// Read the Windows AppsFolder in a short-lived process, off Electron's UI thread.
// No arguments, no launching, and no inspection of documents or window titles.
#define _WIN32_WINNT 0x0A00
#define WINVER 0x0A00
#define UNICODE
#define _UNICODE
#include <windows.h>
#include <shlobj.h>
#include <shlguid.h>
#include <cstdio>
#include <string>

static std::wstring field(PWSTR value) {
    if (!value) return {};
    std::wstring s(value);
    CoTaskMemFree(value);
    for (auto c : s) if (c < 32) return {};
    return s;
}
static void emit(const std::wstring &line) {
    int len = WideCharToMultiByte(CP_UTF8, WC_ERR_INVALID_CHARS, line.data(), (int)line.size(), nullptr, 0, nullptr, nullptr);
    if (!len) return;
    std::string out(len, '\0');
    WideCharToMultiByte(CP_UTF8, WC_ERR_INVALID_CHARS, line.data(), (int)line.size(), out.data(), len, nullptr, nullptr);
    fwrite(out.data(), 1, out.size(), stdout);
}
static int list() {
    IShellItem *folder = nullptr;
    if (FAILED(SHCreateItemFromParsingName(L"shell:AppsFolder", nullptr, IID_PPV_ARGS(&folder)))) return 2;
    IEnumShellItems *items = nullptr;
    HRESULT hr = folder->BindToHandler(nullptr, BHID_EnumItems, IID_PPV_ARGS(&items));
    folder->Release();
    if (FAILED(hr)) return 3;
    const PROPERTYKEY targetPath = {{0xb9b4b3fc,0x2b51,0x4a42,{0xb5,0xd8,0x32,0x41,0x46,0xaf,0xcf,0x25}},2};
    IShellItem *item = nullptr;
    while (items->Next(1, &item, nullptr) == S_OK) {
        PWSTR label = nullptr, id = nullptr, path = nullptr;
        item->GetDisplayName(SIGDN_NORMALDISPLAY, &label);
        item->GetDisplayName(SIGDN_PARENTRELATIVEPARSING, &id);
        IShellItem2 *extra = nullptr;
        if (SUCCEEDED(item->QueryInterface(IID_PPV_ARGS(&extra)))) {
            extra->GetString(targetPath, &path);
            extra->Release();
        }
        emit(field(label) + L"\t" + field(id) + L"\t" + field(path) + L"\n");
        item->Release();
    }
    items->Release();
    return 0;
}
int main() {
    if (FAILED(CoInitializeEx(nullptr, COINIT_APARTMENTTHREADED))) return 1;
    int status = list();
    CoUninitialize();
    return status;
}
