#define WIN32_LEAN_AND_MEAN
#define _WIN32_WINNT 0x0600
#include <windows.h>
#include <cstdio>
#include <cstdlib>
#include <string>
#include <cstring>

// UTF-16 code units are escaped individually (including surrogate pairs).
// This keeps the pipe independent of console code pages and newline conventions.
static std::string quoted(const std::wstring& text) {
    const char hex[] = "0123456789abcdef";
    std::string out = "\"";
    for (unsigned c : text) {
        if (c >= 32 && c < 127 && c != '"' && c != '\\') {
            out += static_cast<char>(c);
        } else {
            out += "\\u";
            for (int shift = 12; shift >= 0; shift -= 4)
                out += hex[(c >> shift) & 15];
        }
    }
    return out + '"';
}

static bool output(unsigned long long ts, DWORD pid, const std::wstring& proc,
                   const std::wstring& title, DWORD idle, bool full = false) {
    return std::printf("{\"ts\":%llu,\"pid\":%lu,\"proc\":%s,\"title\":%s,\"idle\":%lu,\"full\":%s}\n",
        ts, pid, quoted(proc).c_str(), quoted(title).c_str(), idle, full ? "true" : "false") > 0 &&
        std::fflush(stdout) == 0;
}

static std::wstring processName(DWORD pid) {
    HANDLE process = OpenProcess(PROCESS_QUERY_LIMITED_INFORMATION, FALSE, pid);
    if (!process) return {};
    wchar_t path[32768];
    DWORD size = ARRAYSIZE(path);
    const BOOL ok = QueryFullProcessImageNameW(process, 0, path, &size);
    CloseHandle(process);
    if (!ok) return {};
    std::wstring name(path, size);
    name.erase(0, name.find_last_of(L"\\/") + 1);
    if (name.size() >= 4 && _wcsicmp(name.c_str() + name.size() - 4, L".exe") == 0)
        name.resize(name.size() - 4);
    return name;
}

static unsigned long long timestamp() {
    FILETIME ft;
    GetSystemTimeAsFileTime(&ft);
    ULARGE_INTEGER ticks;
    ticks.LowPart = ft.dwLowDateTime;
    ticks.HighPart = ft.dwHighDateTime;
    return ticks.QuadPart / 10000ULL - 11644473600000ULL;
}

int main(int argc, char** argv) {
    if (argc == 2 && std::strcmp(argv[1], "--self-test") == 0)
        return output(timestamp(), GetCurrentProcessId(), processName(GetCurrentProcessId()),
                      L"\u4eca\u65e5\u955c \"\\\r\n\t\U0001f600", 300) ? 0 : 1;
    if (argc != 2) return 2;
    // A handle, not a periodically re-opened PID, survives PID reuse correctly.
    HANDLE parent = OpenProcess(SYNCHRONIZE, FALSE, std::strtoul(argv[1], nullptr, 10));
    if (!parent) return 3;
    bool lastFull = false;
    DWORD lastPid = 0;
    std::wstring lastTitle;
    ULONGLONG lastEmit = 0;
    DWORD wait = WaitForSingleObject(parent, 0);
    while (wait == WAIT_TIMEOUT) {
        HWND hwnd = GetForegroundWindow();
        DWORD pid = 0;
        if (hwnd && GetWindowThreadProcessId(hwnd, &pid) && pid) {
            wchar_t title[1024] = {};
            GetWindowTextW(hwnd, title, ARRAYSIZE(title));
            const auto now = GetTickCount64();
            MONITORINFO mi{};
            mi.cbSize = sizeof(mi);
            RECT rect{};
            const bool full = GetMonitorInfoW(MonitorFromWindow(hwnd, MONITOR_DEFAULTTONEAREST), &mi)
                && GetWindowRect(hwnd, &rect) && !(GetWindowLongW(hwnd, GWL_STYLE) & WS_CAPTION)
                && rect.left <= mi.rcMonitor.left && rect.top <= mi.rcMonitor.top
                && rect.right >= mi.rcMonitor.right && rect.bottom >= mi.rcMonitor.bottom;
            if (lastFull != full || pid != lastPid || lastTitle != title || now - lastEmit >= 30000) {
                const auto name = processName(pid);
                LASTINPUTINFO input{sizeof(LASTINPUTINFO), 0};
                if (!name.empty() && GetLastInputInfo(&input) && GetForegroundWindow() == hwnd) {
                    const DWORD idle = (GetTickCount() - input.dwTime) / 1000;
                    if (!output(timestamp(), pid, name, title, idle, full)) break;
                    lastFull = full;
                    lastPid = pid;
                    lastTitle = title;
                    lastEmit = now;
                }
            }
        }
        wait = WaitForSingleObject(parent, 2500);
    }
    CloseHandle(parent);
    return wait == WAIT_OBJECT_0 ? 0 : 4;
}
